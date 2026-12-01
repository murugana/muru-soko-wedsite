/**
 * "Now" for server-rendered pages.
 *
 * Test hook: when the server runs with E2E_TIME_OVERRIDE=1 (only ever set by playwright.config.ts — never in
 * production), a `ms_test_now` cookie holding an ISO timestamp overrides the clock for that request, so e2e tests
 * can render the home page "as of" a given moment (featured event, happening-now, past events) in step with
 * Playwright's page.clock in the browser. Without the env var the cookie is ignored.
 */
import "server-only";
import { cookies } from "next/headers";

export const TEST_NOW_COOKIE = "ms_test_now";

export async function getRequestNow(): Promise<number> {
  if (process.env.E2E_TIME_OVERRIDE === "1") {
    const raw = (await cookies()).get(TEST_NOW_COOKIE)?.value;
    const t = raw ? Date.parse(decodeURIComponent(raw)) : NaN;
    if (!Number.isNaN(t)) return t;
  }
  return Date.now();
}
