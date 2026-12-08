/**
 * Admin → Directory: every guest in one place — party, name, room (shared or not), extra bed, first floor, hotel,
 * arrival, departure, events, transport — with pivots by party / room / hotel / arrival / departure / transport and a
 * search over every field. Pure: built from data /admin already loads
 * (cached guest list and room list). No DB access. A guest's room is their room-list room; "shared" = other guests are
 * in it, or (not roomed yet) they room with someone ("rooms with").
 */
import { partyArrivalFor, partyKey } from "./arrival";
import { partyOptions } from "./guest-groups";
import { partyCountsLabel } from "./party-counts";
import { extraBedNeeded, fullName, headCount, sharesWith } from "./room-needs";
import { findRoom } from "./rooms";
import { dayKey, tzAbbreviation } from "./time";
import type { GuestRecord, Room } from "./types";

/** One guest as the directory shows it. */
export interface DirectoryRow {
  guestId: string;
  name: string;
  /** The party's name as most members spell it; null = no party name. */
  partyName: string | null;
  /** Party key (party name ignoring case / spaces); null = no party name. */
  partyKey: string | null;
  /** The party's declared size: "2 adults" / "2 adults, 1 kid" / "3 people"; null = not entered. */
  partyCount: string | null;
  /** The couple's room-list label ("7") when the guest's room is on the room list. */
  roomLabel: string | null;
  /** The hotel's room number, when known. */
  roomNumber: string | null;
  /** "Room 7 · hotel no. 214" / null (not roomed yet). */
  roomText: string | null;
  /** Groups the "By room" view; null = no room. */
  roomGroup: string | null;
  /** Hotel display name (the resort's short name for the resort). */
  hotel: string;
  /** "" = the wedding resort, else the hotel name ignoring case / spaces. */
  hotelGroup: string;
  shared: boolean;
  /** Who else is in the room; not roomed yet: who they room with ("Madhuri Popuri (rooms with — no room yet)"). */
  sharedWith: string | null;
  /** The room's "Extra bed needed" bit (the admin's choice, else a 3rd adult or any kid); null = not roomed yet. */
  extraBed: boolean | null;
  /** 0 ground, 1 first, …; null = not known (only rooms on the room list have a floor). */
  floor: number | null;
  /** The party's arrival (a party is covered once any member answers, as on /travel). */
  arrivalStatus: "flight" | "self" | "missing";
  /** Landing time, UTC ISO (status "flight"). */
  arrivalAt: string | null;
  arrivalFlight: string | null;
  /** "EK 544 · Tue, Dec 8, 3:05 AM IST" / "Making their own way" / "Not entered yet". */
  arrivalText: string;
  /** Under a "By arrival" day + hour heading: "EK 544 · 3:05 AM" (else the same as arrivalText). */
  arrivalShort: string;
  /** Who entered it, when it's another member of the party. */
  arrivalBy: string | null;
  /** "By arrival" bucket: the landing day + hour in the wedding zone ("2026-12-08T03"); null unless a flight. */
  arrivalHour: string | null;
  /** That bucket's title: "Tue, Dec 8 · 3 AM – 4 AM IST". */
  arrivalHourTitle: string | null;
  /** Titles of the events they're coming to (their answer on /party), in schedule order; null = not answered. */
  events: string[] | null;
  /** "Wedding, Reception" / "None" / "Not answered". */
  eventsText: string;
  /** "We need transport getting there": yes / no; null = not answered (blank = coming directly). */
  transport: boolean | null;
  /** "We need transport heading back": yes / no; null = not answered. */
  returnTransport: boolean | null;
  /** "By transport" bucket. */
  transportGroup: TransportGroup;
  /** When they need to leave, UTC ISO; null = not given. */
  leaveAt: string | null;
  /** Return flight (number + departure time, UTC ISO); null = none. */
  departureFlight: string | null;
  departureAt: string | null;
  /** "Leave by Fri, Dec 11, 7:00 AM IST · EK 545 departs 10:15 AM" / "Not entered yet". */
  departureText: string;
  /** Under a "By departure" day + hour heading: times only. */
  departureShort: string;
  /** "By departure" bucket: leave-by (else flight) day + hour in the wedding zone; null = not given. */
  departureHour: string | null;
  departureHourTitle: string | null;
  /** The time the "By departure" view sorts by (leave-by, else the flight's), UTC ISO. */
  departureSort: string | null;
  /** They told us they're not staying at a hotel. */
  noHotel: boolean;
}

