/**
 * The room list (rooms 1–40 …) — pure helpers shared by the admin Rooms tab, the API and the guest /accommodation
 * page. No DB access.
 */
import { fill } from "./party-rooms";
import type { PartyRoom, Room, RoomListEntry, RoomWithParties } from "./types";

/** Each room with the party rooms assigned to it (from the linked Room list). */
export function roomsWithParties(rooms: readonly Room[], list: readonly RoomListEntry[]): RoomWithParties[] {
  const byRoom = new Map<string, RoomListEntry>();
  for (const l of list) if (l.room) byRoom.set(l.room, l);
  return rooms.map((r) => {
    const line = byRoom.get(r.label);
    const entries = line ? line.entries : [];
    const out: RoomWithParties = { ...r, entries, people: entries.reduce((n, e) => n + (e.people ?? 0), 0) };
    if (line?.overCapacity) out.overCapacity = line.overCapacity;
    return out;
  });
}

/** Counts for the Rooms tab header: rooms per floor and how many are assigned. */
export function roomCounts(rooms: readonly RoomWithParties[]): { total: number; ground: number; first: number; otherFloor: number; assigned: number } {
  return {
    total: rooms.length,
    ground: rooms.filter((r) => r.floor === 0).length,
    first: rooms.filter((r) => r.floor === 1).length,
    otherFloor: rooms.filter((r) => r.floor == null || r.floor > 1).length,
    assigned: rooms.filter((r) => r.entries.length > 0).length,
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

/** A party room as the guest sees it: when assigned to a room-list room, that room's hotel number and hotel. */
export function effectiveRoom(r: PartyRoom, inventory: Readonly<Record<string, Room>>): PartyRoom & { listed: Room | null } {
  const listed = r.room ? (inventory[r.room] ?? null) : null;
  if (!listed) return { ...r, listed: null };
  return { ...r, roomNumber: listed.roomNumber, hotelName: listed.hotelName ?? r.hotelName, listed };
}

/**
 * Admin Rooms tab search: a room matches when every word of `query` appears in its label, the hotel's room number,
 * hotel name, notes, or the party name / occupants of a party room in it, or the names of that party's guests
 * (`members`, by party key). A query that is exactly a room's label or hotel number ("7", "room 7") finds just that
 * room. Case-insensitive; an empty query matches everything.
 */
export function searchRooms<T extends RoomWithParties>(rooms: readonly T[], query: string, members: Readonly<Record<string, readonly string[]>> = {}): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rooms];
  // "7" or "room 7": that room (by your numbering or the hotel's), not every room with a 7 in it.
  const id = query.toLowerCase().replace(/^\s*room\s*/, "").replace(/\s+/g, "");
  const exact = rooms.filter((r) => r.label.toLowerCase().replace(/\s+/g, "") === id || (r.roomNumber ?? "").toLowerCase().replace(/\s+/g, "") === id);
  if (exact.length) return exact;
  return rooms.filter((r) => {
    const hay = [
      `room ${r.label}`,
      r.roomNumber,
      r.hotelName,
      r.notes,
      ...r.entries.flatMap((e) => [e.partyName, e.occupants, ...(members[e.partyKey] ?? [])]),
    ]
      .filter(Boolean)
      .join(" \n ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
