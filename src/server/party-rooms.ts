/**
 * Party rooms: a party (guests sharing a party name, ignoring case and extra spaces) can have several rooms
 * (table `party_rooms`, keyed by `partyKey()`). Reads go through the version-checked cache (policies `partyRooms` /
 * `allPartyRooms`, invalidated by the party_rooms data_versions trigger). Writes go through ONE procedure,
 * `setPartyRooms()` (POST /api/admin/parties/rooms): each party's whole list is replaced; dry run = preview with a
 * per-room diff; all-or-nothing in one transaction.
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { normalizePartyName, partyKey } from "@/lib/arrival";
import { getSite } from "@/lib/content";
import { diffRooms, linkPartyRooms, MAX_ROOMS_PER_PARTY, partyInfoFrom, roomNumberKey, shareText, toRoom } from "@/lib/party-rooms";
import type { PartyRoom, PartyRoomsResponse, PartyRoomsResult, RoomListEntry, RoomShare, RoomShares } from "@/lib/types";
import type { NeedsGuest } from "@/lib/room-needs";
import { cached } from "./cache";
import { inventoryByLabel, listRoomsDb, roomLabelKey, toRoomRecord } from "./rooms";
import { getDb } from "./db";
import { guests, partyRooms, rooms as roomsTable, type PartyRoomRow } from "./db/schema";

export const MAX_PARTIES_PER_REQUEST = 200;

// ---------------------------------------------------------------------------------------------
// Validation (named fields; unknown fields are an error)

const roomText = (max: number, label: string) =>
  z
    .string({ message: `${label} must be text or null` })
    .trim()
    .max(max, `${label} is too long (at most ${max} characters)`)
    .nullish();
const roomDate = (label: string) =>
  z
    .string({ message: `${label} must be a date like 2026-12-08` })
    .trim()
    .nullish()
    .refine((v) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), `${label} must be a date like 2026-12-08`);

export const partyRoomSchema = z
  .object({
    roomNumber: roomText(20, "Room number"),
    occupants: roomText(200, "Who's in it"),
    people: z.number({ message: "People must be a number" }).int("People must be a whole number").min(1, "People must be at least 1").max(50, "People can be at most 50").nullish(),
    extraBed: z.boolean({ message: "extraBed must be true or false" }).nullish(),
    hotelName: roomText(200, "Hotel"),
    checkIn: roomDate("Check-in"),
    checkOut: roomDate("Check-out"),
    notes: roomText(500, "Notes"),
    room: roomText(20, "Room"),
  })
  .strict()
  .refine((r) => !r.checkIn || !r.checkOut || r.checkOut >= r.checkIn, { message: "Check-out must be on or after check-in", path: ["checkOut"] });

export const partyRoomsItemSchema = z
  .object({
    partyName: z.string({ message: "partyName is required" }).trim().min(1, "partyName is required").max(200, "partyName is too long"),
    rooms: z
      .array(partyRoomSchema, { message: "rooms must be a list of rooms ([] removes every room)" })
      .max(MAX_ROOMS_PER_PARTY, `At most ${MAX_ROOMS_PER_PARTY} rooms per party`),
  })
  .strict();

export const partyRoomsBodySchema = z
  .object({
    parties: z
      .array(z.unknown(), { message: "parties must be a list of { partyName, rooms }" })
      .min(1, "Send at least one party")
      .max(MAX_PARTIES_PER_REQUEST, `At most ${MAX_PARTIES_PER_REQUEST} parties per request`),
    dryRun: z.boolean({ message: "dryRun must be true or false" }).optional(),
  })
  .strict();

/** zod issues → { "rooms.1.people": message }; unknown fields name the field itself. */
function issuesOf(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const k of issue.keys) out[[...issue.path, k].join(".")] ??= `Unknown field "${k}"`;
      continue;
    }
    out[issue.path.length ? issue.path.join(".") : "_"] ??= issue.message;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reads

