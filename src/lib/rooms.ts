/**
 * The room plan (pure; no DB access): the room list (rooms 1–40 at the resort, other hotels later) and who sleeps in
 * each room. One fact per guest — the room-list room they're in (`accommodation.room`) — and everything else is worked
 * out from it: who shares a room, adults / kids against the room's maximum occupancy, the guests' needs the room
 * doesn't meet, and "rooms with" that the plan splits. Shared by the admin Rooms tab, the API, the Directory and the
 * guest /accommodation page.
 */
import { partyKey } from "./arrival";
import { extraBedAuto, extraBedNeeded, fullName, guestNeedsText, nameLookup, overCapacity, roomsWithGroups, sharesWith, unmetNeeds, type NeedsGuest } from "./room-needs";
import type { Room, RoomGuest, RoomWithGuests } from "./types";

/** Fill "{number}"-style placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

/** A guest as the room plan needs them. */
export interface PlanGuest extends NeedsGuest {
  accommodation: { room: string | null; hotelName: string | null; stayingOnProperty: boolean };
  /** Said "not staying at a hotel" (/party). */
  noHotel?: boolean;
}

const looseLabel = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toLowerCase();

/** The room-list room with this label (ignoring case and spaces), if any. */
export function findRoom<R extends Pick<Room, "label">>(rooms: readonly R[], label: string | null | undefined): R | null {
  const key = looseLabel(label);
  return key ? (rooms.find((r) => looseLabel(r.label) === key) ?? null) : null;
}

/** Who is in each room, by label. */
export function guestsByRoom<G extends PlanGuest>(guests: readonly G[]): Map<string, G[]> {
  const out = new Map<string, G[]>();
  for (const g of guests) {
    const label = g.accommodation.room;
    if (label) out.set(label, [...(out.get(label) ?? []), g]);
  }
  return out;
}

/** "Rooms with" a guest's room splits, one line per pair: "Sahana Naresh rooms with Madhuri Popuri, who is in room 8". */
export function roomsWithApart(inRoom: readonly PlanGuest[], guests: readonly PlanGuest[]): string[] {
  const byId = new Map(guests.map((g) => [g.id, g]));
  const out: string[] = [];
  for (const g of inRoom) {
    for (const id of sharesWith(g, guests)) {
      const o = byId.get(id);
      if (!o || o.accommodation.room === g.accommodation.room) continue;
      out.push(`${fullName(g)} rooms with ${fullName(o)}, who is ${o.accommodation.room ? `in room ${o.accommodation.room}` : "not roomed yet"}`);
    }
  }
  return out;
}

const toRoomGuest = (g: PlanGuest, all: readonly PlanGuest[], nameOf: ReturnType<typeof nameLookup>): RoomGuest => ({
  id: g.id,
  name: fullName(g),
  partyName: g.partyName,
  kid: !!g.kid,
  needs: guestNeedsText({ ...g, roomsWith: sharesWith(g, all) }, nameOf),
});

/** Each room-list room with its guests (by party, then name), head count, capacity, unmet needs and split "rooms with". */
export function roomPlan(rooms: readonly Room[], guests: readonly PlanGuest[]): RoomWithGuests[] {
  const nameOf = nameLookup(guests);
  const byRoom = guestsByRoom(guests);
  return rooms.map((r) => {
    const inRoom = [...(byRoom.get(r.label) ?? [])].sort(
      (a, b) => (a.partyName ?? "").localeCompare(b.partyName ?? "") || Number(!!a.kid) - Number(!!b.kid) || fullName(a).localeCompare(fullName(b)),
    );
    const kids = inRoom.filter((g) => g.kid).length;
    const adults = inRoom.length - kids;
    const out: RoomWithGuests = {
      ...r,
      guests: inRoom.map((g) => toRoomGuest(g, guests, nameOf)),
      adults,
      kids,
      extraBed: { needed: extraBedNeeded(adults, kids, r), auto: extraBedAuto(adults, kids, r) },
      unmet: unmetNeeds(inRoom, r),
      apart: roomsWithApart(inRoom, guests),
    };
    const over = overCapacity(adults, kids, r);
    if (over) out.overCapacity = over;
    return out;
  });
}

/** A guest with a stay (a hotel, or "staying at the resort") — not everyone stays at a hotel. */
export const hasStayPlace = (g: PlanGuest) => !!(g.accommodation.hotelName?.trim() || g.accommodation.stayingOnProperty);

/** Guests still to be roomed, by party: a stay (their own, or their party's when they gave none) but no room. */
export interface UnroomedParty {
  key: string;
  /** The party name, else the guest's full name. */
  name: string;
  /** Where they stay (the first member's hotel; "At the resort" when only "staying at the resort" is ticked). */
  hotel: string;
  guests: RoomGuest[];
  /** "Rooms with" groups among them of two or more (guest ids): rooms them together in one go. */
  groups: string[][];
}

