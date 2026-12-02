/**
 * The guest upsert procedure — the ONE code path that creates and updates guests.
 *
 * Used by POST /api/admin/guests/upsert (bulk entry, scripts, Claude via HTTP), and underneath the single-guest
 * POST /api/admin/guests and PATCH /api/admin/guests/:id. Every guest field is its own named parameter
 * (GuestUpsertInput in src/lib/types.ts, zod schema `guestUpsertItemSchema`).
 *
 * Rules:
 * - Each guest is matched on the login key (normalized last name + last 4 phone digits), or on `id` when given.
 *   Existing → only the fields present are updated (omitted = unchanged, null = cleared). New → created.
 *   When matched on the login key, lastName and phone only identify the guest and are not changed; to change a
 *   guest's last name or phone, pass `id`.
 * - Two rows of one request that end up with the same login key (or target the same guest) → error on the later row.
 * - Changing a guest's login key (last name / phone ending, only possible with `id`) bumps token_version, which
 *   signs out their existing sessions.
 * - All-or-nothing: the plan and the writes run in ONE transaction; if any row has an error nothing is written.
 *   A dry run computes exactly the same plan and writes nothing (no guests, no hotels, no data_versions bump), so a
 *   preview that passed is exactly what a real call applies.
 * - Hotel names link via the `link_guest_hotel` trigger (case-insensitive; unknown names create a bare hotel). The
 *   plan reports `hotel: { name, status: "existing" | "new" }` without creating anything.
 */
import { eq } from "drizzle-orm";
import type { ZodError } from "zod";
import { GUEST_UPSERT_FIELDS, type GuestUpsertField, type GuestUpsertResponse, type GuestUpsertResult } from "@/lib/types";
import { getDb, type Db } from "./db";
import { HttpError } from "./http";
import { guests, hotels, type GuestRow } from "./db/schema";
import { normalizeLastName, phoneLast4 } from "./normalize";
import { guestUpsertItemSchema, type GuestUpsertItem } from "./validation";

type GuestInsert = typeof guests.$inferInsert;

/** Why a row failed — lets the single-guest routes keep their HTTP status codes. */
export type UpsertErrorCode = "invalid" | "conflict" | "not_found" | "forbidden";

export interface UpsertOptions {
  /** Compute and report, write nothing. */
  dryRun?: boolean;
  /** The admin making the call: they can't remove their own admin role. */
  actorId?: string;
  /** Single-guest "add" (POST /api/admin/guests): a login-key match is a conflict instead of an update. */
  createOnly?: boolean;
}

export interface UpsertOutcome {
  response: GuestUpsertResponse;
  /** Per result (same order): why it failed, if it did. */
  codes: (UpsertErrorCode | undefined)[];
  /** True when the rows were written. */
  saved: boolean;
}

/** Column + "cleared" value for each field. */
const COLUMN: Record<GuestUpsertField, keyof GuestRow> = {
  firstName: "firstName",
  lastName: "lastName",
  phone: "phone",
  role: "role",
  tags: "tags",
  hotelName: "hotelName",
  stayingOnProperty: "stayingOnProperty",
  roomNumber: "roomNumber",
  roommates: "roommates",
  checkIn: "checkIn",
  checkOut: "checkOut",
  notes: "accommodationNotes",
  partyName: "partyName",
  partySize: "partySize",
  extraBed: "extraBed",
};
const CLEARED: Partial<Record<GuestUpsertField, unknown>> = { tags: [], stayingOnProperty: false, extraBed: false, role: "guest" };

const loginKeyOf = (lastName: string, phone: string) => `${normalizeLastName(lastName)}|${phoneLast4(phone) ?? ""}`;

const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? [...a].sort().join("\u0000") === [...b].sort().join("\u0000") : a === b;