export function toPartyRoom(r: PartyRoomRow): PartyRoom {
  return {
    roomNumber: r.roomNumber,
    occupants: r.occupants,
    people: r.people,
    extraBed: r.extraBed,
    hotelName: r.hotelName,
    checkIn: r.checkIn,
    checkOut: r.checkOut,
    notes: r.notes,
    room: r.roomLabel,
  };
}

/** Every party's rooms, by party key (rooms in order). */
export async function listPartyRoomsDb(): Promise<Record<string, PartyRoom[]>> {
  const db = await getDb();
  const rows = await db.select().from(partyRooms).orderBy(asc(partyRooms.partyKey), asc(partyRooms.sort), asc(partyRooms.createdAt));
  const out: Record<string, PartyRoom[]> = {};
  for (const r of rows) (out[r.partyKey] ??= []).push(toPartyRoom(r));
  return out;
}

export async function getPartyRoomsDb(key: string): Promise<PartyRoom[]> {
  const db = await getDb();
  const rows = await db.select().from(partyRooms).where(eq(partyRooms.partyKey, key)).orderBy(asc(partyRooms.sort), asc(partyRooms.createdAt));
  return rows.map(toPartyRoom);
}

/** Rooms of the party with this name ([] = none, or no party name). Cached per party. */
export async function getPartyRooms(partyName: string | null | undefined): Promise<PartyRoom[]> {
  const key = partyKey(partyName);
  if (!key) return [];
  return cached("partyRooms", key, () => getPartyRoomsDb(key));
}

/** Every party's rooms by party key (admin). Cached. */
export async function listPartyRooms(): Promise<Record<string, PartyRoom[]>> {
  return cached("allPartyRooms", "all", () => listPartyRoomsDb());
}

/** Names that mean "the wedding resort" when typed as a room's / party's hotel (content/site.json venue). */
export async function resortNames(): Promise<string[]> {
  const site = await getSite();
  return [site.venue.name, site.venue.shortName];
}

export type RoomLinks = { list: RoomListEntry[]; shares: RoomShares };

/**
 * Rooms linked across parties (`linkPartyRooms`): the admin Room list and, per party, who from other parties shares
 * each room. Two queries (every room + party names / hotels from guests), no per-party queries.
 */
/** Guest columns the room links need: party, hotel, own room number and room needs. */
const NEEDS_COLUMNS = {
  id: guests.id,
  firstName: guests.firstName,
  lastName: guests.lastName,
  partyName: guests.partyName,
  hotelName: guests.hotelName,
  roomNumber: guests.roomNumber,
  floorNeed: guests.floorNeed,
  separateBeds: guests.separateBeds,
  roomsWith: guests.roomsWith,
  kid: guests.kid,
};
type NeedsRow = { id: string; firstName: string; lastName: string; partyName: string | null; roomNumber: string | null; floorNeed: string | null; separateBeds: boolean; roomsWith: string[]; kid: boolean };
const toNeedsGuest = (m: NeedsRow): NeedsGuest => ({
  id: m.id,
  firstName: m.firstName,
  lastName: m.lastName,
  partyName: m.partyName,
  accommodation: { roomNumber: m.roomNumber },
  floorNeed: m.floorNeed === "ground" || m.floorNeed === "first" ? m.floorNeed : null,
  separateBeds: m.separateBeds,
  roomsWith: m.roomsWith,
  kid: m.kid,
});

export async function loadRoomLinksDb(): Promise<RoomLinks> {
  const db = await getDb();
  const [rooms, members, resort] = await Promise.all([listPartyRoomsDb(), db.select(NEEDS_COLUMNS).from(guests), resortNames()]);
  return linkPartyRooms(
    rooms,
    partyInfoFrom(members.filter((m) => m.partyName)),
    resort,
    inventoryByLabel(await listRoomsDb()),
    members.map(toNeedsGuest),
  );
}

