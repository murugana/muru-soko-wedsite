/**
 * Authentication: last name + last 4 phone digits → HS256 JWT in the `ms_session` httpOnly cookie.
 * Works from route handlers given a plain `Request` (reads the Cookie header) and from RSC via
 * `getGuestFromCookieValue` (services.getCurrentGuest passes the value from next/headers cookies()).
 */
import { and, eq, gte, sql } from "drizzle-orm";
import type { GuestProfile } from "@/lib/types";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, signSession, verifySession, ROLE_COOKIE } from "./session-token";
import { getDb } from "./db";
import { guests, hotels, loginAttempts, type GuestRow, type HotelRow } from "./db/schema";
import { toGuestProfile } from "./mappers";
import { getHotelByName } from "./hotels";
import { cached } from "./cache";
import { errorResponse } from "./http";
import { digitsOnly, matchLastNameForLogin, normalizeLastName } from "./normalize";
import { bearerToken, verifyApiToken } from "./api-tokens";

export { normalizeLastName };

export const RATE_LIMIT_MAX_FAILURES = 10;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  ROLE_COOKIE,
  getAuthSecret,
  signSession,
  verifySession,
  type SessionClaims,
} from "./session-token";

/** True when the client reached us over HTTPS (Vercel / proxies report the original scheme in x-forwarded-proto). */
export function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto) return proto === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Whether to mark the session cookie `Secure`: in production, unless the request came over plain HTTP.
 * Browsers drop Secure cookies set over http:// (e.g. a production build opened from a phone on the LAN, or
 * WebKit on http://localhost), which would make login silently bounce back to /login.
 */
export function secureCookieFor(req?: Request): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  return req ? isHttpsRequest(req) : true;
}

export function sessionCookieHeader(token: string, opts: { secure?: boolean } = {}): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (opts.secure ?? secureCookieFor()) parts.push("Secure");
  return parts.join("; ");
}

/** UI-only role hint for the static menu (see ROLE_COOKIE). Not HttpOnly by design; never used for authorization. */
export function roleCookieHeader(role: "guest" | "admin", opts: { secure?: boolean } = {}): string {
  const parts = [`${ROLE_COOKIE}=${role}`, "Path=/", "SameSite=Lax", `Max-Age=${SESSION_MAX_AGE_SECONDS}`];
  if (opts.secure ?? secureCookieFor()) parts.push("Secure");
  return parts.join("; ");
}

