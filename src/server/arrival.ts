/**
 * Guest arrival details (flight + landing time at Chennai MAA, or "We'll get there ourselves"). Answers are per person
 * and stored on the guests table: a guest can answer for any members of their party at once (`applyTo`), and
 * `arrival_by` records who gave each answer. The existing `guests` data_versions trigger keeps cached views fresh.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { hasArrivalAnswer, partyArrivalFor, partyKey, type PartyMember } from "@/lib/arrival";
import type { ArrivalMember, ArrivalResponse, PartyArrival } from "@/lib/types";
import { cached } from "./cache";
import { getDb } from "./db";
import { guests, type GuestRow } from "./db/schema";
import { HttpError } from "./http";
import { toArrival } from "./mappers";
import type { ArrivalBody } from "./validation";

type MemberRow = Pick<
  GuestRow,
  "id" | "firstName" | "lastName" | "partyName" | "kid" | "arrivalFlight" | "arrivalAt" | "arrivalUpdatedAt" | "arrivalSelfArranged" | "arrivalBy"
>;

/** A guest as a party member, with the arrival answer stored for them and who gave it. */
export const memberOf = (r: MemberRow): PartyMember & { kid: boolean } => {
  const arrival = toArrival(r);
  return {
    id: r.id,
    firstName: r.firstName,
    lastName: r.lastName,
    partyName: r.partyName,
    kid: r.kid,
    arrival,
    arrivalSelfArranged: !arrival && !!r.arrivalSelfArranged,
    arrivalUpdatedAt: r.arrivalUpdatedAt ? r.arrivalUpdatedAt.toISOString() : null,
    arrivalBy: r.arrivalBy,
  };
};

const memberColumns = {
  id: guests.id,
  firstName: guests.firstName,
  lastName: guests.lastName,
  partyName: guests.partyName,
  kid: guests.kid,
  arrivalFlight: guests.arrivalFlight,
  arrivalAt: guests.arrivalAt,
  arrivalUpdatedAt: guests.arrivalUpdatedAt,
  arrivalSelfArranged: guests.arrivalSelfArranged,
  arrivalBy: guests.arrivalBy,
};

/** Every guest as a party member (arrival reminder recipients — always read fresh). */
export async function listPartyMembersDb(): Promise<PartyMember[]> {
  const db = await getDb();
  return (await db.select(memberColumns).from(guests)).map(memberOf);
}

/** The guest and the rest of their party (same normalisation as partyKey(), so names edited directly in the database
 *  still match), plus whoever gave one of their answers. The guest comes first; null = no such guest. */
async function loadParty(guestId: string) {
  const db = await getDb();
  const [row] = await db.select(memberColumns).from(guests).where(eq(guests.id, guestId)).limit(1);
  if (!row) return null;
  const self = memberOf(row);
  const key = partyKey(row.partyName);
  const others = key
    ? (
        await db
          .select(memberColumns)
          .from(guests)
          .where(sql`lower(regexp_replace(btrim(${guests.partyName}), '\\s+', ' ', 'g')) = ${key} and ${guests.id} <> ${guestId}`)
      ).map(memberOf)
    : [];
  const party = [self, ...others];
  const known = new Set(party.map((m) => m.id));
  const setterIds = [...new Set(party.map((m) => m.arrivalBy).filter((id): id is string => !!id && !known.has(id)))];
  const setters = setterIds.length ? (await db.select(memberColumns).from(guests).where(inArray(guests.id, setterIds))).map(memberOf) : [];
  return { self, party, setters };
}

