/**
 * Party rooms (several rooms per party) — pure helpers shared by the server procedure, the guest /accommodation page
 * and the admin "By party" editor. No DB access.
 */
import { partyKey, peopleLabel } from "./arrival";
import { partyCountsLabel, type PartyCountsCopy } from "./party-counts";
import {
  PARTY_ROOM_FIELDS,
  type PartyRoom,
  type PartyRoomChange,
  type PartyRoomField,
  type PartyRoomInput,
  type Room,
  type RoomListEntry,
  type RoomListEntryParty,
  type RoomShare,
  type RoomShares,
  FLOOR_NEEDS,
  type FloorNeed,
} from "./types";

export const MAX_ROOMS_PER_PARTY = 20;

export const EMPTY_ROOM: PartyRoom = {
  roomNumber: null,
  occupants: null,
  people: null,
  extraBed: false,
  hotelName: null,
  checkIn: null,
  checkOut: null,
  notes: null,
  room: null,
  floorNeed: null,
  separateBeds: false,
  roomsWith: null,
};

const text = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/\s+/g, " ");
  return s ? s : null;
};

/** Input (validated) → a complete room: omitted / blank → null, extraBed → boolean. */
export function toRoom(input: PartyRoomInput): PartyRoom {
  return {
    roomNumber: text(input.roomNumber),
    occupants: text(input.occupants),
    people: typeof input.people === "number" ? input.people : null,
    extraBed: !!input.extraBed,
    hotelName: text(input.hotelName),
    checkIn: text(input.checkIn),
    checkOut: text(input.checkOut),
    notes: text(input.notes),
    room: text(input.room),
    floorNeed: (FLOOR_NEEDS as readonly string[]).includes(input.floorNeed ?? "") ? (input.floorNeed as FloorNeed) : null,
    separateBeds: !!input.separateBeds,
    roomsWith: text(input.roomsWith),
  };
}

/** "needs first floor (one flight up) · separate beds · rooms with Madhuri Popuri" — a room's requirements; "" = none. */
export function roomNeedsText(r: Pick<PartyRoom, "floorNeed" | "separateBeds" | "roomsWith">): string {
  const needs = [r.floorNeed === "ground" ? "ground floor (no stairs)" : r.floorNeed === "first" ? "first floor (one flight up)" : null, r.separateBeds ? "separate beds" : null].filter(Boolean);
  return [needs.length ? `needs ${needs.join(" + ")}` : null, r.roomsWith ? `rooms with ${r.roomsWith}` : null].filter(Boolean).join(" · ");
}

/**
 * Requirements a room-list room doesn't meet: floor ("on floor 2, needs first floor") and beds ("king bed, needs
 * separate beds"). Unknown floor / bed type → nothing flagged.
 */
export function unmetNeeds(r: Pick<PartyRoom, "floorNeed" | "separateBeds">, room: Partial<Pick<Room, "floor" | "bedType">> | null | undefined): string[] {
  if (!room) return [];
  const out: string[] = [];
  const want = r.floorNeed === "ground" ? 0 : r.floorNeed === "first" ? 1 : null;
  if (want != null && room.floor != null && room.floor !== want) {
    const at = room.floor === 0 ? "on the ground floor" : room.floor === 1 ? "on the first floor" : `on floor ${room.floor}`;
    out.push(`${at}, needs ${want === 0 ? "the ground floor" : "the first floor"}`);
  }
  if (r.separateBeds && room.bedType === "king") out.push("king bed, needs separate beds");
  return out;
}

/**
 * "Rooms with" links: for each party room naming another party (`roomsWith`), the other party's room it shares —
 * the one naming this party back, else that party's only room. Keys and values are "partyKey#index".
 */
export function roomsWithPairs(rooms: Readonly<Record<string, readonly Pick<PartyRoom, "roomsWith">[]>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, list] of Object.entries(rooms)) {
    list.forEach((r, i) => {
      const other = partyKey(r.roomsWith);
      if (!other || other === key) return;
      const theirs = rooms[other] ?? [];
      let j = theirs.findIndex((t) => partyKey(t.roomsWith) === key);
      if (j < 0 && theirs.length === 1) j = 0;
      if (j < 0) return;
      out.set(`${key}#${i}`, `${other}#${j}`);
      if (!out.has(`${other}#${j}`)) out.set(`${other}#${j}`, `${key}#${i}`);
    });
  }
  return out;
}

