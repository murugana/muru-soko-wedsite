/**
 * Request-time login gate (Next.js 16 "proxy", formerly middleware). Runs before every page, cached or not.
 *
 * - No valid session cookie → redirect to /login. "Valid" = signature and expiry check only (no database),
 *   which is what lets content pages be pre-built and served from the CDN.
 * - Pages that show personal data still re-check the session against the database (token_version etc.)
 *   in requireGuest(); API routes do their own checks. This gate is the outer layer, not the only one.
 * - Keeps the UI-only `ms_role` cookie in sync with the role in the signed session, so the (static) menu
 *   can show the Admin link to admins. Never used for authorization.
 * - Clears the UI-only cookies (`ms_role`, `ms_dates` — the guest's date range for the static header, see
 *   src/lib/site-dates.ts; `ms_stay` — staying at the resort, for /travel#transport, see src/lib/stay.ts; `ms_hunt` —
 *   playing the treasure hunt, see src/lib/hunt.ts) when there is no valid session, so nothing from a previous guest lingers.
 * - A treasure hunt code (/hunt/<token>) without a session goes to /login?next=/hunt/<token>, which offers sign-in
 *   or the hunt's sign-up code and comes back to the code afterwards.
 */
import { NextResponse, type NextRequest } from "next/server";
import { HUNT_COOKIE, safeHuntPath } from "@/lib/hunt";
import { DATES_COOKIE } from "@/lib/site-dates";
import { STAY_COOKIE } from "@/lib/stay";
import { ROLE_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, verifySession } from "@/server/session-token";

/** "View as guest" cookie (src/server/auth.ts VIEW_AS_COOKIE): cleared along with the UI cookies when signed out. */
const VIEW_AS_COOKIE = "ms_view_as";

/** Pages reachable without logging in. */
const PUBLIC_PATHS = new Set(["/login", "/join", "/offline"]);
const UI_COOKIES = [ROLE_COOKIE, DATES_COOKIE, STAY_COOKIE, VIEW_AS_COOKIE, HUNT_COOKIE];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const claims = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  if (!claims && !PUBLIC_PATHS.has(pathname)) {
    const login = new URL("/login", req.url);
    // A treasure hunt QR code: sign in (or sign up), then straight back to the code.
    const hunt = safeHuntPath(pathname);
    if (hunt) login.searchParams.set("next", hunt);
    const res = NextResponse.redirect(login);
    for (const name of UI_COOKIES) res.cookies.delete(name);
    return res;
  }

  const res = NextResponse.next();
  const roleCookie = req.cookies.get(ROLE_COOKIE)?.value;
  if (claims && roleCookie !== claims.role) {
    res.cookies.set(ROLE_COOKIE, claims.role, {
      path: "/",
      sameSite: "lax",
      httpOnly: false,
      secure: req.nextUrl.protocol === "https:",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  } else if (!claims) {
    for (const name of UI_COOKIES) if (req.cookies.has(name)) res.cookies.delete(name);
  }
  return res;
}

export const config = {
  // Pages only: skip API routes (they authenticate themselves), Next.js internals and any file with an
  // extension (sw.js, manifest, icons, images, fonts).
  matcher: ["/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)"],
};