/** Cached room links (policy `roomLinks`: party_rooms + guests stamps, since party names and hotels come from guests). */
export async function listRoomLinks(): Promise<RoomLinks> {
  return cached("roomLinks", "all", () => loadRoomLinksDb());
}

/**
 * For a guest's /accommodation: per room of their party (same order as `getPartyRooms`), the other parties' entries in
 * that room. The page shows only their "who's in it" and party name.
 */
export async function getRoomShares(partyName: string | null | undefined): Promise<RoomShare[][]> {
  const key = partyKey(partyName);
  if (!key) return [];
  return (await listRoomLinks()).shares[key] ?? [];
}

// ---------------------------------------------------------------------------------------------
// The procedure

/**
 * Replace the rooms of each given party. Each party must already exist (some guest has that party name, ignoring
 * case / extra spaces) and may appear once per request. `dryRun` plans only; otherwise all-or-nothing: any party in
 * error → nothing is written (`saved: false`, response.error set; the route answers 400).
 */
export async function setPartyRooms(input: readonly unknown[], opts: { dryRun?: boolean } = {}): Promise<{ response: PartyRoomsResponse; saved: boolean }> {
  const dryRun = !!opts.dryRun;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const members = await tx.select(NEEDS_COLUMNS).from(guests).orderBy(asc(guests.lastName), asc(guests.firstName));
    const parties = new Map<string, { spellings: Map<string, number>; members: { id: string; firstName: string; lastName: string }[] }>();
    for (const m of members) {
      const name = normalizePartyName(m.partyName);
      if (!name) continue;
      const k = name.toLowerCase();
      let p = parties.get(k);
      if (!p) parties.set(k, (p = { spellings: new Map(), members: [] }));
      p.spellings.set(name, (p.spellings.get(name) ?? 0) + 1);
      p.members.push({ id: m.id, firstName: m.firstName, lastName: m.lastName });
    }
    const spelling = (s: Map<string, number>) => [...s.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];

    const parsed = input.map((raw) => partyRoomsItemSchema.safeParse(raw));
    // Every party's rooms (a small table): this request's parties for the diff, all of them for the shared-room notes.
    const existingRows = await tx.select().from(partyRooms).orderBy(asc(partyRooms.sort), asc(partyRooms.createdAt));
    const existing = new Map<string, PartyRoom[]>();
    for (const r of existingRows) existing.set(r.partyKey, [...(existing.get(r.partyKey) ?? []), toPartyRoom(r)]);
    // The room list, for `room` (a label like "7", matched ignoring case and spaces).
    const inventory = (await tx.select().from(roomsTable)).map(toRoomRecord);
    const byLabel = new Map(inventory.map((r) => [roomLabelKey(r.label), r]));

    const seen = new Map<string, number>();
    const plans: { result: PartyRoomsResult; key?: string; rooms?: PartyRoom[] }[] = parsed.map((p, index) => {
      if (!p.success) return { result: { index, action: "error", party: null, rooms: [], errors: issuesOf(p.error) } };
      const key = partyKey(p.data.partyName)!;
      const party = parties.get(key);
      if (!party) {
        return {
          result: { index, action: "error", party: null, rooms: [], errors: { partyName: `No guest is in a party called "${normalizePartyName(p.data.partyName)}" — check the spelling` } },
        };
      }
      const info = { name: spelling(party.spellings), key, members: party.members };
      if (seen.has(key)) {
        return { result: { index, action: "error", party: info, rooms: [], errors: { partyName: `This party is already in row ${seen.get(key)! + 1} of this request` } } };
      }
      seen.set(key, index);
      const rooms = p.data.rooms.map(toRoom);
      const roomErrors: Record<string, string> = {};
      rooms.forEach((r, i) => {
        if (!r.room) return;
        const found = byLabel.get(roomLabelKey(r.room));
        if (found) r.room = found.label;
        else roomErrors[`rooms.${i}.room`] = `There is no room "${r.room}" in the room list (admin → Rooms)`;
      });
      if (Object.keys(roomErrors).length) return { result: { index, action: "error", party: info, rooms: [], errors: roomErrors } };
      const changes = diffRooms(existing.get(key) ?? [], rooms);
      const changed = changes.some((c) => c.action !== "unchanged");
      return { result: { index, action: changed ? "update" : "unchanged", party: info, rooms: changes }, key, rooms: changed ? rooms : undefined };
    });

    // Shared rooms, as they will be after this request: room numbers also used by another party (a note, not an error).
    const after: Record<string, PartyRoom[]> = Object.fromEntries(existing);
    for (const p of plans) if (p.key && p.rooms) after[p.key] = p.rooms;
    const linked = linkPartyRooms(after, partyInfoFrom(members), await resortNames(), inventoryByLabel(inventory), members.map(toNeedsGuest));
    const { shares } = linked;
    for (const p of plans) {
      if (p.result.action === "error" || !p.result.party) continue;
      const key = p.result.party.key;
      const warnings: Record<string, string> = {};
      (shares[key] ?? []).forEach((others, i) => {
        const room = after[key]?.[i];
        if (others.length && room?.room) {
          warnings[`rooms.${i}.room`] = `Room ${room.room} (room list) is also assigned to ${shareText(others)}: both parties will see they share it.`;
          return;
        }
        const number = room?.roomNumber;
        if (others.length && roomNumberKey(number)) {
          warnings[`rooms.${i}.roomNumber`] = `Room ${number} is also used by ${shareText(others)}: both parties will see they share it.`;
        }
      });
      (after[key] ?? []).forEach((r, i) => {
        const inv = r.room ? byLabel.get(roomLabelKey(r.room)) : undefined;
        if (inv && r.extraBed && inv.extraBeds === 0) {
          warnings[`rooms.${i}.extraBed`] = `Needs an extra bed, but room ${inv.label} has none in the room list.`;
        }
        // The guests in this room need something the picked room-list room doesn't have.
        const entry = linked.list.flatMap((l) => l.entries).find((e) => e.partyKey === key && e.roomIndex === i);
        if (inv && entry?.unmet?.length) warnings[`rooms.${i}.needs`] = `Room ${inv.label}: ${entry.unmet.join("; ")}.`;
        // More people than the room-list room holds (all parties in it together).
        const line = linked.list.find((l) => l.entries.some((e) => e.partyKey === key && e.roomIndex === i));
        if (inv && line?.overCapacity) warnings[`rooms.${i}.capacity`] = `Room ${inv.label}: ${line.overCapacity}.`;
      });
      if (Object.keys(warnings).length) p.result.warnings = warnings;
    }

    const errors = plans.filter((p) => p.result.action === "error").length;
    const saved = !dryRun && errors === 0;
    if (saved) {
      for (const p of plans) {
        if (!p.key || !p.rooms) continue;
        await tx.delete(partyRooms).where(eq(partyRooms.partyKey, p.key));
        if (p.rooms.length) {
          await tx.insert(partyRooms).values(p.rooms.map(({ room, ...r }, sort) => ({ ...r, roomLabel: room, partyKey: p.key!, sort })));
        }
      }
    }

    const results = plans.map((p) => p.result);
    const roomCount = (a: "add" | "update" | "remove") => results.reduce((n, r) => n + r.rooms.filter((c) => c.action === a).length, 0);
    const response: PartyRoomsResponse = {
      dryRun,
      results,
      summary: {
        updated: results.filter((r) => r.action === "update").length,
        unchanged: results.filter((r) => r.action === "unchanged").length,
        errors,
        roomsAdded: roomCount("add"),
        roomsUpdated: roomCount("update"),
        roomsRemoved: roomCount("remove"),
      },
    };
    if (!dryRun && errors > 0) response.error = `Nothing was saved: ${errors} ${errors === 1 ? "party has" : "parties have"} errors`;
    return { response, saved };
  });
}
