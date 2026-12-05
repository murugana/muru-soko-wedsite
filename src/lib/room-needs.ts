/**
 * Room needs (pure; admin only). Guests have needs — a floor (ground: no stairs, or first: one flight up), separate
 * beds, and someone they room with — and room-list rooms have the matching capabilities (floor, bed type). A party
 * room's needs are its guests' needs (the party's only room, else each guest's own room: ownRoomIndex); the admin
 * room views show them and flag a room-list room that doesn't fit. "Rooms with" makes the two guests' rooms one room
 * (linkPartyRooms), even before a room number or room-list room is picked.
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
}

const loose = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim().replace(/\s+/g, " ");

/** "first floor (one flight up), separate beds; rooms with Madhuri Popuri" — "" when the guest needs nothing. */
export function guestNeedsText(g: GuestRoomNeeds): string {
  const needs = [g.floorNeed === "ground" ? "ground floor (no stairs)" : g.floorNeed === "first" ? "first floor (one flight up)" : null, g.separateBeds ? "separate beds" : null].filter(Boolean);
  return [needs.join(", "), g.roomsWith ? `rooms with ${g.roomsWith}` : null].filter(Boolean).join("; ");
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
  for (const g of guests) {
    if (!guestNeedsText(g)) continue;
    const at = roomOfGuest(rooms, g);
    if (!at) continue;
    const id = `${at.key}#${at.index}`;
    out.set(id, [...(out.get(id) ?? []), g]);
  }
  return out;
}

/** One line per guest: "Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri". */
export function needsLines(guests: readonly NeedsGuest[]): string[] {
  return guests.map((g) => `${fullName(g)}: ${guestNeedsText(g)}`);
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
 * "Rooms with" links between party rooms ("partyKey#index" both ways): guest A rooms with guest B → A's room and B's
 * room are the same room. Only when both rooms are known (roomOfGuest) and differ.
 */
export function roomsWithPairs(rooms: Readonly<Record<string, readonly Pick<PartyRoom, "roomNumber" | "occupants">[]>>, guests: readonly NeedsGuest[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of guests) {
    const b = a.roomsWith ? findGuestByName(guests, a.roomsWith) : null;
    if (!b || b.id === a.id) continue;
    const ra = roomOfGuest(rooms, a);
    const rb = roomOfGuest(rooms, b);
    if (!ra || !rb) continue;
    const ia = `${ra.key}#${ra.index}`;
    const ib = `${rb.key}#${rb.index}`;
    if (ia === ib) continue;
    if (!out.has(ia)) out.set(ia, ib);
    if (!out.has(ib)) out.set(ib, ia);
  }
  return out;
}
