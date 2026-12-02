/**
 * Shared e2e fixtures & helpers.
 *
 * Isolation strategy (one server + one database shared by all workers and all three projects):
 * - every test context gets its own `x-forwarded-for` IP, so login failures / rate limiting never leak between tests;
 * - tests that need particular guest data create their own uniquely named guest via the admin CSV import API;
 * - events created by tests carry a unique audience tag, so the shared seeded `Guest` account always sees exactly
 *   the six seeded events.
 */
import { test as base, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { E2E_ENV } from "./env";

export { expect };

let ipSeq = 0;
const PROJECT_OCTET: Record<string, number> = { iphone: 1, android: 2, desktop: 3 };
/**
 * A unique fake client IP for each call (rate limiting is per IP and the database is shared by all projects and
 * workers for the whole run). Deterministic, never random: project × worker × per-worker counter, so two tests can
 * never share an IP — a random part once let a test collide with the rate-limit test's IP and get 429.
 */
export function uniqueIp(testInfo: TestInfo): string {
  ipSeq++;
  const project = PROJECT_OCTET[testInfo.project.name] ?? 4;
  const worker = testInfo.parallelIndex % 50;
  return `10.${project * 50 + worker}.${Math.floor(ipSeq / 250) % 250}.${ipSeq % 250}`;
}

/** Short unique id (letters only, safe for last names and tags). */
export function uid(): string {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < 10; i++) s += letters[Math.floor(Math.random() * letters.length)];
  return s;
}

/** Random phone whose last 4 digits are `last4`. */
export function phoneEnding(last4: string): string {
  const mid = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
  return `+1206${mid}${last4}`;
}

export interface CsvGuest {
  firstName: string;
  lastName: string;
  phone: string;
  role?: "guest" | "admin";
  tags?: string[];
  hotelName?: string;
  stayingOnProperty?: boolean;
  roomNumber?: string;
  roommates?: string;
  checkIn?: string;
  checkOut?: string;
  notes?: string;
  partyName?: string;
  partySize?: number;
  extraBed?: boolean;
}

export const CSV_HEADER =
  "firstName,lastName,phone,role,tags,hotelName,stayingOnProperty,roomNumber,roommates,checkIn,checkOut,accommodationNotes,partyName,partySize,extraBed";

const q = (v: string | undefined) => {
  const s = v ?? "";
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: CsvGuest[]): string {
  return [
    CSV_HEADER,
    ...rows.map((g) =>
      [
        g.firstName,
        g.lastName,
        g.phone,
        g.role ?? "guest",
        (g.tags ?? []).join(", "),
        g.hotelName ?? "Fortune Beach Resort, ECR Chennai",
        String(g.stayingOnProperty ?? true),
        g.roomNumber,
        g.roommates,
        g.checkIn ?? "2026-12-08",
        g.checkOut ?? "2026-12-11",
        g.notes,
        g.partyName,
        g.partySize == null ? "" : String(g.partySize),
        String(g.extraBed ?? false),
      ]
        .map((v) => q(v))
        .join(","),
    ),
  ].join("\n");
}

/** A logged-in API client (its own cookie jar and IP). */
export async function apiClient(baseURL: string, testInfo: TestInfo, lastName: string, last4 = "0000"): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
  const res = await ctx.post("/api/auth/login", { data: { lastName, phoneLast4: last4 } });
  expect(res.status(), `login ${lastName}/${last4}`).toBe(200);
  return ctx;
}

/** Log the browser context in via the API (shares the context's cookie jar). */
export async function loginViaApi(page: Page, lastName: string, last4 = "0000"): Promise<void> {
  const res = await page.request.post("/api/auth/login", { data: { lastName, phoneLast4: last4 } });
  expect(res.status(), `login ${lastName}/${last4}`).toBe(200);
}

export interface EventSpec {
  title: string;
  category?: "wedding" | "social" | "games" | "logistics";
  venueName?: string;
  onProperty?: boolean;
  startsAt: string;
  endsAt?: string | null;
  audience?: string[];
  reminderMinutesBefore?: number | null;
  published?: boolean;
  description?: string;
}

export interface CreatedEvent {
  id: string;
  slug: string;
  title: string;
  startsAt: string;
  reminderSentAt: string | null;
}

type Fixtures = {
  /** Admin API client (logged in as the seeded Admin/0000). */
  admin: APIRequestContext;
  /** Import guests via the admin CSV API. */
  importGuests: (rows: CsvGuest[]) => Promise<{ created: number; updated: number; errors: string[] }>;
  /** Create a unique guest (own tag) and return its credentials. */
  makeGuest: (overrides?: Partial<CsvGuest>) => Promise<CsvGuest & { last4: string; tag: string }>;
  /** Create an event via the admin API (deleted again after the test). */
  createEvent: (spec: EventSpec) => Promise<CreatedEvent>;
  /** Pin "now" for both the server render (cookie hook) and the browser (page.clock). */
  setNow: (iso: string) => Promise<void>;
};

export const test = base.extend<Fixtures>({
  // Unique client IP per test context → no cross-test rate limiting.
  extraHTTPHeaders: async ({}, use, testInfo) => {
    await use({ "x-forwarded-for": uniqueIp(testInfo) });
  },

  admin: async ({ baseURL }, use, testInfo) => {
    const ctx = await apiClient(baseURL!, testInfo, "Admin");
    await use(ctx);
    await ctx.dispose();
  },

  importGuests: async ({ admin }, use) => {
    await use(async (rows) => {
      const res = await admin.post("/api/admin/guests/import", { data: { csv: toCsv(rows) } });
      expect(res.status()).toBe(200);
      return res.json();
    });
  },

  makeGuest: async ({ importGuests }, use) => {
    await use(async (overrides = {}) => {
      const tag = `e2e${uid()}`;
      const last4 = String(1000 + Math.floor(Math.random() * 9000));
      const g = {
        firstName: "Eva",
        lastName: `Zz${uid()}`,
        phone: phoneEnding(last4),
        tags: [tag],
        ...overrides,
      };
      const r = await importGuests([g]);
      expect(r.errors).toEqual([]);
      return { ...g, last4: g.phone.replace(/\D/g, "").slice(-4), tag };
    });
  },

  createEvent: async ({ admin }, use) => {
    const created: string[] = [];
    await use(async (spec) => {
      const res = await admin.post("/api/admin/events", {
        data: {
          description: "",
          category: "social",
          venueName: "E2E Lawn",
          onProperty: true,
          endsAt: null,
          audience: [],
          reminderMinutesBefore: null,
          published: true,
          ...spec,
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      const { event } = await res.json();
      created.push(event.id);
      return event;
    });
    for (const id of created) await admin.delete(`/api/admin/events/${id}`);
  },

  setNow: async ({ page, context, baseURL }, use) => {
    await use(async (iso) => {
      await context.addCookies([{ name: "ms_test_now", value: encodeURIComponent(iso), url: baseURL! }]);
      await page.clock.setFixedTime(new Date(iso));
    });
  },
});

/** Collect console errors + uncaught page errors. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** True when the project runs on real WebKit (PW_WEBKIT=1, iPhone project). */
export const isWebKit = (context: BrowserContext) => context.browser()?.browserType().name() === "webkit";

export const SECRETS = E2E_ENV;