/** One transport answer: "Needs transport" / "No" / "Not answered". */
export function transportLabel(v: boolean | null): string {
  return v == null ? "Not answered" : v ? "Needs transport" : "No";
}

export type TransportGroup = "both" | "there" | "back" | "neither" | "unanswered";
export const TRANSPORT_GROUP_TITLES: Record<TransportGroup, string> = {
  both: "Getting there and heading back",
  there: "Getting there only",
  back: "Heading back only",
  neither: "No transport needed",
  unanswered: "Not answered",
};
export function transportGroupOf(there: boolean | null, back: boolean | null): TransportGroup {
  if (there && back) return "both";
  if (there) return "there";
  if (back) return "back";
  return there === false || back === false ? "neither" : "unanswered";
}

/** The directory's "Transport" cell: "There: Needs transport · Back: No". */
export function transportText(r: Pick<DirectoryRow, "transport" | "returnTransport">): string {
  if (r.transport == null && r.returnTransport == null) return "Not answered";
  return `There: ${r.transport == null ? "not answered" : r.transport ? "yes" : "no"} · Back: ${r.returnTransport == null ? "not answered" : r.returnTransport ? "yes" : "no"}`;
}

/** Totals over a set of rows: how many are coming to each event, need transport, and haven't answered. */
export interface DirectoryTotals {
  /** Per event (schedule order): how many rows say they're coming. */
  events: { title: string; coming: number }[];
  eventsNotAnswered: number;
  transport: { yes: number; no: number; notAnswered: number };
  /** Heading back. */
  returnTransport: { yes: number; no: number; notAnswered: number };
  /** How many gave a leave-by time / a return flight. */
  departures: { leaveBy: number; flights: number };
}

export function directoryTotals(rows: readonly DirectoryRow[], eventTitles: readonly string[]): DirectoryTotals {
  return {
    events: eventTitles.map((title) => ({ title, coming: rows.filter((r) => r.events?.includes(title)).length })),
    eventsNotAnswered: rows.filter((r) => r.events == null).length,
    transport: {
      yes: rows.filter((r) => r.transport === true).length,
      no: rows.filter((r) => r.transport === false).length,
      notAnswered: rows.filter((r) => r.transport == null).length,
    },
    returnTransport: {
      yes: rows.filter((r) => r.returnTransport === true).length,
      no: rows.filter((r) => r.returnTransport === false).length,
      notAnswered: rows.filter((r) => r.returnTransport == null).length,
    },
    departures: { leaveBy: rows.filter((r) => r.leaveAt).length, flights: rows.filter((r) => r.departureFlight).length },
  };
}

export type DirectoryView = "party" | "room" | "hotel" | "arrival" | "departure" | "transport";

