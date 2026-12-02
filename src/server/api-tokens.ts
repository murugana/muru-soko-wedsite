/**
 * Admin API tokens: `Authorization: Bearer <token>` for programmatic callers (scripts, Claude via HTTP) on admin API
 * routes only (requireAdmin in ./auth.ts). The secret is shown once at creation; only its SHA-256 is stored and looked
 * up (a hash lookup leaks nothing useful through timing; the stored hash is compared in constant time as well).
 * A token is valid only while it is not revoked AND its admin still exists with role "admin" — checked on every
 * request, nothing is cached. Never log a token.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { ApiTokenRecord } from "@/lib/types";
import { getDb } from "./db";
import { apiTokens, guests, type ApiTokenRow, type GuestRow } from "./db/schema";
import { isUuid } from "./events";

/** Every token starts with this, so a leaked one is easy to recognise (and search for). */
export const TOKEN_PREFIX = "mst_";
/** Characters of the token kept in the clear for display. */
export const DISPLAY_PREFIX_LENGTH = 12;
const TOKEN_RE = /^mst_[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A new random token (256 bits): `mst_` + 43 base64url characters. */
export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/**
 * The bearer token from an Authorization header: `undefined` when there is no bearer header at all,
 * `null` when there is one but it isn't a well-formed token.
 */
export function bearerToken(header: string | null | undefined): string | null | undefined {
  if (!header) return undefined;
  const m = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  if (!m) return /^\s*Bearer\b/i.test(header) ? null : undefined;
  return TOKEN_RE.test(m[1]) ? m[1] : null;
}

function toRecord(t: ApiTokenRow, owner: Pick<GuestRow, "id" | "firstName" | "lastName"> | null): ApiTokenRecord {
  return {
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    owner: owner ? { id: owner.id, firstName: owner.firstName, lastName: owner.lastName } : null,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
    revokedAt: t.revokedAt ? t.revokedAt.toISOString() : null,
  };
}

/** Create a token acting as `guestId` (an admin). Returns the record and the secret — the only time it exists. */
export async function createApiToken(guestId: string, name: string): Promise<{ token: ApiTokenRecord; secret: string }> {
  const db = await getDb();
  const secret = generateToken();
  const [row] = await db
    .insert(apiTokens)
    .values({ guestId, name, tokenHash: hashToken(secret), prefix: secret.slice(0, DISPLAY_PREFIX_LENGTH) })
    .returning();
  const [owner] = await db.select().from(guests).where(eq(guests.id, guestId)).limit(1);
  return { token: toRecord(row, owner ?? null), secret };
}

/** All tokens (newest first), revoked ones included. Never contains secrets or hashes. */
export async function listApiTokens(): Promise<ApiTokenRecord[]> {
  const db = await getDb();
  const rows = await db
    .select({ token: apiTokens, owner: { id: guests.id, firstName: guests.firstName, lastName: guests.lastName } })
    .from(apiTokens)
    .leftJoin(guests, eq(guests.id, apiTokens.guestId))
    .orderBy(desc(apiTokens.createdAt));
  return rows.map((r) => toRecord(r.token, r.owner));
}

/** Revoke (idempotent). false if there is no such token. */
export async function revokeApiToken(id: string, now = new Date()): Promise<boolean> {
  if (!isUuid(id)) return false;
  const db = await getDb();
  const [row] = await db.select().from(apiTokens).where(eq(apiTokens.id, id)).limit(1);
  if (!row) return false;
  if (!row.revokedAt) await db.update(apiTokens).set({ revokedAt: now }).where(eq(apiTokens.id, id));
  return true;
}

export type TokenCheck = { ok: true; guest: GuestRow } | { ok: false; status: 401 | 403 };

/**
 * Check a bearer token: 401 unknown / revoked, 403 when its guest is no longer an admin. On success records
 * last_used_at and returns the admin's current row.
 */
export async function verifyApiToken(token: string, now = new Date()): Promise<TokenCheck> {
  const hash = hashToken(token);
  const db = await getDb();
  const [found] = await db
    .select({ token: apiTokens, guest: guests })
    .from(apiTokens)
    .innerJoin(guests, eq(guests.id, apiTokens.guestId))
    .where(eq(apiTokens.tokenHash, hash))
    .limit(1);
  if (!found || !timingSafeEqual(Buffer.from(found.token.tokenHash, "hex"), Buffer.from(hash, "hex"))) return { ok: false, status: 401 };
  if (found.token.revokedAt) return { ok: false, status: 401 };
  if (found.guest.role !== "admin") return { ok: false, status: 403 };
  await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, found.token.id));
  return { ok: true, guest: found.guest };
}