/** A room as the procedure's input: only the filled-in fields (what the admin editor sends). */
export function roomToInput(room: PartyRoom): PartyRoomInput {
  const out: PartyRoomInput = {};
  for (const f of PARTY_ROOM_FIELDS) {
    const v = room[f];
    if (v !== null && v !== false) (out as Record<string, unknown>)[f] = v;
  }
  return out;
}

/** Field-by-field changes between two rooms (empty object = the same). */
export function roomChanges(from: PartyRoom, to: PartyRoom): Partial<Record<PartyRoomField, { from: unknown; to: unknown }>> {
  const out: Partial<Record<PartyRoomField, { from: unknown; to: unknown }>> = {};
  for (const f of PARTY_ROOM_FIELDS) if (from[f] !== to[f]) out[f] = { from: from[f], to: to[f] };
  return out;
}

/**
 * Position-by-position diff of a party's room list (room 1 with room 1, …): `add` past the old list's end, `remove`
 * past the new list's end, else `update` / `unchanged`.
 */
export function diffRooms(from: readonly PartyRoom[], to: readonly PartyRoom[]): PartyRoomChange[] {
  const n = Math.max(from.length, to.length);
  const out: PartyRoomChange[] = [];
  for (let i = 0; i < n; i++) {
    const a = from[i] ?? null;
    const b = to[i] ?? null;
    if (!a) out.push({ index: i, action: "add", from: null, to: b });
    else if (!b) out.push({ index: i, action: "remove", from: a, to: null });
    else {
      const changes = roomChanges(a, b);
      out.push(Object.keys(changes).length ? { index: i, action: "update", from: a, to: b, changes } : { index: i, action: "unchanged", from: a, to: b });
    }
  }
  return out;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rooms whose "who's in it" contains `name` as whole words (any case, any spacing between its words). */
function roomsNaming(rooms: readonly Pick<PartyRoom, "occupants">[], name: string): number[] {
  const words = name.trim().split(/\s+/).filter(Boolean).map(escapeRe);
  if (!words.length) return [];
  const re = new RegExp(`(^|[^\\p{L}])${words.join("\\s+")}($|[^\\p{L}])`, "iu");
  return rooms.map((r, i) => (r.occupants && re.test(r.occupants) ? i : -1)).filter((i) => i >= 0);
}

/**
 * Which of the party's rooms is this guest's own, or -1 if that can't be told: the room whose number matches the
 * guest's own room number; otherwise the only room whose "who's in it" names the guest's full name ("Jagadeeswaran
 * Ramaiyer" — rooms list people by full name, so a first name that is someone else's last name doesn't confuse it);
 * otherwise the only room naming their first name ("Ram, Divya + 2 kids").
 */
export function ownRoomIndex(
  rooms: readonly Pick<PartyRoom, "roomNumber" | "occupants">[],
  guest: { firstName: string; lastName?: string; accommodation: { roomNumber: string | null } },
): number {
  const byNumber = rooms.findIndex((r) => sameText(r.roomNumber, guest.accommodation.roomNumber));
  if (byNumber >= 0) return byNumber;
  const full = roomsNaming(rooms, `${guest.firstName} ${guest.lastName ?? ""}`);
  if (full.length === 1 && guest.lastName?.trim()) return full[0];
  const named = roomsNaming(rooms, guest.firstName);
  return named.length === 1 ? named[0] : -1;
}

/** Fill "{number}"-style placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

/**
 * Admin one-liner: "Room 214 · list room 7 · Ram, Priya + 2 kids · 4 people · extra bed" ("Room to be assigned"
 * without a number). `kids`: kids known to be in the room (roomKids) → "2 adults, 2 kids" instead of "4 people".
 */
export function roomSummary(room: PartyRoom, kids = 0): string {
  return [
    room.roomNumber ? `Room ${room.roomNumber}` : "Room to be assigned",
    room.room ? `list room ${room.room}` : null,
    room.occupants,
    roomPeopleLabel(room.people, kids),
    room.extraBed ? "extra bed" : null,
    room.hotelName,
    room.checkIn || room.checkOut ? `${room.checkIn ?? "…"} – ${room.checkOut ?? "…"}` : null,
    roomNeedsText(room) || null,
    room.notes,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Kids in party room `index`: party members ticked as kids (`kid`) whose own room it is (`ownRoomIndex`: same
 *  room number, else the only room whose occupants name them). */
export function roomKids(
  rooms: readonly Pick<PartyRoom, "roomNumber" | "occupants">[],
  index: number,
  members: readonly { firstName: string; lastName?: string; kid?: boolean; accommodation: { roomNumber: string | null } }[],
): number {
  return members.filter((m) => m.kid && ownRoomIndex(rooms, m) === index).length;
}

/** A room's head count: "2 adults, 2 kids" when kids are known to be in it (capped at `people`), else "4 people". */
export function roomPeopleLabel(people: number | null, kids: number, copy?: PartyCountsCopy): string | null {
  if (!people) return null;
  const k = Math.min(kids, people);
  return k > 0 ? partyCountsLabel(people - k, k, copy) : peopleLabel(people);
}

/** People across the rooms (rooms without a number don't count). */
export function totalPeople(rooms: readonly Pick<PartyRoom, "people">[]): number {
  return rooms.reduce((n, r) => n + (r.people ?? 0), 0);
}

// ---------------------------------------------------------------------------------------------
// Shared rooms: one room used by several parties (e.g. a guest whose roommate is from another party)

const looseText = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** " 2 14A " → "214a": room numbers match ignoring case and spaces; blank → null (an unassigned room never links). */
export function roomNumberKey(n: string | null | undefined): string | null {
  const s = (n ?? "").replace(/\s+/g, "").toLowerCase();
  return s ? s : null;
}

/** Which hotel a room is at, for linking: "" = the wedding resort (no hotel, or one of `resortNames`), else the name ignoring case / extra spaces. */
export function hotelKey(name: string | null | undefined, resortNames: readonly string[] = []): string {
  const s = looseText(name);
  if (!s) return "";
  return resortNames.some((r) => looseText(r) === s) ? "" : s;
}

/** A party as the room links need it: its display name and its default hotel (null = the resort / not set). */
export interface PartyInfo {
  name: string;
  hotelName: string | null;
}

const mostCommon = (counts: Map<string, number>): string | null =>
  [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0]?.[0] ?? null;

/**
 * Parties from the guest list, by party key: the name as spelled by most members and the hotel most members are at
 * (ties → alphabetical; members without a hotel don't count).
 */
export function partyInfoFrom(members: readonly { partyName: string | null; hotelName: string | null }[]): Record<string, PartyInfo> {
  const acc = new Map<string, { names: Map<string, number>; hotels: Map<string, number> }>();
  for (const m of members) {
    const name = (m.partyName ?? "").trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLowerCase();
    let p = acc.get(key);
    if (!p) acc.set(key, (p = { names: new Map(), hotels: new Map() }));
    p.names.set(name, (p.names.get(name) ?? 0) + 1);
    const hotel = (m.hotelName ?? "").trim();
    if (hotel) p.hotels.set(hotel, (p.hotels.get(hotel) ?? 0) + 1);
  }
  const out: Record<string, PartyInfo> = {};
  for (const [key, p] of acc) out[key] = { name: mostCommon(p.names)!, hotelName: mostCommon(p.hotels) };
  return out;
}

const byRoomNumber = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Link rooms across parties. Two entries are the same room when they are assigned to the same room-list room
 * (`room`), or else when their room numbers match (ignoring case and spaces) and they are at the same hotel — the
 * room's own hotel, else its party's; no hotel or the resort's name = the resort. An entry assigned to a room-list
 * room takes that room's hotel number and hotel (`inventory`). Rooms with neither never link; parties no guest
 * belongs to any more (renamed) are left out.
 *
 * - `list`: the admin "Room list" — assigned rooms by hotel (resort first) then room number (natural order), each with
 *   every party's entry; then each unassigned entry on its own line.
 * - `shares`: per party key, per room (same order as its rooms), the OTHER parties' entries in that room.
 */
export function linkPartyRooms(
  rooms: Readonly<Record<string, readonly PartyRoom[]>>,
  parties: Readonly<Record<string, PartyInfo>>,
  resortNames: readonly string[] = [],
  inventory: Readonly<Record<string, Pick<Room, "roomNumber" | "hotelName"> & Partial<Pick<Room, "floor" | "bedType">>>> = {},
): { list: RoomListEntry[]; shares: RoomShares } {
  const assigned = new Map<string, RoomListEntry & { hotel: string }>();
  const unassigned: RoomListEntry[] = [];
  const shares: RoomShares = {};
  // Where each entry is on its own: its room-list room / hotel number, or null (not assigned yet).
  const placeOf = (key: string, i: number) => {
    const r = rooms[key]?.[i];
    const info = parties[key];
    if (!r || !info) return null;
    const inv = r.room ? inventory[r.room] : undefined;
    const hotelName = inv ? inv.hotelName : (r.hotelName ?? info.hotelName);
    const hotel = hotelKey(hotelName, resortNames);
    const roomNumber = inv ? inv.roomNumber : r.roomNumber;
    const number = roomNumberKey(roomNumber);
    // Same room-list room → same room; a room-list room's hotel number also links to unlisted entries with that number.
    const id = inv || number ? (number ? `${hotel}\u0000${number}` : `#${r.room}`) : null;
    return { inv, hotelName, hotel, roomNumber, id, label: inv ? r.room : null };
  };
  // "Rooms with": an entry not placed itself goes where its partner is (or both on one "to be assigned" line).
  const pairs = roomsWithPairs(rooms);
  for (const key of Object.keys(rooms).sort()) {
    const info = parties[key];
    if (!info) continue;
    shares[key] = rooms[key].map(() => []);
    rooms[key].forEach((r, roomIndex) => {
      const own = placeOf(key, roomIndex)!;
      const partner = pairs.get(`${key}#${roomIndex}`);
      const [pk, pi] = partner ? [partner.split("#")[0], Number(partner.split("#")[1])] : [null, -1];
      const theirs = pk && parties[pk] ? placeOf(pk, pi) : null;
      const place = own.id ? own : theirs?.id ? theirs : own;
      const id = place.id ?? (theirs ? `~pair\u0000${[`${key}#${roomIndex}`, partner].sort().join("\u0000")}` : null);
      const inv = place.inv;
      const shownHotel = place.hotel ? place.hotelName : null;
      const entry: RoomListEntryParty = {
        partyKey: key,
        partyName: info.name,
        roomIndex,
        occupants: r.occupants,
        people: r.people,
        extraBed: r.extraBed,
        floorNeed: r.floorNeed ?? null,
        separateBeds: !!r.separateBeds,
        roomsWith: r.roomsWith ?? null,
        unmet: unmetNeeds(r, inv),
      };
      if (!id) return void unassigned.push({ roomNumber: null, hotelName: shownHotel, entries: [entry], people: r.people ?? 0 });
      let line = assigned.get(id);
      if (!line) assigned.set(id, (line = { room: place.label, roomNumber: place.roomNumber, hotelName: shownHotel, hotel: place.hotel, entries: [], people: 0 }));
      if (place.label && !line.room) line.room = place.label;
      line.entries.push(entry);
      line.people += r.people ?? 0;
    });
  }
  const list: RoomListEntry[] = [...assigned.values()]
    .sort((a, b) =>
      a.hotel === b.hotel
        ? byRoomNumber.compare(a.roomNumber ?? `~${a.room ?? ""}`, b.roomNumber ?? `~${b.room ?? ""}`)
        : !a.hotel
          ? -1
          : !b.hotel
            ? 1
            : a.hotel < b.hotel
              ? -1
              : 1,
    )
    .map(({ hotel: _hotel, ...line }) => line);
  for (const line of list) {
    for (const e of line.entries) {
      shares[e.partyKey][e.roomIndex] = line.entries
        .filter((o) => o.partyKey !== e.partyKey)
        .map((o) => ({ partyKey: o.partyKey, partyName: o.partyName, roomIndex: o.roomIndex, occupants: o.occupants, people: o.people }));
    }
  }
  unassigned.sort((a, b) => byRoomNumber.compare(a.entries[0].partyName, b.entries[0].partyName) || a.entries[0].roomIndex - b.entries[0].roomIndex);
  return { list: [...list, ...unassigned], shares };
}

/** Who else is in a room: "Karthik (The Karthik family); The Iyers" (party name alone when "who's in it" is empty). */
export function shareText(shares: readonly Pick<RoomShare, "occupants" | "partyName">[]): string {
  return shares.map((s) => (s.occupants ? `${s.occupants} (${s.partyName})` : s.partyName)).join("; ");
}

// ---------------------------------------------------------------------------------------------
// Admin editor form (one row of text inputs per room)

export type RoomFormValues = { [K in PartyRoomField]: K extends "extraBed" | "separateBeds" ? boolean : string };

export const EMPTY_ROOM_FORM: RoomFormValues = {
  roomNumber: "",
  occupants: "",
  people: "",
  extraBed: false,
  hotelName: "",
  checkIn: "",
  checkOut: "",
  notes: "",
  room: "",
  floorNeed: "",
  separateBeds: false,
  roomsWith: "",
};

export function roomToForm(r: PartyRoom): RoomFormValues {
  return {
    roomNumber: r.roomNumber ?? "",
    occupants: r.occupants ?? "",
    people: r.people == null ? "" : String(r.people),
    extraBed: r.extraBed,
    hotelName: r.hotelName ?? "",
    checkIn: r.checkIn ?? "",
    checkOut: r.checkOut ?? "",
    notes: r.notes ?? "",
    room: r.room ?? "",
    floorNeed: r.floorNeed ?? "",
    separateBeds: r.separateBeds,
    roomsWith: r.roomsWith ?? "",
  };
}

/**
 * Editor rows → procedure input (filled-in fields only), or per-room errors keyed like the procedure's
 * ("rooms.<i>.<field>"). The server validates again; this only catches the obvious before a round trip.
 */
export function formToRooms(rows: readonly RoomFormValues[]): { rooms: PartyRoomInput[] | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const rooms = rows.map((v, i) => {
    const out: PartyRoomInput = {};
    for (const f of ["roomNumber", "occupants", "hotelName", "checkIn", "checkOut", "notes", "room", "roomsWith"] as const) {
      const s = v[f].trim();
      if (s) out[f] = s;
    }
    if ((FLOOR_NEEDS as readonly string[]).includes(v.floorNeed)) out.floorNeed = v.floorNeed as FloorNeed;
    if (v.separateBeds) out.separateBeds = true;
    const people = v.people.trim();
    if (people) {
      const n = Number(people);
      if (!Number.isInteger(n) || n < 1 || n > 50) errors[`rooms.${i}.people`] = "People must be a whole number from 1 to 50";
      else out.people = n;
    }
    if (v.extraBed) out.extraBed = true;
    return out;
  });
  if (rows.length > MAX_ROOMS_PER_PARTY) errors.rooms = `At most ${MAX_ROOMS_PER_PARTY} rooms per party`;
  return Object.keys(errors).length ? { rooms: null, errors } : { rooms, errors };
}

/** A party (or a guest without a party) staying somewhere that has no party rooms entered yet (admin Room list). */
export interface PartyWithoutRooms {
  key: string;
  /** The party name, else the guest's full name. */
  name: string;
  /** Where they stay (the first member's hotel; "At the resort" when only "staying at the resort" is ticked). */
  hotel: string;
  /** Party size when set, else the members on the list. */
  people: number;
  /** Members on the list, with their own room number when they have one. */
  members: string[];
}

/**
 * Parties with a stay (any member has a hotel, "staying at the resort" or a room number) but no party rooms yet —
 * so the Room list shows everyone still to be roomed, not just the parties whose rooms were entered. Guests with no
 * stay (not everyone stays at a hotel) are left out. Sorted by hotel, then name.
 */
export function partiesWithoutRooms(
  guests: readonly {
    id: string;
    firstName: string;
    lastName: string;
    partyName: string | null;
    partySize: number | null;
    accommodation: { hotelName: string | null; stayingOnProperty: boolean; roomNumber: string | null };
  }[],
  partyRooms: Readonly<Record<string, readonly unknown[]>>,
): PartyWithoutRooms[] {
  const groups = new Map<string, (typeof guests)[number][]>();
  for (const g of guests) {
    const key = partyKey(g.partyName) ?? `guest:${g.id}`;
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  const out: PartyWithoutRooms[] = [];
  for (const [key, members] of groups) {
    if (partyRooms[key]?.length) continue;
    const staying = members.filter((m) => m.accommodation.hotelName?.trim() || m.accommodation.stayingOnProperty || m.accommodation.roomNumber?.trim());
    if (!staying.length) continue;
    const first = staying[0].accommodation;
    out.push({
      key,
      name: members[0].partyName?.trim() || `${members[0].firstName} ${members[0].lastName}`.trim(),
      hotel: first.hotelName?.trim() || "At the resort",
      people: Math.max(members[0].partySize ?? 0, members.length),
      members: members.map((m) => `${m.firstName} ${m.lastName}`.trim() + (m.accommodation.roomNumber?.trim() ? ` (room ${m.accommodation.roomNumber.trim()})` : "")),
    });
  }
  return out.sort((a, b) => a.hotel.localeCompare(b.hotel) || a.name.localeCompare(b.name));
}
