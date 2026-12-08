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
 *   Answers are per person; `arrivalAlsoFor` (party members, by id or full name) gives the row's resulting answer to
 *   them too, recorded as given by this guest (arrival_by). Someone outside the party, or a member whose own row in the
 *   request also sets an arrival, is an error.
 * - Party counts (partyAdults, partyKids) follow resolvePartyCounts (src/lib/party-counts.ts). They are a party fact:
 *   the database (trigger guests_party_sync, drizzle/0020) gives every member the same counts. The plan reports those
 *   members (and the `arrivalAlsoFor` ones) as `alsoUpdates`; two rows giving one party different counts is an error.
 * - `room` is a room-list room (label, any case). With everyone in it after the whole request, a room fuller than it
 *   sleeps, an extra bed it needs but the hotel hasn't set up, and a need it doesn't meet (floor, separate beds) are
 *   warnings — never errors.
 * - `roomsWith` entries must each be exactly one guest (the trigger guests_rooms_with_check refuses unknown ids).
 */
import { changesOfUpsert, notifyStaffOfGuestChanges } from "./guest-change-notify";
import { findGuestByName, fullName, headCount, overCapacity, unmetNeeds } from "@/lib/room-needs";
import { findRoom } from "@/lib/rooms";
import { eq, inArray } from "drizzle-orm";
import type { ZodError } from "zod";
import { normalizePartyName, partyKey } from "@/lib/arrival";
import { partyOptions } from "@/lib/guest-groups";
import { PARTY_COUNT_FIELDS, resolvePartyCounts } from "@/lib/party-counts";
import { GUEST_UPSERT_FIELDS, type GuestUpsertField, type GuestUpsertResponse, type GuestUpsertResult } from "@/lib/types";
import { getDb, type Db } from "./db";
import { HttpError } from "./http";
import { events, guests, hotels, rooms, type GuestRow } from "./db/schema";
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
  /** False = don't send the "guest-change" notice (the caller sends its own, e.g. "guest-signup" for /join). */
  notifyStaff?: boolean;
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
  room: "roomLabel",
  checkIn: "checkIn",
  checkOut: "checkOut",
  notes: "accommodationNotes",
  partyName: "partyName",
  partyAdults: "partyAdults",
  partyKids: "partyKids",
  arrivalFlight: "arrivalFlight",
  arrivalAt: "arrivalAt",
  arrivalSelfArranged: "arrivalSelfArranged",
  kid: "kid",
  floorNeed: "floorNeed",
  separateBeds: "separateBeds",
  roomsWith: "roomsWith",
  noHotel: "noHotel",
  attending: "attendingEventIds",
  needsTransport: "needsTransport",
  needsReturnTransport: "needsReturnTransport",
  leaveAt: "leaveAt",
  departureFlight: "departureFlight",
  departureAt: "departureAt",
};
const CLEARED: Partial<Record<GuestUpsertField, unknown>> = {
  invitations: [],
  stayingOnProperty: false,
  role: "guest",
  arrivalSelfArranged: false,
  kid: false,
  separateBeds: false,
  roomsWith: [],
  noHotel: false,
};
const ARRIVAL_FIELDS = new Set<GuestUpsertField>(["arrivalFlight", "arrivalAt", "arrivalSelfArranged"]);
/** The flight home: resolved together by resolveDepartureFlight. */
const DEPARTURE_FLIGHT_FIELDS = new Set<GuestUpsertField>(["departureFlight", "departureAt"]);
const DEPARTURE_FIELDS = new Set<GuestUpsertField>(["leaveAt", "departureFlight", "departureAt"]);
/** Fields stored as timestamps (sent and reported as UTC ISO strings). */
const TIMESTAMP_FIELDS = new Set<GuestUpsertField>(["arrivalAt", "leaveAt", "departureAt"]);
/** Resolved together by resolvePartyCounts. */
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
/**
 * The flight home (departureFlight + departureAt): both or neither. Clearing one alone clears the other. Returns the
 * resulting values (only when either was sent), or per-field errors.
 */
