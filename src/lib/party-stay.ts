/**
 * A guest's own stay and their party's stay (pure; used by /accommodation and the home timeline).
 *
 * Everything comes from one fact per guest: the room-list room they sleep in (`accommodation.room`).
 * - **Own stay** ("prime"): the room's hotel (the wedding resort when the room has none), the hotel's room number and
 *   floor; with no room yet, the guest's own hotel. Dates are the guest's own.
 * - **Sharing with**: the other guests in the guest's room.
 * - **Party stay**: the party grouped by hotel (the guest's own hotel first): each room a party member is in (who of
 *   the party is in it, and anyone else sharing it), then every member without a room yet (name, hotel, dates).
 */
import { partyKey } from "./arrival";
import { extraBedNeeded, fullName, headCount } from "./room-needs";
import { findRoom, roomHotel } from "./rooms";
import { zonedLocalToUtcIso } from "./time";
import type { Room } from "./types";

export interface StayGuest {
  id: string;
  firstName: string;
  lastName: string;
  partyName?: string | null;
  kid?: boolean;
  accommodation: {
    hotelName: string | null;
    stayingOnProperty: boolean;
    room: string | null;
    checkIn: string | null;
    checkOut: string | null;
  };
}

export interface OwnStay {
  hotel: string | null;
  /** The hotel's room number (once the hotel assigns it). */
  roomNumber: string | null;
  /** The room-list room the guest is in; null = not roomed yet. */
  room: Room | null;
  /** The room's "Extra bed needed" bit (the admin's choice, else a 3rd adult or any kid); false when not roomed. */
  extraBed: boolean;
  checkIn: string | null;
  checkOut: string | null;
}

/** Someone else in a room: their name, and their party when it isn't just their own name. */
export interface RoomMate {
  name: string;
  partyName: string | null;
}

export type PartyStayEntry =
  | {
      kind: "room";
      room: Room;
      own: boolean;
      /** The party's members in the room ("Ram Jagadeeswaran, Divya Padmanabhan, Indira Ram"). */
      occupants: string;
      /** Guests of other parties in the room. */
      others: RoomMate[];
      /** Everyone in the room. */
      adults: number;
      kids: number;
      /** The room's "Extra bed needed" bit. */
      extraBed: boolean;
    }
  | { kind: "member"; guestId: string; name: string; checkIn: string | null; checkOut: string | null };

