/** Shared helpers for API integration tests (not a test file). */
import { POST as loginRoute } from "@/app/api/auth/login/route";

export const BASE = "http://localhost:3000";

let ipCounter = 0;
/** A fresh IP per call so rate limiting never interferes across tests. */
export const freshIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

export function req(
  method: string,
  path: string,
  opts: { body?: unknown; cookie?: string; headers?: Record<string, string>; ip?: string } = {},
): Request {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  headers["x-forwarded-for"] = opts.ip ?? freshIp();
  return new Request(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
  });
}

/** Log in and return the `ms_session=...` cookie string. */
export async function loginAs(lastName: string, phoneLast4 = "0000"): Promise<string> {
  const res = await loginRoute(req("POST", "/api/auth/login", { body: { lastName, phoneLast4 } }));
  if (res.status !== 200) throw new Error(`login failed for ${lastName}: ${res.status} ${await res.text()}`);
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0];
}

export const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

export function eventBody(overrides: Record<string, unknown> = {}) {
  return {
    title: "Test Dinner",
    description: "Food",
    category: "social",
    venueName: "Lawn",
    onProperty: true,
    startsAt: "2026-12-09T13:30:00.000Z",
    endsAt: "2026-12-09T16:00:00.000Z",
    dressCode: null,
    audience: ["marriage"],
    reminderMinutesBefore: 30,
    published: true,
    ...overrides,
  };
}
