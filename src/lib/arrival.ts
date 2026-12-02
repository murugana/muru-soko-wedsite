/**
 * Party + arrival rules shared by the server (/api/me/arrival, home banner) and the admin guest list.
 * Pure — no DB access.
 */
import { tzAbbreviation, utcIsoToZonedLocal, zonedLocalToUtcIso } from "./time";
import type { Arrival, PartyArrival } from "./types";

/** "  The  Sharma family " → "The Sharma family"; blank → null. */
export function normalizePartyName(name: string | null | undefined): string | null {
  const s = (name ?? "").trim().replace(/\s+/g, " ");
  return s ? s : null;
}

/** Key that identifies a party: the party name ignoring case and extra spaces (null = no party name). */
export function partyKey(name: string | null | undefined): string | null {
  return normalizePartyName(name)?.toLowerCase() ?? null;
}

/** " ek  544 " → "EK 544". */
export function normalizeFlightNumber(input: string): string {
  return input.trim().replace(/\s+/g, " ").toUpperCase();
}

/** Airline code + number, e.g. "EK 544", "6E-2345", "QR529" (2–10 characters, at least one digit). */
export function isValidFlightNumber(flight: string): boolean {
  return /^(?=.*\d)[A-Z0-9][A-Z0-9 -]{1,9}$/.test(flight);
}

export interface PartyMember {
  id: string;
  firstName: string;
  lastName: string;
  partyName: string | null;
  arrival: Arrival | null;
}

/**
 * Arrival status of `guest`'s party among `members` (may include guests of other parties and the guest themself).
 * The guest's own details win; otherwise the most recently updated member's details count for the whole party.
 * A guest without a party name only counts their own details.
 */
export function partyArrivalFor(guest: PartyMember, members: readonly PartyMember[]): PartyArrival {
  const key = partyKey(guest.partyName);
  const toFilled = (m: PartyMember) => ({ guestId: m.id, firstName: m.firstName, lastName: m.lastName, arrival: m.arrival! });
  const partyName = normalizePartyName(guest.partyName);
  if (guest.arrival) return { partyName, filled: true, filledBy: toFilled(guest) };
  if (key) {
    const others = members
      .filter((m) => m.id !== guest.id && m.arrival && partyKey(m.partyName) === key)
      .sort((a, b) => (b.arrival!.updatedAt ?? "").localeCompare(a.arrival!.updatedAt ?? ""));
    if (others.length) return { partyName, filled: true, filledBy: toFilled(others[0]) };
  }
  return { partyName, filled: false, filledBy: null };
}

/** "2 people" / "1 person". */
export function peopleLabel(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

/** Accommodation card line: "The Sharma family · 2 people", or just one part when the other is missing. */
export function partyLabel(name: string | null, size: number | null): string | null {
  const parts = [normalizePartyName(name), size ? peopleLabel(size) : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** "EK 544 · Tue, Dec 8, 3:05 AM IST" (landing time in the wedding zone). */
export function formatArrival(a: Pick<Arrival, "flightNumber" | "arrivalAt">, timeZone: string): string {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(a.arrivalAt));
  return `${a.flightNumber} · ${when} ${tzAbbreviation(a.arrivalAt, timeZone)}`;
}

/** Guest arrival form state: flight + landing date and time as wall clock in the wedding zone (IST). */
export interface ArrivalFormValues {
  flightNumber: string;
  /** "YYYY-MM-DD" (input type=date) */
  date: string;
  /** "HH:mm" (input type=time) */
  time: string;
}

export function arrivalToFormValues(a: Arrival | null, timeZone: string): ArrivalFormValues {
  if (!a) return { flightNumber: "", date: "", time: "" };
  const local = utcIsoToZonedLocal(a.arrivalAt, timeZone);
  return { flightNumber: a.flightNumber, date: local.slice(0, 10), time: local.slice(11, 16) };
}

export type ArrivalFormErrors = Partial<Record<keyof ArrivalFormValues, string>>;

/** Form → PUT /api/me/arrival body (IST wall clock → UTC), or field errors. */
export function buildArrivalPayload(
  v: ArrivalFormValues,
  timeZone: string,
): { payload: { flightNumber: string; arrivalAt: string } | null; errors: ArrivalFormErrors } {
  const errors: ArrivalFormErrors = {};
  const flightNumber = normalizeFlightNumber(v.flightNumber);
  if (!flightNumber) errors.flightNumber = "Please enter your flight number.";
  else if (!isValidFlightNumber(flightNumber)) errors.flightNumber = "Please enter a flight number like EK 544.";
  const date = v.date.trim();
  const time = v.time.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.date = "Please enter your arrival date.";
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(time)) errors.time = "Please enter your landing time.";
  const arrivalAt = errors.date || errors.time ? null : zonedLocalToUtcIso(`${date}T${time}`, timeZone);
  if (!errors.date && !errors.time && !arrivalAt) errors.date = "Please check the date and time.";
  if (Object.keys(errors).length) return { payload: null, errors };
  return { payload: { flightNumber, arrivalAt: arrivalAt! }, errors };
}