export interface PartyStayGroup {
  hotel: string;
  entries: PartyStayEntry[];
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** The guest's hotel from their own record ("Fortune Beach Resort" when staying on the property with no hotel set). */
export function guestHotel(g: StayGuest, resortName: string): string | null {
  return g.accommodation.hotelName?.trim() || (g.accommodation.stayingOnProperty ? resortName : null);
}

/**
 * `resortHotel`: how the wedding resort is named (resortHotelName in src/lib/rooms.ts). `everyone`: all guests, to
 * count who is in the room for its extra bed (defaults to just the guest).
 */
export function ownStay(me: StayGuest, rooms: readonly Room[], resortHotel: string, everyone: readonly StayGuest[] = [me]): OwnStay {
  const a = me.accommodation;
  const room = findRoom(rooms, a.room);
  return {
    hotel: room ? roomHotel(room, resortHotel) : guestHotel(me, resortHotel),
    roomNumber: room?.roomNumber ?? null,
    room,
    extraBed: room ? roomExtraBed(room, everyone.some((g) => g.id === me.id) ? everyone : [me, ...everyone]) : false,
    checkIn: a.checkIn,
    checkOut: a.checkOut,
  };
}

/** The room's "Extra bed needed" bit, from who is in it (`guests`: everyone, or at least the room's guests). */
function roomExtraBed(room: Room, guests: readonly StayGuest[]): boolean {
  const { adults, kids } = headCount(guests.filter((g) => same(g.accommodation.room, room.label)));
  return extraBedNeeded(adults, kids, room);
}

/** Whether the guest has a stay of their own: a hotel (or the resort) or a room. */
export function hasStay(own: OwnStay): boolean {
  return Boolean(own.hotel || own.roomNumber || own.room);
}

const mate = (g: StayGuest): RoomMate => ({ name: fullName(g), partyName: g.partyName && !same(g.partyName, fullName(g)) ? g.partyName.trim() : null });

/** The other guests in the guest's room (any party), in name order. */
export function roomMates(me: StayGuest, everyone: readonly StayGuest[]): RoomMate[] {
  if (!me.accommodation.room) return [];
  return everyone
    .filter((g) => g.id !== me.id && same(g.accommodation.room, me.accommodation.room))
    .map(mate)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** "Madhuri Popuri; Karthik Iyer (The Iyers)". */
export function mateText(mates: readonly RoomMate[]): string {
  return mates.map((m) => (m.partyName ? `${m.name} (${m.partyName})` : m.name)).join("; ");
}

/**
 * The party grouped by hotel: `members` = the guest's party (the guest included, or just the guest without a party);
 * `everyone` = all guests (to see who else shares a party member's room). Only names and rooms are used.
 */
export function partyStay(me: StayGuest, members: readonly StayGuest[], everyone: readonly StayGuest[], rooms: readonly Room[], resortHotel: string): PartyStayGroup[] {
  const mine = ownStay(me, rooms, resortHotel, everyone);
  const partyHotel = mine.hotel ?? "";
  const key = partyKey(me.partyName);
  const inParty = (g: StayGuest) => g.id === me.id || (!!key && partyKey(g.partyName) === key);
  const groups: PartyStayGroup[] = [];
  const groupFor = (hotel: string) => {
    let g = groups.find((x) => same(x.hotel, hotel));
    if (!g) groups.push((g = { hotel, entries: [] }));
    return g;
  };
  groupFor(partyHotel); // the guest's own hotel first
  const party = [me, ...members.filter((m) => m.id !== me.id)];
  const ids = new Set(party.map((g) => g.id));
  const pool = [...party, ...everyone.filter((g) => !ids.has(g.id))];
  const seen = new Set<string>();
  for (const m of party) {
    const room = findRoom(rooms, m.accommodation.room);
    if (!room || seen.has(room.label)) continue;
    seen.add(room.label);
    const inRoom = pool.filter((g) => same(g.accommodation.room, room.label));
    const kids = inRoom.filter((g) => g.kid).length;
    groupFor(roomHotel(room, resortHotel)).entries.push({
      kind: "room",
      room,
      own: same(me.accommodation.room, room.label),
      occupants: party.filter((g) => same(g.accommodation.room, room.label)).map(fullName).join(", "),
      others: inRoom.filter((g) => !inParty(g)).map(mate),
      adults: inRoom.length - kids,
      kids,
      extraBed: extraBedNeeded(inRoom.length - kids, kids, room),
    });
  }
  for (const m of party) {
    if (m.id === me.id || findRoom(rooms, m.accommodation.room)) continue;
    groupFor(guestHotel(m, resortHotel) ?? partyHotel).entries.push({
      kind: "member",
      guestId: m.id,
      name: fullName(m),
      checkIn: m.accommodation.checkIn,
      checkOut: m.accommodation.checkOut,
    });
  }
  return groups.filter((g) => g.entries.length > 0);
}

/** "2:00 PM" / "14:00" → "14:00"; null when unreadable. */
export function to24h(time: string | null | undefined): string | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(time ?? "");
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** A check-in / check-out entry on the guest's own timeline (home page schedule). Not an event: no reminders, no .ics. */
export interface StayTimelineItem {
  id: string;
  kind: "check-in" | "check-out";
  /** When, as an instant (the date at the hotel's check-in / check-out time in `timeZone`). */
  startsAt: string;
  hotel: string | null;
  roomNumber: string | null;
}

/**
 * The guest's check-in and check-out as timeline entries: their own dates (`ownStay`) at the site's check-in /
 * check-out times (content/site.json `checkInTime` / `checkOutTime`; noon when unset). Nothing without a date, and
 * nothing for a guest with no stay (no hotel and no room: not everyone stays at a hotel), whatever dates are set.
 */
export function stayTimeline(own: OwnStay, opts: { timeZone: string; checkInTime?: string | null; checkOutTime?: string | null }): StayTimelineItem[] {
  if (!hasStay(own)) return [];
  const at = (date: string | null, time: string | null | undefined) =>
    date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? zonedLocalToUtcIso(`${date}T${to24h(time) ?? "12:00"}`, opts.timeZone) : null;
  const items: StayTimelineItem[] = [];
  const checkIn = at(own.checkIn, opts.checkInTime);
  if (checkIn) items.push({ id: "stay-check-in", kind: "check-in", startsAt: checkIn, hotel: own.hotel, roomNumber: own.roomNumber });
  const checkOut = at(own.checkOut, opts.checkOutTime);
  if (checkOut) items.push({ id: "stay-check-out", kind: "check-out", startsAt: checkOut, hotel: own.hotel, roomNumber: own.roomNumber });
  return items;
}
