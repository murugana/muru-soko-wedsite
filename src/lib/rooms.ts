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
    return { ...r, entries, people: entries.reduce((n, e) => n + (e.people ?? 0), 0) };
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
