/**
 * Guest arrival details (flight + landing time at Chennai MAA) and the party rule: guests sharing a party name
 * (ignoring case and extra spaces) are done once any of them has entered arrival details.
 * Stored on the guests table, so the existing `guests` data_versions trigger keeps cached views fresh.
 */
import { eq, sql } from "drizzle-orm";
import { partyArrivalFor, partyKey, type PartyMember } from "@/lib/arrival";
import type { ArrivalResponse, GuestProfile, PartyArrival } from "@/lib/types";
import { cached } from "./cache";
import { getDb } from "./db";
import { guests, type GuestRow } from "./db/schema";
import { toArrival } from "./mappers";
import type { ArrivalBody } from "./validation";

const member = (r: Pick<GuestRow, "id" | "firstName" | "lastName" | "partyName" | "arrivalFlight" | "arrivalAt" | "arrivalUpdatedAt">): PartyMember => ({
  id: r.id,
  firstName: r.firstName,
  lastName: r.lastName,
  partyName: r.partyName,
  arrival: toArrival(r),
});

/** Party arrival status straight from the database. */
export async function getPartyArrivalDb(guest: Pick<GuestProfile, "id" | "firstName" | "lastName" | "partyName" | "arrival">): Promise<PartyArrival> {
  const self: PartyMember = { id: guest.id, firstName: guest.firstName, lastName: guest.lastName, partyName: guest.partyName, arrival: guest.arrival };
  const key = partyKey(guest.partyName);
  if (self.arrival || !key) return partyArrivalFor(self, []);
  const db = await getDb();
  // Same normalisation as partyKey(), so names edited directly in the database still match.
  const rows = await db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      partyName: guests.partyName,
      arrivalFlight: guests.arrivalFlight,
      arrivalAt: guests.arrivalAt,
      arrivalUpdatedAt: guests.arrivalUpdatedAt,
    })
    .from(guests)
    .where(sql`lower(regexp_replace(btrim(${guests.partyName}), '\\s+', ' ', 'g')) = ${key} and ${guests.arrivalAt} is not null`);
  return partyArrivalFor(self, rows.map(member));
}

/** Party arrival status for the logged-in guest (version-checked cache: any change to guests reloads it). */
export async function getPartyArrival(guest: GuestProfile): Promise<PartyArrival> {
  return cached("partyArrival", guest.id, () => getPartyArrivalDb(guest));
}

/** Read the guest's own arrival + party status fresh from the database (API responses). */
export async function getArrivalResponse(guestId: string): Promise<ArrivalResponse | null> {
  const db = await getDb();
  const [row] = await db.select().from(guests).where(eq(guests.id, guestId)).limit(1);
  if (!row) return null;
  const self = member(row);
  return { arrival: self.arrival, party: await getPartyArrivalDb(self) };
}

/** Save (or clear, when both are null) the guest's own arrival details. */
export async function setArrival(guestId: string, body: ArrivalBody): Promise<ArrivalResponse | null> {
  const db = await getDb();
  const cleared = body.flightNumber === null;
  const rows = await db
    .update(guests)
    .set({
      arrivalFlight: body.flightNumber,
      arrivalAt: body.arrivalAt ? new Date(body.arrivalAt) : null,
      arrivalUpdatedAt: cleared ? null : new Date(),
    })
    .where(eq(guests.id, guestId))
    .returning({ id: guests.id });
  if (!rows.length) return null;
  return getArrivalResponse(guestId);
}