/** zod issues → { field: message }, with unknown fields reported per field. */
export function upsertIssues(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const k of issue.keys) out[k] ??= `Unknown field "${k}" (fields: ${GUEST_UPSERT_FIELDS.join(", ")}, id)`;
      continue;
    }
    const key = issue.path.length ? String(issue.path[0]) : "_";
    out[key] ??= issue.message;
  }
  return out;
}

interface Plan {
  result: GuestUpsertResult;
  code?: UpsertErrorCode;
  existing?: GuestRow;
  write?: Partial<GuestInsert>;
}

export async function upsertGuests(input: readonly unknown[], opts: UpsertOptions = {}): Promise<UpsertOutcome> {
  const dryRun = !!opts.dryRun;
  const db = await getDb();
  try {
    return await plan(db, input, opts, dryRun);
  } catch (err) {
    // A concurrent write took the same login key between planning and writing.
    if (isUniqueViolation(err)) throw new HttpError(409, "Another guest has the same last name and phone ending — try again");
    throw err;
  }
}

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: unknown } | null;
  return e?.code === "23505" || (!!e?.cause && isUniqueViolation(e.cause));
};

async function plan(db: Db, input: readonly unknown[], opts: UpsertOptions, dryRun: boolean): Promise<UpsertOutcome> {
  return db.transaction(async (tx) => {
    const allGuests = await tx.select().from(guests);
    const byId = new Map(allGuests.map((g) => [g.id, g]));
    const byKey = new Map(allGuests.map((g) => [`${g.lastNameNormalized}|${g.phoneLast4}`, g]));
    const hotelRows = await tx.select({ name: hotels.name }).from(hotels);
    const hotelByLower = new Map(hotelRows.map((h) => [h.name.toLowerCase(), h.name]));

    const seenKeys = new Map<string, number>();
    const seenIds = new Map<string, number>();

    const plans: Plan[] = input.map((raw, index): Plan => {
      const fail = (errors: Record<string, string>, code: UpsertErrorCode, login: GuestUpsertResult["login"] = null): Plan => ({
        result: { index, action: "error", login, errors },
        code,
      });
      const parsed = guestUpsertItemSchema.safeParse(raw);
      if (!parsed.success) {
        const r = raw as { lastName?: unknown; phone?: unknown } | null;
        const login =
          r && typeof r.lastName === "string" && typeof r.phone === "string" && phoneLast4(r.phone)
            ? { lastName: r.lastName.trim(), phoneLast4: phoneLast4(r.phone)! }
            : null;
        return fail(upsertIssues(parsed.error), "invalid", login);
      }
      const item: GuestUpsertItem = parsed.data;

      let existing: GuestRow | undefined;
      if (item.id) {
        existing = byId.get(item.id.toLowerCase());
        if (!existing) return fail({ id: "No guest with this id" }, "not_found");
      } else {
        const missing: Record<string, string> = {};
        if (item.lastName === undefined) missing.lastName = "Last name is required";
        if (item.phone === undefined) missing.phone = "Phone is required";
        if (Object.keys(missing).length) return fail(missing, "invalid");
        existing = byKey.get(loginKeyOf(item.lastName!, item.phone!));
      }

      // Matched on the login key: lastName / phone only identify the guest (a lower-case name or a bare
      // 4-digit ending must not overwrite what is stored). Changing them needs `id`.
      if (existing && !item.id) {
        delete item.lastName;
        delete item.phone;
      }
      const lastName = item.lastName ?? existing?.lastName ?? "";
      const phone = item.phone ?? existing?.phone ?? "";
      const key = loginKeyOf(lastName, phone);
      const login = { lastName, phoneLast4: phoneLast4(phone)! };
      const keyChanged = !!existing && key !== `${existing.lastNameNormalized}|${existing.phoneLast4}`;

      if (existing && opts.createOnly)
        return fail({ phone: "A guest with this last name and phone ending already exists" }, "conflict", login);
      if (keyChanged) {
        const other = byKey.get(key);
        if (other && other.id !== existing!.id)
          return fail({ phone: "Another guest has the same last name and phone ending" }, "conflict", login);
      }
      const earlierKey = seenKeys.get(key);
      if (earlierKey !== undefined)
        return fail({ lastName: `Same last name and phone ending as row ${earlierKey + 1}` }, "conflict", login);
      if (existing) {
        const earlierId = seenIds.get(existing.id);
        if (earlierId !== undefined) return fail({ _: `Row ${earlierId + 1} already changes this guest` }, "conflict", login);
      }
      if (existing && existing.id === opts.actorId && existing.role === "admin" && item.role === "guest")
        return fail({ role: "You can't remove your own admin role" }, "forbidden", login);
      if (!existing && !item.firstName) return fail({ firstName: "First name is required for a new guest" }, "invalid", login);

      seenKeys.set(key, index);
      if (existing) seenIds.set(existing.id, index);

      // Desired values for the fields present (null → the cleared value).
      const desired: Partial<Record<GuestUpsertField, unknown>> = {};
      let hotel: GuestUpsertResult["hotel"];
      for (const f of GUEST_UPSERT_FIELDS) {
        const v = item[f];
        if (v === undefined) continue;
        desired[f] = v === null ? (CLEARED[f] ?? null) : v;
      }
      if (typeof desired.hotelName === "string") {
        const canonical = hotelByLower.get(desired.hotelName.toLowerCase());
        desired.hotelName = canonical ?? desired.hotelName;
        hotel = { name: desired.hotelName as string, status: canonical ? "existing" : "new" };
      }

      const changes: GuestUpsertResult["changes"] = {};
      const write: Partial<GuestInsert> = {};
      for (const f of GUEST_UPSERT_FIELDS) {
        if (!(f in desired)) continue;
        const to = desired[f];
        const from = existing ? existing[COLUMN[f]] : null;
        if (existing ? same(from, to) : to === null || same(to, CLEARED[f] ?? null)) continue;
        changes[f] = { from: from ?? null, to };
        (write as Record<string, unknown>)[COLUMN[f]] = to;
      }

      if (!existing) {
        Object.assign(write, {
          firstName: item.firstName,
          lastName,
          phone,
          lastNameNormalized: normalizeLastName(lastName),
          phoneLast4: login.phoneLast4,
        });
        return { result: { index, action: "create", login, changes, ...(hotel ? { hotel } : {}) }, write };
      }
      if (keyChanged) {
        write.lastNameNormalized = normalizeLastName(lastName);
        write.phoneLast4 = login.phoneLast4;
        // Login credentials changed → sign out existing sessions.
        write.tokenVersion = existing.tokenVersion + 1;
      }
      const changed = Object.keys(changes).length > 0;
      return {
        result: {
          index,
          action: changed ? "update" : "unchanged",
          guestId: existing.id,
          login,
          ...(changed ? { changes } : {}),
          ...(hotel ? { hotel } : {}),
        },
        existing,
        write: changed ? write : undefined,
      };
    });

    const errorCount = plans.filter((p) => p.result.action === "error").length;
    const saved = !dryRun && errorCount === 0;
    if (saved) {
      for (const p of plans) {
        if (!p.write) continue;
        if (p.existing) {
          await tx.update(guests).set(p.write).where(eq(guests.id, p.existing.id));
        } else {
          const [row] = await tx.insert(guests).values(p.write as GuestInsert).returning({ id: guests.id });
          p.result.guestId = row.id;
        }
      }
    }

    const results = plans.map((p) => p.result);
    const count = (a: GuestUpsertResult["action"]) => results.filter((r) => r.action === a).length;
    const response: GuestUpsertResponse = {
      dryRun,
      results,
      summary: { created: count("create"), updated: count("update"), unchanged: count("unchanged"), errors: errorCount },
    };
    if (!dryRun && errorCount > 0)
      response.error = `Nothing was saved: ${errorCount} guest${errorCount === 1 ? " has" : "s have"} errors`;
    return { response, codes: plans.map((p) => p.code), saved };
  });
}
