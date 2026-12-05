/**
 * The guest upsert procedure — the ONE code path that creates and updates guests.
 *
 * Used by POST /api/admin/guests/upsert (bulk entry, scripts, Claude via HTTP), and underneath the single-guest
 * POST /api/admin/guests and PATCH /api/admin/guests/:id. Every guest field is its own named parameter
 * (GuestUpsertInput in src/lib/types.ts, zod schema `guestUpsertItemSchema`).
 *
 * Rules:
 * - Each guest is matched on the login key (normalized last name + last 4 phone digits), or on `id` when given.
 *   `phone: null` = a guest who won't log in (e.g. a child): no login key; matched on last name + first name instead.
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
 * - Party names join an existing party's spelling (case / extra spaces ignored) and are reported as
 *   `party: { name, status: "existing" | "new", members }`, so typos that would start a new party stand out.
 * - Arrival parameters (arrivalFlight, arrivalAt, arrivalSelfArranged) follow the guest form's rules (resolveArrival).
 * - Party counts (partySize, partyAdults, partyKids) follow resolvePartyCounts (src/lib/party-counts.ts): adults/kids
 *   set partySize = adults + kids; a partySize that doesn't add up is an error; partySize alone clears a split that no
 *   longer matches it.
 */
import { findGuestByName, fullName } from "@/lib/room-needs";
import { eq } from "drizzle-orm";
import type { ZodError } from "zod";
import { normalizePartyName, partyKey } from "@/lib/arrival";
import { partyOptions } from "@/lib/guest-groups";
import { PARTY_COUNT_FIELDS, resolvePartyCounts } from "@/lib/party-counts";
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
  invitations: "invitations",
  hotelName: "hotelName",
  stayingOnProperty: "stayingOnProperty",
  roomNumber: "roomNumber",
  roommates: "roommates",
  checkIn: "checkIn",
  checkOut: "checkOut",
  notes: "accommodationNotes",
  partyName: "partyName",
  partySize: "partySize",
  partyAdults: "partyAdults",
  partyKids: "partyKids",
  extraBed: "extraBed",
  arrivalFlight: "arrivalFlight",
  arrivalAt: "arrivalAt",
  arrivalSelfArranged: "arrivalSelfArranged",
  kid: "kid",
  floorNeed: "floorNeed",
  separateBeds: "separateBeds",
  roomsWith: "roomsWith",
};
const CLEARED: Partial<Record<GuestUpsertField, unknown>> = {
  invitations: [],
  stayingOnProperty: false,
  extraBed: false,
  role: "guest",
  arrivalSelfArranged: false,
  kid: false,
  separateBeds: false,
};
const ARRIVAL_FIELDS = new Set<GuestUpsertField>(["arrivalFlight", "arrivalAt", "arrivalSelfArranged"]);
/** Resolved together by resolvePartyCounts (partySize = partyAdults + partyKids). */
const PARTY_FIELDS = new Set<GuestUpsertField>(PARTY_COUNT_FIELDS);

/** Stored value of a field as the procedure reports it (timestamps as UTC ISO strings). */
const storedValue = (g: GuestRow, f: GuestUpsertField): unknown => {
  const v = g[COLUMN[f]];
  return v instanceof Date ? v.toISOString() : v;
};

/**
 * The arrival parameters → the guest's resulting arrival state, keeping the rules the guest's own form follows:
 * a flight needs a landing time (and vice versa); null on one of the pair with the other omitted clears both;
 * `arrivalSelfArranged: true` clears the flight (and can't be sent together with one); a new flight / time clears
 * `arrivalSelfArranged`. Returns the three resulting values, or per-field errors. Nothing given → nothing changes.
 */