export function resolveDepartureFlight(
  item: Pick<GuestUpsertItem, "departureFlight" | "departureAt">,
  existing: Pick<GuestRow, "departureFlight" | "departureAt"> | undefined,
): { set: { departureFlight?: string | null; departureAt?: string | null } } | { errors: Record<string, string> } {
  const hasFlight = item.departureFlight !== undefined;
  const hasAt = item.departureAt !== undefined;
  if (!hasFlight && !hasAt) return { set: {} };
  let flight = hasFlight ? (item.departureFlight ?? null) : (existing?.departureFlight ?? null);
  let at = hasAt ? (item.departureAt ?? null) : (existing?.departureAt?.toISOString() ?? null);
  if (hasFlight && item.departureFlight === null && !hasAt) at = null;
  if (hasAt && item.departureAt === null && !hasFlight) flight = null;
  if (flight && !at) return { errors: { departureAt: "departureAt (when the flight leaves) is required with departureFlight" } };
  if (at && !flight) return { errors: { departureFlight: "departureFlight is required with departureAt" } };
  return { set: { departureFlight: flight, departureAt: at } };
}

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
  /** "Rooms with" naming guests this request adds ("@row:<index>"): written once those rows have ids. */
  roomsWithRefs?: string[];
  /** `arrivalAlsoFor`: existing guests who get this row's resulting arrival answer. */
  arrivalAlso?: { ids: string[]; set: { arrivalFlight: string | null; arrivalAt: string | null; arrivalSelfArranged: boolean } };
}

export async function upsertGuests(input: readonly unknown[], opts: UpsertOptions = {}): Promise<UpsertOutcome> {
  const dryRun = !!opts.dryRun;
  const db = await getDb();
  try {
    const outcome = await plan(db, input, opts, dryRun);
    // Admins and managers hear about every saved change (after the commit; never fails the save).
    if (opts.notifyStaff !== false && outcome.saved && (outcome.response.summary.created > 0 || outcome.response.summary.updated > 0)) {
      await notifyStaffOfGuestChanges(opts.actorId, await changesOfUpsert(outcome.response));
    }
    return outcome;
  } catch (err) {
    // A concurrent write took the same login key between planning and writing.
    if (isUniqueViolation(err)) throw new HttpError(409, "Another guest has the same last name and phone ending — try again");
    // A database guard (drizzle/0020): "rooms with" naming a guest that no longer exists.
    const guard = guardMessage(err);
    if (guard) throw new HttpError(409, guard);
    throw err;
  }
}

