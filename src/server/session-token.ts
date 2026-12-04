/**
 * Session token primitives (JWT sign/verify) with no database or Next.js server dependencies, so they can
 * run in the request-time proxy (src/proxy.ts) as well as in route handlers and server components.
 */
import { SignJWT, jwtVerify, errors as joseErrors } from "jose";
import type { Role } from "@/lib/types";

/** Non-httpOnly cookie mirroring the session's role, for UI only (e.g. showing the Admin menu link). Never trusted for authorization. */
export const ROLE_COOKIE = "ms_role";

export const SESSION_COOKIE = "ms_session";
export const SESSION_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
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
    const role = payload.role === "admin" ? "admin" : payload.role === "manager" || payload.role === "viewer" ? "manager" : "guest";
    return { sub: payload.sub, role, tv: payload.tv };
  } catch (err) {
    if (err instanceof joseErrors.JOSEError) return null;
    return null;
  }
}