export interface DirectoryGroup {
  key: string;
  title: string;
  /** "By party": the party's declared size ("2 adults"). */
  subtitle?: string | null;
  rows: DirectoryRow[];
}

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
const looseHotel = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function buildDirectory(input: {
  guests: readonly GuestRecord[];
  rooms: readonly Room[];
  /** Names meaning "the wedding resort" (site.json venue name + short name). */
  resortNames: readonly string[];
  /** How the resort is shown ("Fortune Beach Resort"). */
  resortLabel: string;
  /** The wedding's time zone: arrival times and "By arrival" hours are in it. */
  timeZone: string;
  /** Every event in schedule order (titles for "Coming to"). */
  events?: readonly { id: string; title: string }[];
  /** How a guest who isn't staying at a hotel is shown under Hotel. */
  noHotelLabel?: string;
}): DirectoryRow[] {
  const { guests, rooms, resortNames, resortLabel, timeZone, events = [], noHotelLabel = "Not staying at a hotel" } = input;
  const partyNames = new Map(partyOptions(guests).map((o) => [o.key, o.name]));
  const byId = new Map(guests.map((g) => [g.id, g]));
  // "" = the wedding resort: no hotel, a resort name, or the hotel of guests "staying at the resort".
  const resortHotels = new Set([...resortNames, ...guests.filter((g) => g.accommodation.stayingOnProperty).map((g) => g.accommodation.hotelName)].map(looseHotel).filter(Boolean));
  const hotelGroupOf = (name: string | null | undefined) => (!looseHotel(name) || resortHotels.has(looseHotel(name)) ? "" : looseHotel(name));
  const who = (g: GuestRecord) => {
    const party = g.partyName?.trim();
    return party && party.toLowerCase() !== fullName(g).toLowerCase() ? `${fullName(g)} (${party})` : fullName(g);
  };

  return guests.map((g) => {
    const key = partyKey(g.partyName);
    const room = findRoom(rooms, g.accommodation.room);
    const hotelName = room ? room.hotelName : g.accommodation.hotelName;
    // Not staying at a hotel (and not roomed): their own group after the hotels.
    const noHotel = !room && !!g.noHotel;
    const hotelGroup = noHotel ? "\uffff" : hotelGroupOf(hotelName);
    const coming = g.attendingEventIds == null ? null : events.filter((e) => g.attendingEventIds!.includes(e.id)).map((e) => e.title);
    let sharedWith: string | null = null;
    if (room) {
      const others = guests.filter((o) => o.id !== g.id && o.accommodation.room === room.label);
      sharedWith = others.length ? others.map(who).join(", ") : null;
    } else {
      const mates = sharesWith(g, guests).map((id) => byId.get(id)).filter((o): o is GuestRecord => !!o);
      sharedWith = mates.length ? `${mates.map(who).join(", ")} (rooms with — no room yet)` : null;
    }
    const arrival = arrivalInfo(g, guests, timeZone);
    const departure = departureInfo(g, timeZone);
    return {
      ...arrival,
      ...departure,
      guestId: g.id,
      name: fullName(g),
      partyName: key ? (partyNames.get(key) ?? g.partyName) : null,
      partyKey: key,
      partyCount: partyCountsLabel(g.partyAdults, g.partyKids),
      roomLabel: room?.label ?? null,
      roomNumber: room?.roomNumber ?? null,
      roomText: room ? `Room ${room.label}${room.roomNumber ? ` · hotel no. ${room.roomNumber}` : ""}` : null,
      roomGroup: room ? `${hotelGroup}\u0000#${room.label}` : null,
      hotel: noHotel ? noHotelLabel : hotelGroup ? (hotelName ?? "").trim() : resortLabel,
      hotelGroup,
      noHotel,
      events: coming,
      eventsText: coming == null ? "Not answered" : coming.length ? coming.join(", ") : "None",
      transport: g.needsTransport ?? null,
      returnTransport: g.needsReturnTransport ?? null,
      transportGroup: transportGroupOf(g.needsTransport ?? null, g.needsReturnTransport ?? null),
      shared: !!sharedWith,
      sharedWith,
      extraBed: room ? extraBedStatus(room, guests) : null,
      floor: room?.floor ?? null,
    };
  });
}

function extraBedStatus(room: Room, guests: readonly GuestRecord[]): boolean {
  const { adults, kids } = headCount(guests.filter((o) => o.accommodation.room === room.label));
  return extraBedNeeded(adults, kids, room);
}

/** The directory's "Extra bed" cell: "Yes" / "No" / "Not known" (not roomed yet). */
export function extraBedLabel(v: boolean | null): string {
  return v == null ? "Not known" : v ? "Yes" : "No";
}

const dayOf = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
const timeOf = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
const hourOf = (at: string, timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date(at))) % 24;
/** A day + hour bucket in the wedding zone: key "2026-12-08T03", title "Tue, Dec 8 · 3 AM – 4 AM IST". */
function hourBucket(at: string, timeZone: string): { key: string; title: string } {
  const hour = hourOf(at, timeZone);
  return {
    key: `${dayKey(at, timeZone)}T${String(hour).padStart(2, "0")}`,
    title: `${dayOf(at, timeZone)} · ${hourText(hour)} – ${hourText((hour + 1) % 24)} ${tzAbbreviation(at, timeZone)}`,
  };
}

