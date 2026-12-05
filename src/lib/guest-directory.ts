/**
 * Admin → Directory: every guest in one place — party, name, room (shared or not), extra bed, first floor, hotel —
 * with pivots by party / room / hotel and a search over every field. Pure: built from data /admin already loads
 * (cached guest list, party rooms, room links, room list). No DB access.
 */
import { partyArrivalFor, partyKey, peopleLabel } from "./arrival";
import { partyCountsLabel } from "./party-counts";
import { dayKey, tzAbbreviation } from "./time";
import { hotelKey, ownRoomIndex, partyInfoFrom, roomNumberKey, shareText } from "./party-rooms";
import type { GuestRecord, PartyRoom, Room, RoomShares } from "./types";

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
  /** "Room 7 · hotel no. 214" / "Room 214" / null (not assigned or not known). */
  roomText: string | null;
  /** The party has rooms but none could be matched to this guest: "Party rooms: Room 7, Room 8". */
  partyRoomsNote: string | null;
  /** Groups the "By room" view; null = no room. */
  roomGroup: string | null;
  /** Hotel display name (the resort's short name for the resort). */
  hotel: string;
  /** "" = the wedding resort, else the hotel name ignoring case / spaces. */
  hotelGroup: string;
  shared: boolean;
  /** Who else is in the room (other parties, or the guest's own "Sharing with" text). */
  sharedWith: string | null;
  /** null = not known. */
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
}

export type DirectoryView = "party" | "room" | "hotel" | "arrival";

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
const sameHotelNumber = (room: Room, hotelGroup: string, number: string | null, resort: readonly string[]) =>
  !!number && roomNumberKey(room.roomNumber) === roomNumberKey(number) && hotelKey(room.hotelName, resort) === hotelGroup;

export function buildDirectory(input: {
  guests: readonly GuestRecord[];
  partyRooms: Readonly<Record<string, readonly PartyRoom[]>>;
  shares: RoomShares;
  rooms: readonly Room[];
  /** Names meaning "the wedding resort" (site.json venue name + short name); the first one… is not used for display. */
  resortNames: readonly string[];
  /** How the resort is shown ("Fortune Beach Resort"). */
  resortLabel: string;
  /** The wedding's time zone: arrival times and "By arrival" hours are in it. */
  timeZone: string;
}): DirectoryRow[] {
  const { guests, partyRooms, shares, rooms, resortNames: resort, resortLabel, timeZone } = input;
  const parties = partyInfoFrom(
    guests.map((g) => ({
      partyName: g.partyName,
      hotelName: g.accommodation.hotelName,
    })),
  );
  const byLabel = new Map(rooms.map((r) => [r.label, r]));
  // The party's declared size: the first member (own record first) with adults / kids, else with a size.
  const countOf = (g: GuestRecord): string | null => {
    const key = partyKey(g.partyName);
    const members = [g, ...(key ? guests.filter((o) => o.id !== g.id && partyKey(o.partyName) === key) : [])];
    const split = members.find((m) => m.partyAdults != null || m.partyKids != null);
    if (split) return partyCountsLabel(split.partyAdults, split.partyKids);
    const sized = members.find((m) => m.partySize != null);
    return sized ? peopleLabel(sized.partySize!) : null;
  };

  return guests.map((g) => {
    const key = partyKey(g.partyName);
    const party = key ? parties[key] : undefined;
    const list = key ? (partyRooms[key] ?? []) : [];
    let roomLabel: string | null = null;
    let roomNumber: string | null = null;
    let hotelName: string | null = g.accommodation.hotelName;
    let extraBed: boolean | null = g.accommodation.extraBed;
    let floor: number | null = null;
    let sharedWith: string | null = null;
    let partyRoomsNote: string | null = null;

    if (list.length) {
      const idx = list.length === 1 ? 0 : ownRoomIndex(list, g);
      if (idx >= 0) {
        const pr = list[idx];
        const listed = pr.room ? byLabel.get(pr.room) : undefined;
        roomLabel = listed ? listed.label : null;
        roomNumber = listed ? listed.roomNumber : pr.roomNumber;
        hotelName = listed ? listed.hotelName : (pr.hotelName ?? party?.hotelName ?? g.accommodation.hotelName);
        extraBed = pr.extraBed || (listed ? listed.extraBeds > 0 : false);
        floor = listed?.floor ?? null;
        const others = shares[key!]?.[idx] ?? [];
        sharedWith = others.length ? shareText(others) : null;
      } else {
        extraBed = list.some((r) => r.extraBed) ? null : false;
        partyRoomsNote = `Party rooms: ${list.map((r) => roomName(r, byLabel)).join(", ")}`;
      }
    } else {
      roomNumber = g.accommodation.roomNumber;
      sharedWith = g.accommodation.roommates?.trim() || null;
      // A guest's own room number that is a room-list room's hotel number at the same hotel → its floor.
      const hk = hotelKey(hotelName, resort);
      const listed = rooms.find((r) => sameHotelNumber(r, hk, roomNumber, resort));
      if (listed) {
        roomLabel = listed.label;
        floor = listed.floor;
        if (listed.extraBeds > 0) extraBed = true;
      }
    }

    const hotelGroup = hotelKey(hotelName, resort);
    const numberKey = roomNumberKey(roomNumber);
    const arrival = arrivalInfo(g, guests, timeZone);
    return {
      ...arrival,
      guestId: g.id,
      name: `${g.firstName} ${g.lastName}`.trim(),
      partyName: party?.name ?? null,
      partyKey: key,
      partyCount: countOf(g),
      roomLabel,
      roomNumber,
      roomText: roomLabel ? `Room ${roomLabel}${roomNumber ? ` · hotel no. ${roomNumber}` : ""}` : roomNumber ? `Room ${roomNumber}` : null,
      partyRoomsNote,
      roomGroup: roomLabel ? `${hotelGroup}\u0000#${roomLabel}` : numberKey ? `${hotelGroup}\u0000${numberKey}` : null,
      hotel: hotelGroup ? (hotelName ?? "").trim() : resortLabel,
      hotelGroup,
      shared: !!sharedWith,
      sharedWith,
      extraBed,
      floor,
    };
  });
}