export function resolveArrival(
  item: Pick<GuestUpsertItem, "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged">,
  existing: Pick<GuestRow, "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged"> | undefined,
): { set: { arrivalFlight?: string | null; arrivalAt?: string | null; arrivalSelfArranged?: boolean } } | { errors: Record<string, string> } {
  const hasFlight = item.arrivalFlight !== undefined;
  const hasAt = item.arrivalAt !== undefined;
  const hasSelf = item.arrivalSelfArranged !== undefined;
  if (!hasFlight && !hasAt && !hasSelf) return { set: {} };
  let flight = hasFlight ? (item.arrivalFlight ?? null) : (existing?.arrivalFlight ?? null);
  let at = hasAt ? (item.arrivalAt ?? null) : (existing?.arrivalAt?.toISOString() ?? null);
  let self = hasSelf ? !!item.arrivalSelfArranged : !!existing?.arrivalSelfArranged;
  if (hasFlight && item.arrivalFlight === null && !hasAt) at = null;
  if (hasAt && item.arrivalAt === null && !hasFlight) flight = null;
  const newFlightData = (hasFlight && item.arrivalFlight !== null) || (hasAt && item.arrivalAt !== null);
  if (item.arrivalSelfArranged === true) {
    if (newFlightData)
      return { errors: { arrivalSelfArranged: "Give either a flight (arrivalFlight + arrivalAt) or arrivalSelfArranged: yes, not both" } };
    flight = null;
    at = null;
  } else if (newFlightData) {
    self = false;
  }
  if (flight && !at) return { errors: { arrivalAt: "arrivalAt (landing time) is required with arrivalFlight" } };
  if (at && !flight) return { errors: { arrivalFlight: "arrivalFlight is required with arrivalAt" } };
  return { set: { arrivalFlight: flight, arrivalAt: at, arrivalSelfArranged: self } };
}

/**
 * The guest's key: their login key (normalized last name + phone ending); a guest without a phone (no login, e.g. a
 * child) is keyed by last name + first name instead, so re-sending the same no-login row finds them again.
 */
const loginKeyOf = (lastName: string, phone: string | null, firstName = "") =>
  phone ? `${normalizeLastName(lastName)}|${phoneLast4(phone) ?? ""}` : `${normalizeLastName(lastName)}|~${firstName.trim().replace(/\s+/g, " ").toLowerCase()}`;