export function clearRoleCookieHeader(opts: { secure?: boolean } = {}): string {
  const parts = [`${ROLE_COOKIE}=`, "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure ?? secureCookieFor()) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(opts: { secure?: boolean } = {}): string {
  const parts = [`${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure ?? secureCookieFor()) parts.push("Secure");
  return parts.join("; ");
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const v = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return null;
}

/** Load the guest for a session token; null if invalid, deleted or token_version mismatch. */
export async function getGuestRowFromToken(token: string | null | undefined): Promise<GuestRow | null> {
  return (await loadSessionGuest(token))?.guest ?? null;
}

/** The session's guest row plus their hotel (one query, cached per guest). */
async function loadSessionGuest(token: string | null | undefined): Promise<{ guest: GuestRow; hotel: HotelRow | null } | null> {
  const claims = await verifySession(token);
  if (!claims) return null;
  if (!/^[0-9a-f-]{36}$/i.test(claims.sub)) return null;
  const id = claims.sub;
  const found = await cached("guest", id, async () => {
    const db = await getDb();
    const [r] = await db
      .select({ guest: guests, hotel: hotels })
      .from(guests)
      .leftJoin(hotels, eq(hotels.name, guests.hotelName))
      .where(eq(guests.id, id))
      .limit(1);
    return r ?? null;
  });
  if (!found || found.guest.tokenVersion !== claims.tv) return null;
  return found;
}

export async function getGuestFromCookieValue(token: string | null | undefined): Promise<GuestProfile | null> {
  const found = await loadSessionGuest(token);
  return found ? toGuestProfile(found.guest, found.hotel) : null;
}

export async function getGuestFromRequest(req: Request): Promise<GuestProfile | null> {
  return getGuestFromCookieValue(readCookie(req, SESSION_COOKIE));
}

/** For route handlers: the guest, or a 401 Response. */
export async function requireGuest(req: Request): Promise<GuestProfile | Response> {
  const guest = await getGuestFromRequest(req);
  return guest ?? errorResponse(401, "Please log in");
}

/** Rate-limit bucket name for failed bearer-token attempts in login_attempts. */
export const API_TOKEN_ATTEMPT = "(api-token)";

/**
 * For admin route handlers: the admin, or a 401/403 (429 when rate limited) Response.
 * Accepts the session cookie, or `Authorization: Bearer <admin API token>` (see ./api-tokens.ts) unless
 * `allowToken` is false (token management itself needs the browser session). Only admin routes accept bearer
 * tokens — requireGuest never does, so a token can't stand in for a guest session.
 */
export async function requireAdmin(req: Request, opts: { allowToken?: boolean } = {}): Promise<GuestProfile | Response> {
  const bearer = opts.allowToken === false ? undefined : bearerToken(req.headers.get("authorization"));
  if (bearer !== undefined) {
    const ip = clientIp(req);
    if (await isRateLimited(ip)) return errorResponse(429, "Too many attempts. Please wait 15 minutes and try again.");
    const check = bearer === null ? ({ ok: false, status: 401 } as const) : await verifyApiToken(bearer);
    if (!check.ok) {
      if (check.status === 401) {
        await recordLoginAttempt(ip, API_TOKEN_ATTEMPT, false);
        return errorResponse(401, "Invalid or revoked API token");
      }
      return errorResponse(403, "Admins only");
    }
    return toGuestProfile(check.guest);
  }
  const guest = await getGuestFromRequest(req);
  if (!guest) return errorResponse(401, "Please log in");
  if (guest.role !== "admin") return errorResponse(403, "Admins only");
  return guest;
}

// ---------------------------------------------------------------------------------------------
// Login + rate limiting

export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function countRecentFailures(ip: string, now = new Date()): Promise<number> {
  const db = await getDb();
  const since = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), gte(loginAttempts.createdAt, since)));
  return Number(n);
}

export async function isRateLimited(ip: string, now = new Date()): Promise<boolean> {
  return (await countRecentFailures(ip, now)) >= RATE_LIMIT_MAX_FAILURES;
}

export async function recordLoginAttempt(
  ip: string,
  lastNameNormalized: string,
  success: boolean,
  now = new Date(),
): Promise<void> {
  const db = await getDb();
  await db.insert(loginAttempts).values({ ip, lastNameNormalized, success, createdAt: now });
  // Opportunistic cleanup of old rows (~1% of calls).
  if (Math.random() < 0.01) {
    await db.delete(loginAttempts).where(sql`${loginAttempts.createdAt} < ${new Date(now.getTime() - 7 * 86400000)}`);
  }
}

export type LoginResult =
  | { ok: true; guest: GuestProfile; token: string }
  | { ok: false; status: 401 | 429; error: string };

export const LOGIN_FAILED_MESSAGE =
  "We couldn't find a guest with that last name and phone number. Please check and try again.";

/**
 * Pick the guest a login refers to among the guests with the typed phone ending. A guest matches when the typed
 * (normalised) last name equals their whole normalised last name, or one word / a contiguous run of words of it
 * (two-part surnames: "Viswanathan Thattamparambil", "Thattamparambil" and "Viswanathan" all work). An exact
 * whole-name match wins (the login key is unique, so there is at most one); otherwise exactly one partial match is
 * needed. Several partial matches → "ambiguous": the caller fails the login without picking one.
 */
export function pickLoginGuest<T extends { lastName: string; lastNameNormalized: string }>(
  typedNormalized: string,
  candidates: T[],
): { guest: T } | { guest: null; ambiguous: number } {
  if (!typedNormalized) return { guest: null, ambiguous: 0 };
  const exact = candidates.find((g) => g.lastNameNormalized === typedNormalized);
  if (exact) return { guest: exact };
  const partial = candidates.filter((g) => matchLastNameForLogin(typedNormalized, g.lastName) !== null);
  if (partial.length === 1) return { guest: partial[0] };
  return { guest: null, ambiguous: partial.length > 1 ? partial.length : 0 };
}

/** Verify credentials (rate limited per IP). Same response whether the name or the digits are wrong. */
export async function login(lastName: string, phoneLast4Input: string, ip: string, now = new Date()): Promise<LoginResult> {
  if (await isRateLimited(ip, now)) {
    return { ok: false, status: 429, error: "Too many attempts. Please wait 15 minutes and try again." };
  }
  const norm = normalizeLastName(lastName);
  const digits = digitsOnly(phoneLast4Input);
  const db = await getDb();
  // Narrow by phone ending in SQL (index guests_phone_last4_idx, drizzle/0011: a handful of rows), match the name
  // parts in code.
  const candidates =
    norm && digits.length === 4 ? await db.select().from(guests).where(eq(guests.phoneLast4, digits)) : [];
  const picked = pickLoginGuest(norm, candidates);
  if (!picked.guest && picked.ambiguous > 1) {
    // Never tell the client that several guests match (that would leak who is on the list); the couple can fix it
    // by asking the guest to type their full last name.
    console.warn(`[login] ambiguous last name "${norm}" with phone ending ${digits}: ${picked.ambiguous} guests match`);
  }
  const row = picked.guest;
  await recordLoginAttempt(ip, norm, !!row, now);
  if (!row) return { ok: false, status: 401, error: LOGIN_FAILED_MESSAGE };
  await db.update(guests).set({ lastLoginAt: now }).where(eq(guests.id, row.id));
  const token = await signSession({ sub: row.id, role: row.role, tv: row.tokenVersion }, { now });
  return { ok: true, guest: toGuestProfile(row, await getHotelByName(row.hotelName)), token };
}