/** Their own leave-by time and return flight (per person; not shared across the party like arrival). */
export function departureInfo(g: Pick<GuestRecord, "departure">, timeZone: string) {
  const d = g.departure ?? null;
  const leaveAt = d?.leaveAt ?? null;
  const flight = d?.flightNumber && d.departureAt ? { number: d.flightNumber, at: d.departureAt } : null;
  const anchor = leaveAt ?? flight?.at ?? null;
  if (!anchor) {
    return { leaveAt: null, departureFlight: null, departureAt: null, departureText: "Not entered yet", departureShort: "Not entered yet", departureHour: null, departureHourTitle: null, departureSort: null };
  }
  const full = (at: string) => `${dayOf(at, timeZone)}, ${timeOf(at, timeZone)} ${tzAbbreviation(at, timeZone)}`;
  const sameDay = leaveAt && flight ? dayKey(leaveAt, timeZone) === dayKey(flight.at, timeZone) : false;
  const text = [leaveAt ? `Leave by ${full(leaveAt)}` : null, flight ? `${flight.number} departs ${sameDay ? timeOf(flight.at, timeZone) : full(flight.at)}` : null].filter(Boolean).join(" · ");
  const short = [leaveAt ? `Leave by ${timeOf(leaveAt, timeZone)}` : null, flight ? `${flight.number} departs ${dayKey(flight.at, timeZone) === dayKey(anchor, timeZone) ? timeOf(flight.at, timeZone) : full(flight.at)}` : null]
    .filter(Boolean)
    .join(" · ");
  const bucket = hourBucket(anchor, timeZone);
  return {
    leaveAt,
    departureFlight: flight?.number ?? null,
    departureAt: flight?.at ?? null,
    departureText: text,
    departureShort: short,
    departureHour: bucket.key,
    departureHourTitle: bucket.title,
    departureSort: anchor,
  };
}

function arrivalInfo(g: GuestRecord, all: readonly GuestRecord[], timeZone: string) {
  const by = partyArrivalFor(g, all).filledBy;
  const arrivalBy = by && by.guestId !== g.id ? `${by.firstName} ${by.lastName}`.trim() : null;
  if (by?.arrival) {
    const at = by.arrival.arrivalAt;
    const day = dayOf(at, timeZone);
    const time = timeOf(at, timeZone);
    const tz = tzAbbreviation(at, timeZone);
    const bucket = hourBucket(at, timeZone);
    return {
      arrivalStatus: "flight" as const,
      arrivalAt: at,
      arrivalFlight: by.arrival.flightNumber,
      arrivalText: `${by.arrival.flightNumber} · ${day}, ${time} ${tz}`,
      arrivalShort: `${by.arrival.flightNumber} · ${time}`,
      arrivalBy,
      arrivalHour: bucket.key,
      arrivalHourTitle: bucket.title,
    };
  }
  return {
    arrivalStatus: by ? ("self" as const) : ("missing" as const),
    arrivalAt: null,
    arrivalFlight: null,
    arrivalText: by ? "Making their own way" : "Not entered yet",
    arrivalShort: by ? "Making their own way" : "Not entered yet",
    arrivalBy,
    arrivalHour: null,
    arrivalHourTitle: null,
  };
}

/** 0 → "12 AM", 15 → "3 PM". */
function hourText(h: number): string {
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
}

export function floorText(floor: number | null): string {
  if (floor == null) return "Not known";
  if (floor === 0) return "Ground floor";
  if (floor === 1) return "First floor";
  return `Floor ${floor}`;
}

/** Everything a row can be found by (lower-case): party, name, room, hotel, who it's shared with, bed and floor words. */
export function rowSearchText(r: DirectoryRow): string {
  return [
    r.name,
    r.partyName,
    r.roomText,
    r.roomLabel,
    r.roomNumber,
    r.hotel,
    r.sharedWith,
    r.shared ? "shared" : "private",
    // No "no extra bed" text: searching "extra bed" must find only guests whose room needs one.
    r.extraBed ? "extra bed" : "",
    floorText(r.floor),
    r.floor === 1 ? "upstairs stairs" : "",
    r.arrivalText,
    r.arrivalBy,
    r.events ? `coming ${r.eventsText}` : "events not answered",
    r.transport === true ? "needs transport" : r.transport === false ? "no transport" : "transport not answered",
    r.returnTransport === true ? "transport back" : r.returnTransport === false ? "no transport back" : "transport back not answered",
    r.departureSort ? `departure ${r.departureText}` : "no departure yet",
  ]
    .filter(Boolean)
    .join(" \u0001 ")
    .toLowerCase();
}