const byName = (a: PartyMember, b: PartyMember) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`) || a.id.localeCompare(b.id);

/** The guest's arrival status straight from the database (null = no such guest). */
export async function getPartyArrivalDb(guestId: string): Promise<PartyArrival | null> {
  const p = await loadParty(guestId);
  if (!p) return null;
  const othersUnanswered = p.party.filter((m) => m.id !== guestId && !hasArrivalAnswer(m)).length;
  return { ...partyArrivalFor(p.self, [...p.party, ...p.setters]), othersUnanswered };
}

/** The logged-in guest's arrival status (version-checked cache: any change to guests reloads it). */
export async function getPartyArrival(guest: { id: string; partyName: string | null }): Promise<PartyArrival> {
  return cached("partyArrival", guest.id, async () => (await getPartyArrivalDb(guest.id)) ?? { partyName: guest.partyName, filled: false, filledBy: null });
}

/** Read the guest's arrival answer, who gave it and their party's answers fresh from the database (API responses). */
export async function getArrivalResponse(guestId: string): Promise<ArrivalResponse | null> {
  const p = await loadParty(guestId);
  if (!p) return null;
  const everyone = [...p.party, ...p.setters];
  const nameOf = new Map(everyone.map((m) => [m.id, m]));
  const members: ArrivalMember[] = [p.self, ...p.party.slice(1).sort(byName)].map((m) => {
    const setter = m.arrivalBy && m.arrivalBy !== m.id ? nameOf.get(m.arrivalBy) : undefined;
    return {
      guestId: m.id,
      firstName: m.firstName,
      lastName: m.lastName,
      you: m.id === guestId,
      kid: m.kid,
      arrival: m.arrival,
      selfArranged: m.arrivalSelfArranged,
      by: hasArrivalAnswer(m) && m.arrivalBy ? (m.arrivalBy === guestId ? "you" : setter ? `${setter.firstName} ${setter.lastName}`.trim() : null) : null,
    };
  });
  return { arrival: p.self.arrival, selfArranged: p.self.arrivalSelfArranged, party: partyArrivalFor(p.self, everyone), members };
}

/**
 * Save an arrival answer for the guest and/or members of their party (`applyTo`: guest ids in the party, "unanswered"
 * = the guest plus every member without an answer; omitted = just the guest). A flight clears "own way";
 * `selfArranged: true` clears the flight; `selfArranged: false` only unsets "own way"; a flight of null clears both.
 * Each answer records who gave it (arrival_by). Someone outside the party → 400, nothing saved.
 * Returns the guest's response and the ids whose answer was written.
 */
export async function setArrival(guestId: string, body: ArrivalBody): Promise<{ response: ArrivalResponse; changed: string[] } | null> {
  const p = await loadParty(guestId);
  if (!p) return null;
  const inParty = new Map(p.party.map((m) => [m.id, m]));
  let targets: string[];
  if (body.applyTo === undefined) targets = [guestId];
  else if (body.applyTo === "unanswered") targets = p.party.filter((m) => m.id === guestId || !hasArrivalAnswer(m)).map((m) => m.id);
  else {
    const outside = body.applyTo.filter((id) => !inParty.has(id));
    if (outside.length) throw new HttpError(400, "You can only add arrival details for people in your party");
    targets = body.applyTo;
  }
  const now = new Date();
  const set: Partial<typeof guests.$inferInsert> =
    "selfArranged" in body
      ? body.selfArranged
        ? { arrivalSelfArranged: true, arrivalFlight: null, arrivalAt: null, arrivalUpdatedAt: now, arrivalBy: guestId }
        : { arrivalSelfArranged: false }
      : body.flightNumber === null
        ? { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false, arrivalUpdatedAt: null, arrivalBy: null }
        : { arrivalFlight: body.flightNumber, arrivalAt: new Date(body.arrivalAt), arrivalSelfArranged: false, arrivalUpdatedAt: now, arrivalBy: guestId };
  // Undoing "own way" only touches those who had it.
  if ("selfArranged" in body && !body.selfArranged) targets = targets.filter((id) => inParty.get(id)?.arrivalSelfArranged);
  if (targets.length) {
    const db = await getDb();
    await db.update(guests).set(set).where(inArray(guests.id, targets));
  }
  const response = await getArrivalResponse(guestId);
  return response ? { response, changed: targets } : null;
}
