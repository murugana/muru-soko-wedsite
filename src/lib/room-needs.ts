/**
 * Room needs (pure; admin only). Guests have needs — a floor (ground: no stairs, or first: one flight up), separate
 * beds, an extra bed, and the other guests they share a room with ("rooms with") — and room-list rooms have the
 * matching capabilities (floor, bed type, extra bed, maximum occupancy). The admin room views (src/lib/rooms.ts) show each room's
 * guests' needs and flag a room that doesn't fit them.
 */
import type { BedType, FloorNeed, GuestRoomNeeds } from "./types";

/** A guest as the room-need helpers need them. */
export interface NeedsGuest extends GuestRoomNeeds {
  id: string;
  firstName: string;
  lastName: string;
  partyName: string | null;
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
  const needs = [g.floorNeed === "ground" ? "ground floor (no stairs)" : g.floorNeed === "first" ? "first floor (one flight up)" : null, g.separateBeds ? "separate beds" : null, g.needsExtraBed ? "extra bed" : null].filter(Boolean);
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

/** One line per guest who needs something: "Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri". */
export function needsLines(guests: readonly NeedsGuest[], nameOf: NameOf = nameLookup(guests)): string[] {
  return guests.flatMap((g) => {
    const text = guestNeedsText(g, nameOf);
    return text ? [`${fullName(g)}: ${text}`] : [];
  });
}

/**
 * Needs a room-list room doesn't meet, one line each ("On floor 2 — Sahana Naresh needs the first floor", "King bed —
 * Sahana Naresh needs separate beds", "No extra bed — Ram S needs one"). Unknown floor / bed type → nothing flagged.
 */
export function unmetNeeds(guests: readonly NeedsGuest[], room: { floor?: number | null; bedType?: BedType | null; extraBeds?: number | null } | null | undefined): string[] {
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
  const extra = guests.filter((g) => g.needsExtraBed).map(fullName);
  if (extra.length && room.extraBeds != null && room.extraBeds < 1) out.push(`No extra bed — ${extra.join(", ")} ${extra.length === 1 ? "needs" : "need"} one`);
  return out;
}

/**
 * "Rooms with" groups: a guest and everyone they share with (either side set it) are one group, so a chain (A with B,
 * C with A) is one group of any size. Returns guest id → the group's guest ids (sorted), only for groups of two or more.
 */
export function roomsWithGroups(guests: readonly ({ id: string } & GuestRoomNeeds)[]): Map<string, string[]> {
  const parent = new Map<string, string>(guests.map((g) => [g.id, g.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const a of guests)
    for (const b of a.roomsWith ?? []) {
      if (!parent.has(b) || b === a.id) continue;
      const [ra, rb] = [find(a.id), find(b)].sort();
      if (ra !== rb) parent.set(rb, ra);
    }
  const members = new Map<string, string[]>();
  for (const id of parent.keys()) members.set(find(id), [...(members.get(find(id)) ?? []), id]);
  const out = new Map<string, string[]>();
  for (const ids of members.values()) if (ids.length > 1) for (const id of ids) out.set(id, [...ids].sort());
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