/** Rows matching every word of the query (any field); blank query = all. `returnTransportOnly`: just those who need
 *  transport heading back. */
export function filterDirectory(rows: readonly DirectoryRow[], query: string, opts: { returnTransportOnly?: boolean } = {}): DirectoryRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const base = opts.returnTransportOnly ? rows.filter((r) => r.returnTransport === true) : rows;
  if (!words.length) return [...base];
  return base.filter((r) => {
    const text = rowSearchText(r);
    return words.every((w) => text.includes(w));
  });
}

const byName = (a: DirectoryRow, b: DirectoryRow) => collator.compare(a.name, b.name);

/**
 * Group rows for a view. Party: by party name (guests without one last, one group "No party name"); room: resort rooms
 * first, then other hotels, rooms in natural order, "No room yet" last; hotel: the resort first, then by name;
 * arrival: by landing day + hour (earliest first), then "Making their own way", then "Arrival not entered yet";
 * departure: by leave-by day + hour (else the return flight's), then "Departure not entered yet"; transport: both ways,
 * getting there only, heading back only, none, not answered.
 */
export function groupDirectory(rows: readonly DirectoryRow[], view: DirectoryView): DirectoryGroup[] {
  const groups = new Map<string, DirectoryGroup & { sort: string }>();
  const add = (key: string, title: string, sort: string, row: DirectoryRow) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, title, sort, rows: [] }));
    if (view === "party" && row.partyKey && !g.subtitle && row.partyCount) g.subtitle = row.partyCount;
    g.rows.push(row);
  };
  const LAST = "￿";
  for (const r of rows) {
    if (view === "party") {
      if (r.partyKey) add(`p:${r.partyKey}`, r.partyName ?? r.partyKey, r.partyName ?? r.partyKey, r);
      else add("p:", "No party name", LAST, r);
    } else if (view === "room") {
      if (r.roomGroup) {
        const hotelSort = r.hotelGroup ? `1${r.hotelGroup}` : "0";
        add(`r:${r.roomGroup}`, `${r.roomText ?? ""}${r.hotelGroup ? ` · ${r.hotel}` : ""}`, `${hotelSort}\u0000${r.roomLabel ?? r.roomNumber ?? ""}`, r);
      } else add("r:", "No room yet", LAST, r);
    } else if (view === "arrival") {
      if (r.arrivalHour) add(`a:${r.arrivalHour}`, r.arrivalHourTitle ?? r.arrivalHour, `a${r.arrivalHour}`, r);
      else if (r.arrivalStatus === "self") add("a:self", "Making their own way", "b", r);
      else add("a:", "Arrival not entered yet", LAST, r);
    } else if (view === "departure") {
      if (r.departureHour) add(`d:${r.departureHour}`, r.departureHourTitle ?? r.departureHour, `a${r.departureHour}`, r);
      else add("d:", "Departure not entered yet", LAST, r);
    } else if (view === "transport") {
      const order: TransportGroup[] = ["both", "there", "back", "neither", "unanswered"];
      add(`t:${r.transportGroup}`, TRANSPORT_GROUP_TITLES[r.transportGroup], String(order.indexOf(r.transportGroup)), r);
    } else {
      add(`h:${r.hotelGroup}`, r.hotel, r.hotelGroup ? `1${r.hotelGroup}` : "0", r);
    }
  }
  return [...groups.values()]
    .sort((a, b) => (a.sort === LAST ? 1 : b.sort === LAST ? -1 : 0) || collator.compare(a.sort, b.sort))
    .map(({ sort: _s, ...g }) => ({
      ...g,
      rows: [...g.rows].sort(
        view === "party"
          ? byName
          : view === "arrival"
            ? (a, b) => (a.arrivalAt ?? "").localeCompare(b.arrivalAt ?? "") || collator.compare(a.partyName ?? LAST, b.partyName ?? LAST) || byName(a, b)
            : view === "departure"
              ? (a, b) => (a.departureSort ?? "").localeCompare(b.departureSort ?? "") || collator.compare(a.partyName ?? LAST, b.partyName ?? LAST) || byName(a, b)
              : (a, b) => collator.compare(a.partyName ?? LAST, b.partyName ?? LAST) || byName(a, b),
      ),
    }));
}