/** Guests with a stay but no room yet, by party (sorted by hotel, then party name). */
export function unroomedParties(guests: readonly PlanGuest[]): UnroomedParty[] {
  const nameOf = nameLookup(guests);
  const groupsOf = roomsWithGroups(guests);
  const parties = new Map<string, PlanGuest[]>();
  // Parties where someone has a hotel / the resort: members who haven't said where they're staying (e.g. a child
  // added from /party) are roomed with them. A guest who said "not staying at a hotel" is never listed.
  const stayingParties = new Set(guests.filter(hasStayPlace).map((g) => partyKey(g.partyName)).filter((k): k is string => !!k));
  for (const g of guests) {
    if (g.accommodation.room || g.noHotel) continue;
    if (!hasStayPlace(g) && !stayingParties.has(partyKey(g.partyName) ?? "")) continue;
    const key = partyKey(g.partyName) ?? `guest:${g.id}`;
    parties.set(key, [...(parties.get(key) ?? []), g]);
  }
  const out: UnroomedParty[] = [];
  for (const [key, members] of parties) {
    const ids = new Set(members.map((m) => m.id));
    const groups = [...new Map(members.map((m) => [groupsOf.get(m.id)?.join(","), groupsOf.get(m.id)])).values()].filter(
      (gr): gr is string[] => !!gr && gr.filter((id) => ids.has(id)).length > 1,
    );
    out.push({
      key,
      name: members[0].partyName?.trim() || fullName(members[0]),
      hotel: members.find(hasStayPlace)?.accommodation.hotelName?.trim() || "At the resort",
      guests: members.map((m) => toRoomGuest(m, guests, nameOf)),
      groups: groups.map((gr) => gr.filter((id) => ids.has(id))),
    });
  }
  return out.sort((a, b) => a.hotel.localeCompare(b.hotel) || a.name.localeCompare(b.name));
}

/** Counts for the Rooms tab header: rooms per floor, how many have guests, and rooms that need an extra bed. */
export function roomCounts(rooms: readonly RoomWithGuests[]): {
  total: number;
  ground: number;
  first: number;
  otherFloor: number;
  assigned: number;
  extraBedsNeeded: number;
} {
  return {
    extraBedsNeeded: rooms.filter((r) => r.extraBed.needed).length,
    total: rooms.length,
    ground: rooms.filter((r) => r.floor === 0).length,
    first: rooms.filter((r) => r.floor === 1).length,
    otherFloor: rooms.filter((r) => r.floor == null || r.floor > 1).length,
    assigned: rooms.filter((r) => r.guests.length > 0).length,
  };
}

export interface FloorCopy {
  floorGround: string;
  floorFirst: string;
  floorN: string;
}

/** "Ground floor — no stairs" / "First floor — reached by stairs" / "Floor 2 — reached by stairs"; null = unknown. */
export function floorLabel(floor: number | null | undefined, copy: FloorCopy): string | null {
  if (floor == null) return null;
  if (floor === 0) return copy.floorGround;
  if (floor === 1) return copy.floorFirst;
  return fill(copy.floorN, { n: floor });
}

/**
 * Admin Rooms tab search: a room matches when every word of `query` appears in its label, the hotel's room number,
 * hotel name, notes, or the names / parties of the guests in it. A query that is exactly a room's label or hotel number
 * ("7", "room 7") finds just that room. Case-insensitive; an empty query matches everything.
 */
export function searchRooms<T extends RoomWithGuests>(rooms: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rooms];
  // "7" or "room 7": that room (by your numbering or the hotel's), not every room with a 7 in it.
  const id = query.toLowerCase().replace(/^\s*room\s*/, "").replace(/\s+/g, "");
  const exact = rooms.filter((r) => looseLabel(r.label) === id || looseLabel(r.roomNumber) === id);
  if (exact.length) return exact;
  return rooms.filter((r) => {
    const hay = [`room ${r.label}`, r.roomNumber, r.hotelName, r.notes, ...r.guests.flatMap((g) => [g.name, g.partyName])]
      .filter(Boolean)
      .join(" \n ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The hotel name a room-list room is at: its own, else the wedding resort's (`resortHotel`). */
export const roomHotel = (room: Pick<Room, "hotelName">, resortHotel: string) => room.hotelName?.trim() || resortHotel;

/**
 * How the wedding resort is named on guests' records: the hotel of the guests staying at the resort (most of them),
 * else `fallback` (content/site.json venue short name). Keeps resort rooms grouped with the guests' own hotel name.
 */
export function resortHotelName(guests: readonly { accommodation: { hotelName: string | null; stayingOnProperty: boolean } }[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const g of guests) {
    const h = g.accommodation.stayingOnProperty ? g.accommodation.hotelName?.trim() : null;
    if (h) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? fallback;
}

/**
 * The room form's Hotel choices: the wedding resort first (stored as no hotel name), then the other hotels of the
 * Hotels tab. `hotelNames`: the Hotels tab's hotels; `resortNames`: how the resort is named (content/site.json venue).
 */
export interface HotelChoices {
  resort: string;
  others: string[];
}

export function hotelChoices(hotelNames: readonly string[], resortNames: readonly string[]): HotelChoices {
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const resortKeys = new Set(resortNames.map(key));
  const resort = hotelNames.find((h) => resortKeys.has(key(h))) ?? resortNames[resortNames.length - 1] ?? "The wedding resort";
  return { resort, others: hotelNames.filter((h) => !resortKeys.has(key(h))).sort((a, b) => a.localeCompare(b)) };
}