function arrivalInfo(g: GuestRecord, all: readonly GuestRecord[], timeZone: string) {
  const by = partyArrivalFor(g, all).filledBy;
  const arrivalBy = by && by.guestId !== g.id ? `${by.firstName} ${by.lastName}`.trim() : null;
  if (by?.arrival) {
    const at = by.arrival.arrivalAt;
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date(at))) % 24;
    const day = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
    const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
    const tz = tzAbbreviation(at, timeZone);
    return {
      arrivalStatus: "flight" as const,
      arrivalAt: at,
      arrivalFlight: by.arrival.flightNumber,
      arrivalText: `${by.arrival.flightNumber} · ${day}, ${time} ${tz}`,
      arrivalShort: `${by.arrival.flightNumber} · ${time}`,
      arrivalBy,
      arrivalHour: `${dayKey(at, timeZone)}T${String(hour).padStart(2, "0")}`,
      arrivalHourTitle: `${day} · ${hourText(hour)} – ${hourText((hour + 1) % 24)} ${tz}`,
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

function roomName(r: PartyRoom, byLabel: Map<string, Room>): string {
  if (r.room && byLabel.has(r.room)) return `Room ${r.room}`;
  return r.roomNumber ? `Room ${r.roomNumber}` : "to be assigned";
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
    r.partyRoomsNote,
    r.hotel,
    r.sharedWith,
    r.shared ? "shared" : "private",
    // No "no extra bed" text: searching "extra bed" must find only guests who have one.
    r.extraBed === true ? "extra bed" : "",
    floorText(r.floor),
    r.floor === 1 ? "upstairs stairs" : "",
    r.arrivalText,
    r.arrivalBy,
  ]
    .filter(Boolean)
    .join(" \u0001 ")
    .toLowerCase();
}

/** Rows matching every word of the query (any field); blank query = all. */
export function filterDirectory(rows: readonly DirectoryRow[], query: string): DirectoryRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter((r) => {
    const text = rowSearchText(r);
    return words.every((w) => text.includes(w));
  });
}

const byName = (a: DirectoryRow, b: DirectoryRow) => collator.compare(a.name, b.name);

/**
 * Group rows for a view. Party: by party name (guests without one last, one group "No party name"); room: resort rooms
 * first, then other hotels, rooms in natural order, "No room yet" last; hotel: the resort first, then by name;
 * arrival: by landing day + hour (earliest first), then "Making their own way", then "Arrival not entered yet".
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
            : (a, b) => collator.compare(a.partyName ?? LAST, b.partyName ?? LAST) || byName(a, b),
      ),
    }));
}
