/**
 * Authentication: last name + last 4 phone digits → HS256 JWT in the `ms_session` httpOnly cookie.
 * Works from route handlers given a plain `Request` (reads the Cookie header) and from RSC via
 * `getGuestFromCookieValue` (services.getCurrentGuest passes the value from next/headers cookies()).
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { SignJWT, jwtVerify, errors as joseErrors } from "jose";
import type { GuestProfile, Role } from "@/lib/types";
import { getDb } from "./db";
import { guests, loginAttempts, type GuestRow } from "./db/schema";
import { toGuestProfile } from "./mappers";
import { errorResponse } from "./http";
import { digitsOnly, normalizeLastName } from "./normalize";

export { normalizeLastName };

export const SESSION_COOKIE = "ms_session";
export const SESSION_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
export const RATE_LIMIT_MAX_FAILURES = 10;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEV_SECRET = "dev-only-insecure-secret-change-me-please-0123456789";

export interface SessionClaims {
  sub: string;
  role: Role;
  tv: number;
}

/** The HS256 key. In production a missing/short AUTH_SECRET is a hard error. */
export function getAuthSecret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET must be set to a random string of at least 32 characters in production");
    }
    return new TextEncoder().encode(s && s.length > 0 ? s.padEnd(32, "#") : DEV_SECRET);
  }
  return new TextEncoder().encode(s);
}

export async function signSession(
  claims: SessionClaims,
  opts: { expiresInSeconds?: number; now?: Date; secret?: Uint8Array } = {},
): Promise<string> {
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  return new SignJWT({ role: claims.role, tv: claims.tv })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + (opts.expiresInSeconds ?? SESSION_MAX_AGE_SECONDS))
    .sign(opts.secret ?? getAuthSecret());
}

/** Returns the claims, or null if the token is missing, tampered, expired or malformed. */
export async function verifySession(
  token: string | null | undefined,
  opts: { now?: Date; secret?: Uint8Array } = {},
): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, opts.secret ?? getAuthSecret(), {
      algorithms: ["HS256"],
      currentDate: opts.now,
    });
    if (typeof payload.sub !== "string" || typeof payload.tv !== "number") return null;
    const role = payload.role === "admin" ? "admin" : "guest";
    return { sub: payload.sub, role, tv: payload.tv };
  } catch (err) {
    if (err instanceof joseErrors.JOSEError) return null;
    return null;
  }
}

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
  const claims = await verifySession(token);
  if (!claims) return null;
  if (!/^[0-9a-f-]{36}$/i.test(claims.sub)) return null;
  const db = await getDb();
  const [row] = await db.select().from(guests).where(eq(guests.id, claims.sub)).limit(1);
  if (!row || row.tokenVersion !== claims.tv) return null;
  return row;
}

export async function getGuestFromCookieValue(token: string | null | undefined): Promise<GuestProfile | null> {
  const row = await getGuestRowFromToken(token);
  return row ? toGuestProfile(row) : null;
}

export async function getGuestFromRequest(req: Request): Promise<GuestProfile | null> {
  return getGuestFromCookieValue(readCookie(req, SESSION_COOKIE));
}

/** For route handlers: the guest, or a 401 Response. */
export async function requireGuest(req: Request): Promise<GuestProfile | Response> {
  const guest = await getGuestFromRequest(req);
  return guest ?? errorResponse(401, "Please log in");
}

/** For route handlers: the admin, or a 401/403 Response. */
export async function requireAdmin(req: Request): Promise<GuestProfile | Response> {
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

/** Verify credentials (rate limited per IP). Same response whether the name or the digits are wrong. */
export async function login(lastName: string, phoneLast4Input: string, ip: string, now = new Date()): Promise<LoginResult> {
  if (await isRateLimited(ip, now)) {
    return { ok: false, status: 429, error: "Too many attempts. Please wait 15 minutes and try again." };
  }
  const norm = normalizeLastName(lastName);
  const digits = digitsOnly(phoneLast4Input);
  const db = await getDb();
  const [row] =
    norm && digits.length === 4
      ? await db
          .select()
          .from(guests)
          .where(and(eq(guests.lastNameNormalized, norm), eq(guests.phoneLast4, digits)))
          .limit(1)
      : [];
  await recordLoginAttempt(ip, norm, !!row, now);
  if (!row) return { ok: false, status: 401, error: LOGIN_FAILED_MESSAGE };
  await db.update(guests).set({ lastLoginAt: now }).where(eq(guests.id, row.id));
  const token = await signSession({ sub: row.id, role: row.role, tv: row.tokenVersion }, { now });
  return { ok: true, guest: toGuestProfile(row), token };
}