const rowKey = (g: Pick<GuestRow, "lastNameNormalized" | "phoneLast4" | "firstName">) =>
  g.phoneLast4 ? `${g.lastNameNormalized}|${g.phoneLast4}` : `${g.lastNameNormalized}|~${g.firstName.trim().replace(/\s+/g, " ").toLowerCase()}`;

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
    const byKey = new Map(allGuests.map((g) => [rowKey(g), g]));
    const hotelRows = await tx.select({ name: hotels.name }).from(hotels);
    const hotelByLower = new Map(hotelRows.map((h) => [h.name.toLowerCase(), h.name]));

    const seenKeys = new Map<string, number>();
    const seenIds = new Map<string, number>();

    // Party names join an existing party's spelling ("the sharma family" → "The Sharma family"). The spelling comes
    // from guests whose party name this request doesn't change (so all members renamed together keep the new
    // spelling), else from the first row of the request that names the party.
    const renamed = new Set<string>();
    const firstSpelling = new Map<string, string>();
    for (const raw of input) {
      const p = guestUpsertItemSchema.safeParse(raw);
      if (!p.success) continue;
      const g = p.data.id
        ? byId.get(p.data.id.toLowerCase())
        : p.data.lastName && p.data.phone !== undefined
          ? byKey.get(loginKeyOf(p.data.lastName, p.data.phone, p.data.firstName))
          : undefined;
      if (g && p.data.partyName !== undefined && normalizePartyName(p.data.partyName) !== normalizePartyName(g.partyName)) renamed.add(g.id);
      const k = partyKey(p.data.partyName);
      if (k && !firstSpelling.has(k)) firstSpelling.set(k, p.data.partyName!);
    }
    // Same spelling rule as the admin party picker (most common among members).
    const untouchedSpelling = new Map(partyOptions(allGuests.filter((g) => !renamed.has(g.id))).map((o) => [o.key, o.name]));
    /** Existing members of a party (excluding `selfId`), as stored before this request. */
    const membersOf = (k: string, selfId?: string) => allGuests.filter((g) => g.id !== selfId && partyKey(g.partyName) === k).length;

    // Guests this request adds or renames, by row, so "rooms with" can name someone added in the same request.
    const requestNames = input.flatMap((raw, index) => {
      const p = guestUpsertItemSchema.safeParse(raw);
      return p.success && p.data.firstName && p.data.lastName ? [{ index, firstName: p.data.firstName, lastName: p.data.lastName }] : [];
    });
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
        if (item.phone === undefined) missing.phone = "Phone is required (or - / null for a guest who won't log in)";
        if (item.phone === null && !item.firstName) missing.firstName = "First name is required for a guest without a phone";
        if (Object.keys(missing).length) return fail(missing, "invalid");
        existing = byKey.get(loginKeyOf(item.lastName!, item.phone!, item.firstName));
      }

      // Matched on the login key: lastName / phone only identify the guest (a lower-case name or a bare
      // 4-digit ending must not overwrite what is stored). Changing them needs `id`.
      if (existing && !item.id) {
        delete item.lastName;
        delete item.phone;
      }
      const lastName = item.lastName ?? existing?.lastName ?? "";
      const phone = item.phone !== undefined ? item.phone : (existing?.phone ?? null);
      const key = loginKeyOf(lastName, phone, item.firstName ?? existing?.firstName);
      // No phone → no login (the guest is listed in their party and rooms but can't sign in).
      const login = phone ? { lastName, phoneLast4: phoneLast4(phone)! } : null;
      const keyChanged = !!existing && key !== rowKey(existing);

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
      if (existing && existing.id === opts.actorId && existing.role === "admin" && item.role !== undefined && item.role !== "admin")
        return fail({ role: "You can't remove your own admin role" }, "forbidden", login);
      if (!existing && !item.firstName) return fail({ firstName: "First name is required for a new guest" }, "invalid", login);
      const arrival = resolveArrival(item, existing);
      if ("errors" in arrival) return fail(arrival.errors, "invalid", login);
      const counts = resolvePartyCounts(item, existing);
      if ("errors" in counts) return fail(counts.errors, "invalid", login);

      seenKeys.set(key, index);
      if (existing) seenIds.set(existing.id, index);

      // Desired values for the fields present (null → the cleared value).
      const desired: Partial<Record<GuestUpsertField, unknown>> = {};
      let hotel: GuestUpsertResult["hotel"];
      for (const f of GUEST_UPSERT_FIELDS) {
        if (ARRIVAL_FIELDS.has(f) || PARTY_FIELDS.has(f)) continue;
        const v = item[f];
        if (v === undefined) continue;
        desired[f] = v === null ? (CLEARED[f] ?? null) : v;
      }
      Object.assign(desired, arrival.set, counts.set);
      let party: GuestUpsertResult["party"];
      if (typeof desired.partyName === "string") {
        const k = partyKey(desired.partyName)!;
        desired.partyName = untouchedSpelling.get(k) ?? firstSpelling.get(k) ?? desired.partyName;
        const members = membersOf(k, existing?.id);
        party = { name: desired.partyName as string, status: members > 0 ? "existing" : "new", members };
      }
      if (typeof desired.roomsWith === "string") {
        // Another guest, by full name: on the list (or added by this request), exactly one, not themselves.
        const self = existing ? fullName(existing) : fullName({ firstName: item.firstName ?? "", lastName });
        const other = findGuestByName([...allGuests, ...requestNames.filter((n) => n.index !== index)], desired.roomsWith);
        if (!other) {
          const any = [...allGuests, ...requestNames].some((g) => fullName(g).toLowerCase() === (desired.roomsWith as string).trim().replace(/\s+/g, " ").toLowerCase());
          return fail({ roomsWith: any ? `More than one guest is called "${desired.roomsWith}" — or that's this guest` : `No guest called "${desired.roomsWith}" — use their first and last name` }, "invalid", login);
        }
        if (fullName(other).toLowerCase() === self.toLowerCase() && (!existing || ("id" in other && other.id === existing.id)))
          return fail({ roomsWith: "A guest can't room with themselves" }, "invalid", login);
        desired.roomsWith = fullName(other);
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
        const from = existing ? storedValue(existing, f) : null;
        if (existing ? same(from, to) : to === null || same(to, CLEARED[f] ?? null)) continue;
        changes[f] = { from: from ?? null, to };
        (write as Record<string, unknown>)[COLUMN[f]] = f === "arrivalAt" && typeof to === "string" ? new Date(to) : to;
      }
      if ([...ARRIVAL_FIELDS].some((f) => f in changes))
        write.arrivalUpdatedAt = desired.arrivalFlight || desired.arrivalSelfArranged ? new Date() : null;

      if (!existing) {
        Object.assign(write, {
          firstName: item.firstName,
          lastName,
          phone,
          lastNameNormalized: normalizeLastName(lastName),
          phoneLast4: login?.phoneLast4 ?? null,
        });
        return { result: { index, action: "create", login, changes, ...(hotel ? { hotel } : {}), ...(party ? { party } : {}) }, write };
      }
      if (keyChanged) {
        write.lastNameNormalized = normalizeLastName(lastName);
        write.phoneLast4 = login?.phoneLast4 ?? null;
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
          ...(party ? { party } : {}),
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
