/**
 * Room needs (pure; admin only). Guests have needs — a floor (ground: no stairs, or first: one flight up), separate
 * beds, and the other guests they share a room with — and room-list rooms have the matching capabilities (floor, bed
 * type, maximum occupancy). A party room's needs are its guests' needs (the party's only room, else each guest's own
 * room: ownRoomIndex); the admin room views show them and flag a room-list room that doesn't fit. "Rooms with" makes
 * the guests' rooms one room (linkPartyRooms), any number of them, even before a room is picked.
 */
import { partyKey } from "./arrival";
import { ownRoomIndex } from "./party-rooms";
import type { BedType, FloorNeed, GuestRoomNeeds, PartyRoom } from "./types";

/** A guest as the room-need helpers need them. */
export interface NeedsGuest extends GuestRoomNeeds {
  id: string;
  firstName: string;
  lastName: string;
  partyName: string | null;
  accommodation: { roomNumber: string | null };
  kid?: boolean;
}

const loose = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim().replace(/\s+/g, " ");

/** Guest id → full name, for showing "rooms with" (unknown ids — a removed guest — are left out). */
export type NameOf = (id: string) => string | undefined;
export const nameLookup = (guests: readonly { id: string; firstName: string; lastName: string }[]): NameOf => {
  const m = new Map(guests.map((g) => [g.id, fullName(g)]));
  return (id) => m.get(id);
};

/** The names of the guests this guest shares a room with (in order; unknown ids dropped). */
export function roomsWithNames(g: GuestRoomNeeds, nameOf: NameOf): string[] {
  return (g.roomsWith ?? []).map(nameOf).filter((n): n is string => !!n);
}

/** Everyone a guest shares a room with: their own "rooms with" plus the guests who list them (in that order). */
export function sharesWith(g: { id: string } & GuestRoomNeeds, guests: readonly ({ id: string } & GuestRoomNeeds)[]): string[] {
  const out = [...(g.roomsWith ?? [])];
  for (const o of guests) if (o.id !== g.id && o.roomsWith?.includes(g.id) && !out.includes(o.id)) out.push(o.id);
  return out;
}

/** "first floor (one flight up), separate beds; rooms with Madhuri Popuri, Anu Rao" — "" when the guest needs nothing. */
export function guestNeedsText(g: GuestRoomNeeds, nameOf: NameOf = () => undefined): string {
  const needs = [g.floorNeed === "ground" ? "ground floor (no stairs)" : g.floorNeed === "first" ? "first floor (one flight up)" : null, g.separateBeds ? "separate beds" : null].filter(Boolean);
  const withNames = roomsWithNames(g, nameOf);
  return [needs.join(", "), withNames.length ? `rooms with ${withNames.join(", ")}` : null].filter(Boolean).join("; ");
}

/** The other guest a "rooms with" name means: exactly one guest with that full name (ignoring case / spaces). */
export function findGuestByName<G extends { firstName: string; lastName: string }>(guests: readonly G[], name: string | null | undefined): G | null {
  if (!name?.trim()) return null;
  const want = loose(name);
  const found = guests.filter((g) => loose(fullName(g)) === want);
  return found.length === 1 ? found[0] : null;
}

/** Which of its party's rooms a guest is in: the party's only room, else their own room (ownRoomIndex); -1 = unknown. */
export function roomOfGuest(rooms: Readonly<Record<string, readonly Pick<PartyRoom, "roomNumber" | "occupants">[]>>, g: NeedsGuest): { key: string; index: number } | null {
  const key = partyKey(g.partyName);
  const list = key ? rooms[key] : undefined;
  if (!key || !list?.length) return null;
  const index = list.length === 1 ? 0 : ownRoomIndex(list, g);
  return index >= 0 ? { key, index } : null;
}

/** Per party room ("partyKey#index"), the guests in it who need something. */
export function guestsByRoom(rooms: Readonly<Record<string, readonly Pick<PartyRoom, "roomNumber" | "occupants">[]>>, guests: readonly NeedsGuest[]): Map<string, NeedsGuest[]> {
  const out = new Map<string, NeedsGuest[]>();
  const nameOf = nameLookup(guests);
  for (const g of guests) {
    if (!guestNeedsText(g, nameOf)) continue;
    const at = roomOfGuest(rooms, g);
    if (!at) continue;
    const id = `${at.key}#${at.index}`;
    out.set(id, [...(out.get(id) ?? []), g]);
  }
  return out;
}