/** The message of a database guard (check / foreign-key violation raised by a trigger), if that's what `err` is. */
const guardMessage = (err: unknown): string | null => {
  const e = err as { code?: string; message?: string; cause?: unknown } | null;
  if (!e) return null;
  if ((e.code === "23514" || e.code === "23503") && e.message) return `${e.message} — nothing was saved`;
  return e.cause ? guardMessage(e.cause) : null;
};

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
    const eventRows = await tx.select({ id: events.id, slug: events.slug }).from(events);
    const eventSlug = new Map(eventRows.map((e) => [e.id, e.slug]));
    const roomList = await tx.select().from(rooms);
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

    // "Rooms with" candidates: every guest by their name after this request (a row that renames a guest counts under
    // its new name), plus guests this request adds (they have no id yet: "@row:<index>", filled in after the insert).
    const requestRows = input.map((raw, index) => {
      const p = guestUpsertItemSchema.safeParse(raw);
      if (!p.success) return null;
      const g = p.data.id
        ? byId.get(p.data.id.toLowerCase())
        : p.data.lastName && p.data.phone !== undefined
          ? byKey.get(loginKeyOf(p.data.lastName, p.data.phone, p.data.firstName))
          : undefined;
      const firstName = p.data.firstName ?? g?.firstName;
      const lastName = p.data.lastName ?? g?.lastName;
      return firstName && lastName ? { index, ref: g?.id ?? `@row:${index}`, firstName, lastName } : null;
    });
    const touched = new Set(requestRows.flatMap((r) => (r && !r.ref.startsWith("@") ? [r.ref] : [])));
    const candidates = [
      ...allGuests.filter((g) => !touched.has(g.id)).map((g) => ({ index: -1, ref: g.id, firstName: g.firstName, lastName: g.lastName })),
      ...requestRows.filter((r): r is NonNullable<typeof r> => !!r),
    ];
    const nameOfRef = (ref: string) => {
      const c = candidates.find((x) => x.ref === ref);
      return c ? fullName(c) : (byId.get(ref) ? fullName(byId.get(ref)!) : ref);
    };
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
      const departure = resolveDepartureFlight(item, existing);
      if ("errors" in departure) return fail(departure.errors, "invalid", login);

      seenKeys.set(key, index);
      if (existing) seenIds.set(existing.id, index);

      // Desired values for the fields present (null → the cleared value).
      const desired: Partial<Record<GuestUpsertField, unknown>> = {};
      let hotel: GuestUpsertResult["hotel"];
      for (const f of GUEST_UPSERT_FIELDS) {
        if (ARRIVAL_FIELDS.has(f) || PARTY_FIELDS.has(f) || DEPARTURE_FLIGHT_FIELDS.has(f)) continue;
        const v = item[f];
        if (v === undefined) continue;
        desired[f] = v === null ? (CLEARED[f] ?? null) : v;
      }
      Object.assign(desired, arrival.set, counts.set, departure.set);
      let party: GuestUpsertResult["party"];
      if (typeof desired.partyName === "string") {
        const k = partyKey(desired.partyName)!;
        desired.partyName = untouchedSpelling.get(k) ?? firstSpelling.get(k) ?? desired.partyName;
        const members = membersOf(k, existing?.id);
        party = { name: desired.partyName as string, status: members > 0 ? "existing" : "new", members };
      }
      if (Array.isArray(desired.roomsWith)) {
        // Other guests, each by id or full name: exactly one guest (on the list or added by this request), not themselves.
        const selfRef = existing?.id ?? `@row:${index}`;
        const refs: string[] = [];
        for (const want of desired.roomsWith as string[]) {
          const found = UUID.test(want) ? candidates.filter((c) => c.ref === want.toLowerCase()) : candidates.filter((c) => findGuestByName([c], want));
          if (found.length === 0)
            return fail({ roomsWith: UUID.test(want) ? `No guest with id ${want}` : `No guest called "${want}" — use their first and last name` }, "invalid", login);
          if (found.length > 1) return fail({ roomsWith: `More than one guest is called "${want}" — use their id` }, "invalid", login);
          if (found[0].ref === selfRef) return fail({ roomsWith: "A guest can't share a room with themselves" }, "invalid", login);
          if (!refs.includes(found[0].ref)) refs.push(found[0].ref);
        }
        desired.roomsWith = refs;
      }
      let arrivalAlso: Plan["arrivalAlso"];
      if (item.arrivalAlsoFor?.length) {
        const ids: string[] = [];
        for (const want of item.arrivalAlsoFor) {
          const pool = candidates.filter((c) => !c.ref.startsWith("@"));
          const found = UUID.test(want) ? pool.filter((c) => c.ref === want.toLowerCase()) : pool.filter((c) => findGuestByName([c], want));
          if (found.length === 0)
            return fail({ arrivalAlsoFor: UUID.test(want) ? `No guest with id ${want}` : `No guest called "${want}" — use their first and last name` }, "invalid", login);
          if (found.length > 1) return fail({ arrivalAlsoFor: `More than one guest is called "${want}" — use their id` }, "invalid", login);
          if (found[0].ref !== existing?.id && !ids.includes(found[0].ref)) ids.push(found[0].ref);
        }
        const now = resolveArrival(item, existing);
        if (ids.length && "set" in now)
          arrivalAlso = { ids, set: { arrivalFlight: now.set.arrivalFlight ?? null, arrivalAt: now.set.arrivalAt ?? null, arrivalSelfArranged: !!now.set.arrivalSelfArranged } };
      }
      if (typeof desired.room === "string") {
        const room = findRoom(roomList, desired.room);
        if (!room) return fail({ room: `There is no room "${desired.room}" on the room list` }, "invalid", login);
        desired.room = room.label;
      }
      if (typeof desired.hotelName === "string") {
        const canonical = hotelByLower.get(desired.hotelName.toLowerCase());
        desired.hotelName = canonical ?? desired.hotelName;
        hotel = { name: desired.hotelName as string, status: canonical ? "existing" : "new" };
      }
      // "Not staying at a hotel" and a hotel exclude each other: whichever this row sets wins.
      if (desired.noHotel === true) {
        desired.hotelName = null;
        desired.stayingOnProperty = false;
      } else if (!("noHotel" in desired) && (typeof desired.hotelName === "string" || desired.stayingOnProperty === true)) {
        desired.noHotel = false;
      }
      if (Array.isArray(desired.attending)) {
        // Events by slug or id → ids (stored); reported back as slugs.
        const ids: string[] = [];
        for (const want of desired.attending as string[]) {
          const e = eventRows.find((r) => r.id === want || r.slug.toLowerCase() === want);
          if (!e) return fail({ attending: `There is no event "${want}"` }, "invalid", login);
          if (!ids.includes(e.id)) ids.push(e.id);
        }
        desired.attending = ids;
      }

      const changes: GuestUpsertResult["changes"] = {};
      const write: Partial<GuestInsert> = {};
      let roomsWithRefs: string[] | undefined;
      for (const f of GUEST_UPSERT_FIELDS) {
        if (!(f in desired)) continue;
        const to = desired[f];
        const from = existing ? storedValue(existing, f) : null;
        if (existing ? same(from, to) : to === null || same(to, CLEARED[f] ?? null)) continue;
        const slugs = (v: unknown) => (v == null ? null : (v as string[]).map((id) => eventSlug.get(id) ?? id));
        changes[f] =
          f === "roomsWith"
            ? { from: ((from as string[] | null) ?? []).map(nameOfRef), to: (to as string[]).map(nameOfRef) }
            : f === "attending"
              ? { from: slugs(from), to: slugs(to) }
              : { from: from ?? null, to };
        (write as Record<string, unknown>)[COLUMN[f]] =
          TIMESTAMP_FIELDS.has(f) && typeof to === "string" ? new Date(to) : f === "roomsWith" ? (to as string[]).filter((r) => !r.startsWith("@")) : to;
        if (f === "roomsWith" && (to as string[]).some((r) => r.startsWith("@"))) roomsWithRefs = to as string[];
      }
      if ([...ARRIVAL_FIELDS].some((f) => f in changes))
        write.arrivalUpdatedAt = desired.arrivalFlight || desired.arrivalSelfArranged ? new Date() : null;
      if ([...DEPARTURE_FIELDS].some((f) => f in changes)) write.departureUpdatedAt = new Date();

      if (!existing) {
        Object.assign(write, {
          firstName: item.firstName,
          lastName,
          phone,
          lastNameNormalized: normalizeLastName(lastName),
          phoneLast4: login?.phoneLast4 ?? null,
        });
        return { result: { index, action: "create", login, changes, ...(hotel ? { hotel } : {}), ...(party ? { party } : {}) }, write, roomsWithRefs, arrivalAlso };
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
        roomsWithRefs,
        arrivalAlso,
      };
    });

    wholeRequestChecks(plans, allGuests, roomList);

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
      for (const p of plans) {
        if (!p.roomsWithRefs) continue;
        const ids = p.roomsWithRefs.map((r) => (r.startsWith("@row:") ? plans[Number(r.slice(5))].result.guestId! : r));
        await tx.update(guests).set({ roomsWith: ids }).where(eq(guests.id, p.result.guestId ?? p.existing!.id));
      }
      for (const p of plans) {
        if (!p.arrivalAlso?.ids.length) continue;
        const { arrivalFlight, arrivalAt, arrivalSelfArranged } = p.arrivalAlso.set;
        const answered = !!(arrivalFlight && arrivalAt) || arrivalSelfArranged;
        await tx
          .update(guests)
          .set({
            arrivalFlight,
            arrivalAt: arrivalAt ? new Date(arrivalAt) : null,
            arrivalSelfArranged,
            arrivalUpdatedAt: answered ? new Date() : null,
            arrivalBy: answered ? (p.result.guestId ?? p.existing!.id) : null,
          })
          .where(inArray(guests.id, p.arrivalAlso.ids));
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

// ---------------------------------------------------------------------------------------------
// Checks across the whole request: room capacity, room needs, party counts, and the party members a row also changes.

type RoomRow = typeof rooms.$inferSelect;
/** A guest as they will be after the request. */
type Final = Pick<
  GuestRow,
  "firstName" | "lastName" | "partyName" | "roomLabel" | "kid" | "floorNeed" | "separateBeds" | "partyAdults" | "partyKids" | "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged"
> & {
  id: string | null;
  plan?: Plan;
};

const failPlan = (p: Plan, errors: Record<string, string>) => {
  p.result = { index: p.result.index, action: "error", login: p.result.login, errors };
  p.code = "invalid";
  p.write = undefined;
};
const touches = (p: Plan, ...cols: (keyof GuestInsert)[]) => !!p.write && cols.some((c) => c in p.write!);
const ARRIVAL_COLUMNS: (keyof GuestInsert)[] = ["arrivalFlight", "arrivalAt", "arrivalSelfArranged"];

function wholeRequestChecks(plans: Plan[], allGuests: readonly GuestRow[], roomList: readonly RoomRow[]) {
  const ok = () => plans.filter((p) => p.result.action !== "error");
  const finals = new Map<string, Final>(allGuests.map((g) => [g.id, { ...g }]));
  for (const p of ok()) {
    const ref = p.existing?.id ?? `@row:${p.result.index}`;
    const base: Final = finals.get(ref) ?? {
      id: null,
      firstName: "",
      lastName: "",
      partyName: null,
      roomLabel: null,
      kid: false,
      floorNeed: null,
      separateBeds: false,
      partyAdults: null,
      partyKids: null,
      arrivalFlight: null,
      arrivalAt: null,
      arrivalSelfArranged: false,
    };
    finals.set(ref, { ...base, ...(p.write as Partial<Final>), plan: p });
  }
  const all = [...finals.values()];
  const nameOf = (f: Final) => fullName(f);

  // Party counts: a guest joining a party without counts of their own takes the party's.
  for (const p of ok()) {
    if (!touches(p, "partyName") || touches(p, "partyAdults", "partyKids")) continue;
    const me = finals.get(p.existing?.id ?? `@row:${p.result.index}`)!;
    const k = partyKey(me.partyName);
    const from = k ? all.find((f) => f !== me && partyKey(f.partyName) === k && (f.partyAdults != null || f.partyKids != null)) : undefined;
    if (!from || (from.partyAdults === me.partyAdults && from.partyKids === me.partyKids)) continue;
    p.result.changes = {
      ...p.result.changes,
      partyAdults: { from: p.existing?.partyAdults ?? null, to: from.partyAdults },
      partyKids: { from: p.existing?.partyKids ?? null, to: from.partyKids },
    };
    Object.assign(p.write!, { partyAdults: from.partyAdults, partyKids: from.partyKids });
    Object.assign(me, { partyAdults: from.partyAdults, partyKids: from.partyKids });
    if (p.result.action === "unchanged") p.result.action = "update";
  }
  // Two rows giving one party different counts.
  const countsBy = new Map<string, Plan>();
  for (const p of ok()) {
    if (!touches(p, "partyAdults", "partyKids")) continue;
    const me = finals.get(p.existing?.id ?? `@row:${p.result.index}`)!;
    const k = partyKey(me.partyName);
    if (!k) continue;
    const earlier = countsBy.get(k);
    if (!earlier) {
      countsBy.set(k, p);
      continue;
    }
    const e = finals.get(earlier.existing?.id ?? `@row:${earlier.result.index}`)!;
    if (e.partyAdults !== me.partyAdults || e.partyKids !== me.partyKids)
      failPlan(p, { partyAdults: `Row ${earlier.result.index + 1} gives this party different adults / kids (they are the same for the whole party)` });
  }

  // Room capacity and needs, with everyone in each room after the request: warnings, never errors.
  const byLabel = new Map(roomList.map((r) => [r.label, r]));
  for (const p of ok()) {
    const me = finals.get(p.existing?.id ?? `@row:${p.result.index}`)!;
    const room = me.roomLabel ? byLabel.get(me.roomLabel) : undefined;
    if (!room) continue;
    const lines: string[] = [];
    if (touches(p, "roomLabel", "kid")) {
      const { adults, kids } = headCount(all.filter((f) => f.roomLabel === room.label));
      const over = overCapacity(adults, kids, room);
      if (over) lines.push(`Room ${room.label} is over capacity: ${over}`);
    }
    // The guest's own needs (floor, separate beds).
    if (touches(p, "roomLabel", "floorNeed", "separateBeds"))
      lines.push(...unmetNeeds([{ ...me, id: me.id ?? "", floorNeed: me.floorNeed === "ground" || me.floorNeed === "first" ? me.floorNeed : null }], room));
    if (lines.length) p.result.warnings = { ...p.result.warnings, room: lines.join("; ") };
  }

  // `arrivalAlsoFor`: party members only, and not ones whose own row sets an arrival.
  for (const p of ok()) {
    if (!p.arrivalAlso) continue;
    const me = finals.get(p.existing?.id ?? `@row:${p.result.index}`)!;
    const k = partyKey(me.partyName);
    for (const id of p.arrivalAlso.ids) {
      const f = finals.get(id);
      if (!f) continue;
      if (!k || partyKey(f.partyName) !== k) {
        failPlan(p, { arrivalAlsoFor: `${nameOf(f)} isn't in ${nameOf(me) || "this guest"}'s party` });
        break;
      }
      if (f.plan && f.plan.result.action !== "error" && touches(f.plan, ...ARRIVAL_COLUMNS)) {
        failPlan(p, { arrivalAlsoFor: `Row ${f.plan.result.index + 1} sets ${nameOf(f)}'s own arrival` });
        break;
      }
    }
  }

  // Party members (not in the request) whose counts the database will bring in line with this row, and those who get
  // this row's arrival answer (arrivalAlsoFor).
  const inRequest = new Set(ok().flatMap((p) => (p.existing ? [p.existing.id] : [])));
  for (const p of ok()) {
    const me = finals.get(p.existing?.id ?? `@row:${p.result.index}`)!;
    const k = partyKey(me.partyName);
    if (!k) continue;
    const others = all.filter((f) => f !== me && f.id && !inRequest.has(f.id) && partyKey(f.partyName) === k);
    const also = new Map<string, { guestId: string; name: string; fields: GuestUpsertField[] }>();
    const add = (f: Final, fields: GuestUpsertField[]) => {
      const e = also.get(f.id!) ?? { guestId: f.id!, name: nameOf(f), fields: [] };
      for (const x of fields) if (!e.fields.includes(x)) e.fields.push(x);
      also.set(f.id!, e);
    };
    if (touches(p, "partyAdults", "partyKids") && !touches(p, "partyName"))
      for (const f of others) if (f.partyAdults !== me.partyAdults || f.partyKids !== me.partyKids) add(f, ["partyAdults", "partyKids"]);
    if (p.arrivalAlso) {
      const want = p.arrivalAlso.set;
      for (const id of p.arrivalAlso.ids) {
        const f = finals.get(id);
        if (!f) continue;
        const differs =
          (f.arrivalFlight ?? null) !== want.arrivalFlight ||
          (f.arrivalAt ? f.arrivalAt.toISOString() : null) !== (want.arrivalAt ? new Date(want.arrivalAt).toISOString() : null) ||
          !!f.arrivalSelfArranged !== want.arrivalSelfArranged;
        if (differs) add(f, ["arrivalFlight", "arrivalAt", "arrivalSelfArranged"]);
      }
      if (also.size && p.result.action === "unchanged") p.result.action = "update";
    }
    if (also.size) p.result.alsoUpdates = [...also.values()];
  }
}
