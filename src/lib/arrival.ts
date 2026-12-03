/**
 * Party + arrival rules shared by the server (/api/me/arrival, home banner) and the admin guest list.
 * Pure — no DB access.
 */
import { tzAbbreviation, utcIsoToZonedLocal, zonedLocalToUtcIso } from "./time";
import type { Arrival, PartyArrival } from "./types";
import { partyCountsLabel, type PartyCountsCopy } from "./party-counts";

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
  /** "We'll get there ourselves" (no flight needed). */
  arrivalSelfArranged: boolean;
  /** When the guest last saved their arrival answer (UTC ISO), if known. */
  arrivalUpdatedAt?: string | null;
}

/** True when this guest has done their part: a flight entered, or making their own way. */
export function hasArrivalAnswer(m: Pick<PartyMember, "arrival" | "arrivalSelfArranged">): boolean {
  return !!m.arrival || !!m.arrivalSelfArranged;
}

const byName = (a: PartyMember, b: PartyMember) =>
  `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`) || a.id.localeCompare(b.id);

/**
 * Arrival status of `guest`'s party among `members` (may include guests of other parties and the guest themself).
 * The party is done once any member has a flight OR is making their own way. Who counts (`filledBy`): the guest's
 * own answer wins; otherwise the most recently updated member with a flight; otherwise a member making their own way.
 * A guest without a party name only counts their own answer. A flight wins over "own way" if both are ever set.
 */
export function partyArrivalFor(guest: PartyMember, members: readonly PartyMember[]): PartyArrival {
  const key = partyKey(guest.partyName);
  const toFilled = (m: PartyMember) => ({
    guestId: m.id,
    firstName: m.firstName,
    lastName: m.lastName,
    arrival: m.arrival,
    selfArranged: !m.arrival && !!m.arrivalSelfArranged,
    updatedAt: m.arrival?.updatedAt ?? m.arrivalUpdatedAt ?? null,
  });
  const partyName = normalizePartyName(guest.partyName);
  if (hasArrivalAnswer(guest)) return { partyName, filled: true, filledBy: toFilled(guest) };
  if (key) {
    const others = members.filter((m) => m.id !== guest.id && partyKey(m.partyName) === key);
    const flights = others
      .filter((m) => m.arrival)
      .sort((a, b) => (b.arrival!.updatedAt ?? "").localeCompare(a.arrival!.updatedAt ?? "") || byName(a, b));
    if (flights.length) return { partyName, filled: true, filledBy: toFilled(flights[0]) };
    const own = others.filter((m) => m.arrivalSelfArranged).sort(byName);
    if (own.length) return { partyName, filled: true, filledBy: toFilled(own[0]) };
  }
  return { partyName, filled: false, filledBy: null };
}

/** Key grouping guests into parties: the party key, or the guest's own id for a party of one. */
const groupKey = (m: Pick<PartyMember, "id" | "partyName">) => {
  const k = partyKey(m.partyName);
  return k ? `party:${k}` : `guest:${m.id}`;
};

/**
 * Parties that still have no arrival answer (no member with a flight or making their own way), with their members
 * — the "N parties haven't added arrival details" count, the admin "Show only missing" filter and the recipients of
 * "Remind missing guests". Sorted by party name (parties of one by the guest's name); members by name.
 */
export function missingArrivalParties<T extends PartyMember>(members: readonly T[]): { partyName: string | null; guests: T[] }[] {
  const groups = new Map<string, { partyName: string | null; guests: T[]; done: boolean }>();
  for (const m of members) {
    const k = groupKey(m);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { partyName: normalizePartyName(m.partyName), guests: [], done: false }));
    g.guests.push(m);
    if (hasArrivalAnswer(m)) g.done = true;
  }
  const label = (g: { partyName: string | null; guests: T[] }) => (g.partyName ?? `${g.guests[0].firstName} ${g.guests[0].lastName}`).toLowerCase();
  return [...groups.values()]
    .filter((g) => !g.done)
    .map((g) => ({ partyName: g.partyName, guests: [...g.guests].sort(byName) }))
    .sort((a, b) => label(a).localeCompare(label(b)));
}

/** "Arrival: …" line for the admin guest list. */
export function arrivalLine(
  guest: PartyMember,
  members: readonly PartyMember[],
  timeZone: string,
): { text: string; status: "flight" | "self" | "missing" } {
  const party = partyArrivalFor(guest, members);
  const by = party.filledBy;
  if (!by) return { text: "Arrival: not entered yet", status: "missing" };
  const other = by.guestId !== guest.id;
  if (by.arrival) {
    const via = other ? ` (entered by ${by.firstName} ${by.lastName})` : "";
    return { text: `Arrival: ${formatArrival(by.arrival, timeZone)}${via}`, status: "flight" };
  }
  return { text: `Arrival: making their own way${other ? ` (set by ${by.firstName} ${by.lastName})` : ""}`, status: "self" };
}

/** "2 people" / "1 person". */
export function peopleLabel(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

/**
 * Accommodation card line: "The Sharma family · 2 people", or just one part when the other is missing; with the adults /
 * kids split when it is known: "The Sharma family · 4 people · 2 adults, 2 kids".
 */
export function partyLabel(
  name: string | null,
  size: number | null,
  counts?: { adults: number | null; kids: number | null },
  copy?: PartyCountsCopy,
): string | null {
  const split = counts ? partyCountsLabel(counts.adults, counts.kids, copy) : null;
  const parts = [normalizePartyName(name), size ? peopleLabel(size) : null, split].filter(Boolean);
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

/**
 * Landing time as typed by an admin / script → UTC ISO, or null if it isn't a date-time.
 * - With a zone ("…Z", "…+05:30"): that exact instant.
 * - Without one ("2026-12-08 03:05", "2026-12-08T03:05[:ss]"): wall clock in `timeZone` (the wedding zone, IST).
 */
export function parseArrivalAt(input: string, timeZone: string): string | null {
  const s = input.trim();
  const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/.exec(s);
  if (local) return zonedLocalToUtcIso(`${local[1]}T${local[2]}`, timeZone);
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null;
  const ms = Date.parse(s.replace(" ", "T"));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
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