/** One line per guest: "Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri". */
export function needsLines(guests: readonly NeedsGuest[], nameOf: NameOf = nameLookup(guests)): string[] {
  return guests.map((g) => `${fullName(g)}: ${guestNeedsText(g, nameOf)}`);
}

/**
 * Needs a room-list room doesn't meet, one line each ("On floor 2 — Sahana Naresh needs the first floor", "King bed —
 * Sahana Naresh needs separate beds"). Unknown floor / bed type → nothing flagged.
 */
export function unmetNeeds(guests: readonly NeedsGuest[], room: { floor?: number | null; bedType?: BedType | null } | null | undefined): string[] {
  if (!room) return [];
  const out: string[] = [];
  const at = room.floor === 0 ? "On the ground floor" : room.floor === 1 ? "On the first floor" : `On floor ${room.floor}`;
  const floors: [FloorNeed, number, string][] = [
    ["ground", 0, "the ground floor"],
    ["first", 1, "the first floor"],
  ];
  for (const [need, floor, label] of floors) {
    const who = guests.filter((g) => g.floorNeed === need).map(fullName);
    if (who.length && room.floor != null && room.floor !== floor) out.push(`${at} — ${who.join(", ")} ${who.length === 1 ? "needs" : "need"} ${label}`);
  }
  const twin = guests.filter((g) => g.separateBeds).map(fullName);
  if (twin.length && room.bedType === "king") out.push(`King bed — ${twin.join(", ")} ${twin.length === 1 ? "needs" : "need"} separate beds`);
  return out;
}

/**
 * "Rooms with" groups of party rooms: each guest's room and the rooms of everyone they share with are one room, so a
 * chain (A with B, C with A) is one group of any size. Returns room ("partyKey#index") → group (the group's first room
 * id, sorted), only for rooms in a group of two or more. Guests whose room isn't known (roomOfGuest) are left out.
 */
export function roomsWithGroups(rooms: Readonly<Record<string, readonly Pick<PartyRoom, "roomNumber" | "occupants">[]>>, guests: readonly NeedsGuest[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)].sort();
    if (ra !== rb) parent.set(rb, ra);
  };
  const byId = new Map(guests.map((g) => [g.id, g]));
  const roomId = (g: NeedsGuest) => {
    const at = roomOfGuest(rooms, g);
    if (!at) return null;
    const id = `${at.key}#${at.index}`;
    if (!parent.has(id)) parent.set(id, id);
    return id;
  };
  for (const a of guests) {
    for (const otherId of a.roomsWith ?? []) {
      const b = byId.get(otherId);
      if (!b || b.id === a.id) continue;
      const ia = roomId(a);
      const ib = roomId(b);
      if (ia && ib) union(ia, ib);
    }
  }
  const out = new Map<string, string>();
  const size = new Map<string, number>();
  for (const id of parent.keys()) size.set(find(id), (size.get(find(id)) ?? 0) + 1);
  for (const id of parent.keys()) if ((size.get(find(id)) ?? 0) > 1) out.set(id, find(id));
  return out;
}

/** Room occupancy: at most `maxAdults` adults and `maxAdults + maxKids` people (a kid can take an adult's place). */
export function overCapacity(adults: number, kids: number, room: { maxAdults?: number | null; maxKids?: number | null } | null | undefined): string | null {
  if (!room || room.maxAdults == null) return null;
  const maxKids = room.maxKids ?? 0;
  if (adults <= room.maxAdults && adults + kids <= room.maxAdults + maxKids) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const has = [n(adults, "adult", "adults"), kids ? n(kids, "kid", "kids") : null].filter(Boolean).join(", ");
  const holds = `${n(room.maxAdults, "adult", "adults")}${maxKids ? ` + ${n(maxKids, "kid", "kids")}` : ""}`;
  return `${has} — room holds ${holds}`;
}
