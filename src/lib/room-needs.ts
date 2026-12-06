/**
 * Room needs (pure; admin only). Guests have needs — a floor (ground: no stairs, or first: one flight up), separate
 * beds, and the other guests they share a room with ("rooms with") — and room-list rooms have the matching
 * capabilities (floor, bed type). The extra bed is the room's: needed for a 3rd adult or any kid (the admin can say
 * otherwise), flagged until the hotel has set it up. The admin room views (src/lib/rooms.ts) show each room's guests'
 * needs and flag a room that doesn't fit them.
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

/** One line per guest who needs something: "Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri". */
export function needsLines(guests: readonly NeedsGuest[], nameOf: NameOf = nameLookup(guests)): string[] {
  return guests.flatMap((g) => {
    const text = guestNeedsText(g, nameOf);
    return text ? [`${fullName(g)}: ${text}`] : [];
  });
}

/** Adults a room's beds sleep when not known (rooms.max_adults defaults to 2). */
export const BED_ADULTS = 2;

/** A room as the extra-bed and capacity rules need it. */
export interface BedRoom {
  /** Adults the beds sleep (default 2). */
  maxAdults?: number | null;
  /** Extra beds the hotel has set up. */
  extraBeds?: number | null;
  /** The admin's choice: null / undefined = automatic. */
  extraBedNeeded?: boolean | null;
}

/** Automatic rule: a room needs an extra bed when it has more adults than its beds sleep, or any kid. */
export function extraBedAuto(adults: number, kids: number, room: BedRoom | null | undefined): boolean {
  return adults > (room?.maxAdults ?? BED_ADULTS) || kids > 0;
}

/** Whether the room needs an extra bed: the admin's choice when set, else the automatic rule. */
export function extraBedNeeded(adults: number, kids: number, room: BedRoom | null | undefined): boolean {
  return room?.extraBedNeeded ?? extraBedAuto(adults, kids, room);
}

/** Adults and kids among a room's guests. */
export function headCount(guests: readonly { kid?: boolean }[]): { adults: number; kids: number } {
  const kids = guests.filter((g) => g.kid).length;
  return { adults: guests.length - kids, kids };
}

/**
 * Needs a room-list room doesn't meet, one line each ("On floor 2 — Sahana Naresh needs the first floor", "King bed —
 * Sahana Naresh needs separate beds", "Extra bed needed — not arranged with the hotel yet"). Unknown floor / bed
 * type → nothing flagged.
 */
export function unmetNeeds(guests: readonly NeedsGuest[], room: ({ floor?: number | null; bedType?: BedType | null } & BedRoom) | null | undefined): string[] {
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
  const { adults, kids } = headCount(guests);
  if (guests.length && extraBedNeeded(adults, kids, room) && (room.extraBeds ?? 0) < 1) out.push("Extra bed needed — not arranged with the hotel yet");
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

/**
 * Room occupancy: the beds sleep `maxAdults` adults (default 2) and the extra bed 1 more adult or 2 kids; a kid can also
 * take a free place in the beds. A fuller room is only flagged (never refused): "3 adults, 1 kid — room sleeps 2 adults
 * + an extra bed (1 adult or 2 kids)".
 */
export function overCapacity(adults: number, kids: number, room: Pick<BedRoom, "maxAdults"> | null | undefined): string | null {
  if (!room) return null;
  const beds = room.maxAdults ?? BED_ADULTS;
  const fits = adults <= beds ? kids <= beds - adults + 2 : adults === beds + 1 && kids === 0;
  if (fits) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const has = [n(adults, "adult", "adults"), kids ? n(kids, "kid", "kids") : null].filter(Boolean).join(", ");
  return `${has} — room sleeps ${n(beds, "adult", "adults")} + an extra bed (1 adult or 2 kids)`;
}
