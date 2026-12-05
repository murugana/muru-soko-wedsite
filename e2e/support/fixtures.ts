/**
 * Shared e2e fixtures & helpers.
 *
 * Isolation strategy (one server + one database shared by all workers and all three projects):
 * - every test context gets its own `x-forwarded-for` IP, so login failures / rate limiting never leak between tests;
 * - tests that need particular guest data create their own uniquely named guest via the admin upsert procedure
 *   (no invitation by default → reception only);
 * - events created by tests are for the `social-mixer` invitation only (E2E_EVENT_INVITATION), which the shared seeded
 *   `Guest` account (marriage + reception + resort-events, E2E_GUEST_INVITATIONS) never holds, so it always sees exactly the five
 *   seeded events of its invitations. See e2e/support/env.ts.
 */
import { test as base, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { E2E_ENV, E2E_EVENT_INVITATION, E2E_GUEST_INVITATIONS } from "./env";

export { E2E_EVENT_INVITATION, E2E_GUEST_INVITATIONS };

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

/** Short unique id (letters only, safe for last names). */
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

export interface GuestSpec {
  firstName: string;
  lastName: string;
  phone: string;
  role?: "guest" | "manager" | "admin";
  /** Invitation keys (content/invitations.json); omitted = none (reception only). */
  invitations?: string[];
  hotelName?: string | null;
  stayingOnProperty?: boolean;
  /** A room-list room's label (the room must exist: POST /api/admin/rooms). */
  room?: string;
  checkIn?: string;
  checkOut?: string;
  notes?: string;
  partyName?: string;
  /** The party's adults / kids — only sent when given (they are the same for the whole party). */
  partyAdults?: number;
  partyKids?: number;
  needsExtraBed?: boolean;
  /** A child (only sent when given). */
  kid?: boolean;
  /** Arrival parameters — only sent when given (so re-sending a spec leaves the guest's own answer alone). */
  arrivalFlight?: string | null;
  arrivalAt?: string | null;
  arrivalSelfArranged?: boolean;
}

export const VENUE = "Fortune Beach Resort, ECR Chennai";

/**
 * Specs → parameters of the guest upsert procedure (POST /api/admin/guests/upsert). Every field is sent (defaults:
 * the venue hotel, on property, Dec 8–11; unset text fields null), so re-sending a spec resets the guest to it —
 * except party counts and arrival, which are only sent when given.
 */
export function toUpsertGuests(rows: GuestSpec[]): Record<string, unknown>[] {
  return rows.map((g) => ({
    firstName: g.firstName,
    lastName: g.lastName,
    phone: g.phone,
    role: g.role ?? "guest",
    invitations: g.invitations ?? [],
    hotelName: g.hotelName === undefined ? VENUE : g.hotelName,
    stayingOnProperty: g.stayingOnProperty ?? true,
    room: g.room ?? null,
    checkIn: g.checkIn ?? "2026-12-08",
    checkOut: g.checkOut ?? "2026-12-11",
    notes: g.notes ?? null,
    partyName: g.partyName ?? null,
    needsExtraBed: g.needsExtraBed ?? false,
    ...(g.partyAdults !== undefined ? { partyAdults: g.partyAdults } : {}),
    ...(g.partyKids !== undefined ? { partyKids: g.partyKids } : {}),
    ...(g.arrivalFlight !== undefined ? { arrivalFlight: g.arrivalFlight } : {}),
    ...(g.arrivalAt !== undefined ? { arrivalAt: g.arrivalAt } : {}),
    ...(g.arrivalSelfArranged !== undefined ? { arrivalSelfArranged: g.arrivalSelfArranged } : {}),
    ...(g.kid !== undefined ? { kid: g.kid } : {}),
  }));
}

/** Specs as rows copied from a spreadsheet (TAB-separated, header row first), for pasting into the admin guest table. */
export function toTsv(rows: GuestSpec[]): string {
  const objs = toUpsertGuests(rows);
  const fields = Object.keys(objs[0]);
  const cell = (v: unknown) => (v == null ? "" : Array.isArray(v) ? v.join("; ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));
  return [fields.join("\t"), ...objs.map((o) => fields.map((f) => cell(o[f])).join("\t"))].join("\n");
}

export interface UpsertResult {
  dryRun: boolean;
  results: { index: number; action: string; guestId?: string; errors?: Record<string, string> }[];
  summary: { created: number; updated: number; unchanged: number; errors: number };
}

/** A logged-in API client (its own cookie jar and IP). */
export async function apiClient(baseURL: string, testInfo: TestInfo, lastName: string, last4 = "0000"): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
  const res = await ctx.post("/api/auth/login", { data: { lastName, phoneLast4: last4 } });
  expect(res.status(), `login ${lastName}/${last4}`).toBe(200);
  return ctx;
}

/**
 * Paged notification lists (the /notifications inbox, admin → Notify → Notifications) show 30 at a time, and other
 * tests keep adding notifications to the shared database (the admins' inbox gets every one). Click "Show older" until
 * at least `min` elements match `target`, or nothing older is left (bounded).
 */
export async function showOlderUntil(
  page: Page,
  target: Locator,
  opts: { min?: number; list?: string; button?: string; maxPages?: number } = {},
): Promise<void> {
  const { min = 1, list = "inbox-list", button = "inbox-show-older", maxPages = 15 } = opts;
  for (let i = 0; i < maxPages; i++) {
    if ((await target.count()) >= min) return;
    const btn = page.getByTestId(button);
    if ((await btn.count()) === 0) return;
    const before = await page.getByTestId(list).getAttribute("data-count");
    await expect(btn).toBeEnabled();
    await btn.click();
    await expect(page.getByTestId(list)).not.toHaveAttribute("data-count", before ?? "");
  }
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
  /** Create / update guests via the admin upsert procedure (POST /api/admin/guests/upsert). */
  upsertGuests: (rows: GuestSpec[]) => Promise<UpsertResult>;
  /** Create a unique guest (no invitation unless given) and return its credentials. */
  makeGuest: (overrides?: Partial<GuestSpec>) => Promise<GuestSpec & { last4: string }>;
  /** Create an event via the admin API (deleted again after the test); for E2E_EVENT_INVITATION unless given. */
  createEvent: (spec: EventSpec) => Promise<CreatedEvent>;
  /** Pin "now" for both the server render (cookie hook) and the browser (page.clock). */
  setNow: (iso: string) => Promise<void>;
};

/**
 * Make every page's goto()/reload() also wait until React has hydrated an HTML page (`<html data-hydrated>`, set by
 * ServiceWorkerRegister). Clicks or typing before hydration are silently lost on a busy CI runner. Patched once on
 * the Page prototype so pages from extra browser contexts get it too.
 */
let hydrationWaitInstalled = false;
function installHydrationWait(page: Page) {
  if (hydrationWaitInstalled) return;
  hydrationWaitInstalled = true;
  const proto = Object.getPrototypeOf(page) as Page;
  for (const method of ["goto", "reload"] as const) {
    const original = proto[method] as (this: Page, ...args: unknown[]) => ReturnType<Page["goto"]>;
    (proto as unknown as Record<string, unknown>)[method] = async function (this: Page, ...args: unknown[]) {
      const response = await original.apply(this, args);
      const html = (response?.headers()["content-type"] ?? "").includes("text/html");
      if (html && response!.ok()) await this.locator("html[data-hydrated]").waitFor({ state: "attached" });
      return response;
    };
  }
}

export const test = base.extend<Fixtures>({
  page: async ({ page }, use) => {
    installHydrationWait(page);
    await use(page);
  },

  // Unique client IP per test context → no cross-test rate limiting.
  extraHTTPHeaders: async ({}, use, testInfo) => {
    await use({ "x-forwarded-for": uniqueIp(testInfo) });
  },

  admin: async ({ baseURL }, use, testInfo) => {
    const ctx = await apiClient(baseURL!, testInfo, "Admin");
    await use(ctx);
    await ctx.dispose();
  },

  upsertGuests: async ({ admin }, use) => {
    await use(async (rows) => {
      const res = await admin.post("/api/admin/guests/upsert", { data: { guests: toUpsertGuests(rows) } });
      expect(res.status(), await res.text()).toBe(200);
      return res.json();
    });
  },

  makeGuest: async ({ upsertGuests }, use) => {
    await use(async (overrides = {}) => {
      const last4 = String(1000 + Math.floor(Math.random() * 9000));
      const g = {
        firstName: "Eva",
        lastName: `Zz${uid()}`,
        phone: phoneEnding(last4),
        ...overrides,
      };
      const r = await upsertGuests([g]);
      expect(r.summary.errors).toBe(0);
      return { ...g, last4: g.phone.replace(/\D/g, "").slice(-4) };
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
          audience: [E2E_EVENT_INVITATION],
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

/**
 * Paste `text` into a cell of the admin guest table the way a spreadsheet's clipboard arrives (a `paste` event
 * carrying text/plain) — headless browsers can't read the real clipboard reliably.
 */
export async function pasteInto(target: Locator, text: string): Promise<void> {
  await target.focus();
  await target.evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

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
