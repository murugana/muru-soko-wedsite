/**
 * Guest arrival details (flight + landing time at Chennai MAA, or "We'll get there ourselves") and the party rule:
 * guests sharing a party name (ignoring case and extra spaces) are done once any of them has entered a flight or said
 * they'll make their own way. Stored on the guests table, so the existing `guests` data_versions trigger keeps cached
 * views fresh.
 */
import { eq, sql } from "drizzle-orm";
import { partyArrivalFor, partyKey, type PartyMember } from "@/lib/arrival";
import type { ArrivalResponse, GuestProfile, PartyArrival } from "@/lib/types";
import { cached } from "./cache";
import { getDb } from "./db";
import { guests, type GuestRow } from "./db/schema";
import { toArrival } from "./mappers";
import type { ArrivalBody } from "./validation";

type MemberRow = Pick<
  GuestRow,
  "id" | "firstName" | "lastName" | "partyName" | "arrivalFlight" | "arrivalAt" | "arrivalUpdatedAt" | "arrivalSelfArranged"
>;

export const memberOf = (r: MemberRow): PartyMember => {
  const arrival = toArrival(r);
  return {
    id: r.id,
    firstName: r.firstName,
    lastName: r.lastName,
    partyName: r.partyName,
    arrival,
    arrivalSelfArranged: !arrival && !!r.arrivalSelfArranged,
    arrivalUpdatedAt: r.arrivalUpdatedAt ? r.arrivalUpdatedAt.toISOString() : null,
  };
};

const memberColumns = {
  id: guests.id,
  firstName: guests.firstName,
  lastName: guests.lastName,
  partyName: guests.partyName,
  arrivalFlight: guests.arrivalFlight,
  arrivalAt: guests.arrivalAt,
  arrivalUpdatedAt: guests.arrivalUpdatedAt,
  arrivalSelfArranged: guests.arrivalSelfArranged,
};

/** Every guest as a party member (arrival reminder recipients — always read fresh). */
export async function listPartyMembersDb(): Promise<PartyMember[]> {
  const db = await getDb();
  return (await db.select(memberColumns).from(guests)).map(memberOf);
}

/** Party arrival status straight from the database. */
export async function getPartyArrivalDb(
  guest: Pick<GuestProfile, "id" | "firstName" | "lastName" | "partyName" | "arrival" | "arrivalSelfArranged">,
): Promise<PartyArrival> {
  const self: PartyMember = {
    id: guest.id,
    firstName: guest.firstName,
    lastName: guest.lastName,
    partyName: guest.partyName,
    arrival: guest.arrival,
    arrivalSelfArranged: !!guest.arrivalSelfArranged,
  };
  const key = partyKey(guest.partyName);
  if (self.arrival || self.arrivalSelfArranged || !key) return partyArrivalFor(self, []);
  const db = await getDb();
  // Same normalisation as partyKey(), so names edited directly in the database still match.
  const rows = await db
    .select(memberColumns)
    .from(guests)
    .where(
      sql`lower(regexp_replace(btrim(${guests.partyName}), '\\s+', ' ', 'g')) = ${key} and (${guests.arrivalAt} is not null or ${guests.arrivalSelfArranged})`,
    );
  return partyArrivalFor(self, rows.map(memberOf));
}

/** Party arrival status for the logged-in guest (version-checked cache: any change to guests reloads it). */
export async function getPartyArrival(guest: GuestProfile): Promise<PartyArrival> {
  return cached("partyArrival", guest.id, () => getPartyArrivalDb(guest));
}

/** Read the guest's own arrival + party status fresh from the database (API responses). */
export async function getArrivalResponse(guestId: string): Promise<ArrivalResponse | null> {
  const db = await getDb();
  const [row] = await db.select(memberColumns).from(guests).where(eq(guests.id, guestId)).limit(1);
  if (!row) return null;
  const self = memberOf(row);
  return { arrival: self.arrival, selfArranged: self.arrivalSelfArranged, party: await getPartyArrivalDb(self) };
}

/**
 * Save the guest's own arrival answer. A flight clears "own way"; `selfArranged: true` clears the flight;
 * `selfArranged: false` only unsets "own way"; a flight of null clears both.
 */
export async function setArrival(guestId: string, body: ArrivalBody): Promise<ArrivalResponse | null> {
  const db = await getDb();
  const now = new Date();
  const set: Partial<typeof guests.$inferInsert> =
    "selfArranged" in body
      ? body.selfArranged
        ? { arrivalSelfArranged: true, arrivalFlight: null, arrivalAt: null, arrivalUpdatedAt: now }
        : { arrivalSelfArranged: false }
      : body.flightNumber === null
        ? { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false, arrivalUpdatedAt: null }
        : { arrivalFlight: body.flightNumber, arrivalAt: new Date(body.arrivalAt), arrivalSelfArranged: false, arrivalUpdatedAt: now };
  const rows = await db.update(guests).set(set).where(eq(guests.id, guestId)).returning({ id: guests.id });
  if (!rows.length) return null;
  return getArrivalResponse(guestId);
}
