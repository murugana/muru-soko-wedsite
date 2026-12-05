/**
 * A guest's own stay and their party's stay (pure; used by /accommodation and the home timeline).
 *
 * - **Own stay** ("prime"): the guest's hotel, room and dates. When the party has rooms (party rooms) and one of them
 *   is the guest's (`ownRoomIndex`: same room number, else the only room naming their full name, then first name), that room's
 *   number, hotel and dates win over the guest's own fields; empty room fields fall back to the guest's.
 * - **Party stay**: everyone else in the party, grouped by hotel (the guest's own hotel first). Each party room is an
 *   entry (its occupants text says who is in it); party members who aren't in any party room are entries of their
 *   own (name, hotel, room number and dates from their guest record) — so a party split across hotels shows who is
 *   where even before the couple enters party rooms.
 */
import { ownRoomIndex } from "./party-rooms";
import { zonedLocalToUtcIso } from "./time";
import type { PartyRoom } from "./types";

export interface StayGuest {
  id: string;
  firstName: string;
  lastName: string;
  accommodation: {
    hotelName: string | null;
    stayingOnProperty: boolean;
    roomNumber: string | null;
    checkIn: string | null;
    checkOut: string | null;
  };
}

export interface OwnStay {
  hotel: string | null;
  roomNumber: string | null;
  checkIn: string | null;
  checkOut: string | null;
  /** Index of the guest's own party room, or -1. */
  roomIndex: number;
}

export type PartyStayEntry<R> =
  | { kind: "room"; index: number; room: R; own: boolean }
  | { kind: "member"; guestId: string; name: string; roomNumber: string | null; checkIn: string | null; checkOut: string | null };

export interface PartyStayGroup<R> {
  hotel: string;
  entries: PartyStayEntry<R>[];
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** The guest's hotel from their own record ("Fortune Beach Resort" when staying on the property with no hotel set). */
export function guestHotel(g: StayGuest, resortName: string): string | null {
  return g.accommodation.hotelName?.trim() || (g.accommodation.stayingOnProperty ? resortName : null);
}

export function ownStay<R extends Pick<PartyRoom, "roomNumber" | "occupants" | "hotelName" | "checkIn" | "checkOut">>(
  me: StayGuest,
  rooms: readonly R[],
  resortName: string,
): OwnStay {
  const a = me.accommodation;
  const i = rooms.length ? ownRoomIndex(rooms, me) : -1;
  const r = i >= 0 ? rooms[i] : null;
  return {
    hotel: r?.hotelName?.trim() || guestHotel(me, resortName),
    roomNumber: r?.roomNumber || a.roomNumber,
    checkIn: r?.checkIn || a.checkIn,
    checkOut: r?.checkOut || a.checkOut,
    roomIndex: i,
  };
}

/** Whether the guest has a stay of their own: a hotel (or the resort), a room number, or a room in the party's rooms. */
export function hasStay(own: OwnStay): boolean {
  return Boolean(own.hotel || own.roomNumber || own.roomIndex >= 0);
}

export function partyStay<R extends Pick<PartyRoom, "roomNumber" | "occupants" | "hotelName">>(
  me: StayGuest,
  rooms: readonly R[],
  members: readonly StayGuest[],
  resortName: string,
): PartyStayGroup<R>[] {
  const mine = ownStay(me, rooms as readonly (R & Pick<PartyRoom, "checkIn" | "checkOut">)[], resortName);
  const partyHotel = mine.hotel ?? "";
  const groups: PartyStayGroup<R>[] = [];
  const groupFor = (hotel: string) => {
    let g = groups.find((x) => same(x.hotel, hotel));
    if (!g) groups.push((g = { hotel, entries: [] }));
    return g;
  };
  groupFor(partyHotel); // the guest's own hotel first
  rooms.forEach((room, index) => groupFor(room.hotelName?.trim() || partyHotel).entries.push({ kind: "room", index, room, own: index === mine.roomIndex }));
  for (const m of members) {
    if (m.id === me.id) continue;
    if (rooms.length && ownRoomIndex(rooms, m) >= 0) continue; // already shown in their room
    groupFor(guestHotel(m, resortName) ?? partyHotel).entries.push({
      kind: "member",
      guestId: m.id,
      name: `${m.firstName} ${m.lastName}`.trim(),
      roomNumber: m.accommodation.roomNumber,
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
