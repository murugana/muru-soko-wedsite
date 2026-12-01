/**
 * Request-time login gate (Next.js 16 "proxy", formerly middleware). Runs before every page, cached or not.
 *
 * - No valid session cookie → redirect to /login. "Valid" = signature and expiry check only (no database),
 *   which is what lets content pages be pre-built and served from the CDN.
 * - Pages that show personal data still re-check the session against the database (token_version etc.)
 *   in requireGuest(); API routes do their own checks. This gate is the outer layer, not the only one.
 * - Keeps the UI-only `ms_role` cookie in sync with the role in the signed session, so the (static) menu
 *   can show the Admin link to admins. Never used for authorization.
 */
import { NextResponse, type NextRequest } from "next/server";
import { ROLE_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, verifySession } from "@/server/session-token";

/** Pages reachable without logging in. */
const PUBLIC_PATHS = new Set(["/login", "/offline"]);

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const claims = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  if (!claims && !PUBLIC_PATHS.has(pathname)) {
    const res = NextResponse.redirect(new URL("/login", req.url));
    res.cookies.delete(ROLE_COOKIE);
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
  } else if (!claims && roleCookie) {
    res.cookies.delete(ROLE_COOKIE);
  }
  return res;
}

export const config = {
  // Pages only: skip API routes (they authenticate themselves), Next.js internals and any file with an
  // extension (sw.js, manifest, icons, images, fonts).
  matcher: ["/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)"],
};
