/**
 * The room list (table `rooms`): every room the couple has booked — rooms 1–40 at the wedding resort, other hotels
 * later — with floor, bed type, extra beds, maximum occupancy and the hotel's own room number once known. Guests are
 * placed in a room by its label (guests.room_label, through the guest upsert procedure). Reads go through the version-checked cache (policy `rooms`). Writes go
 * through ONE procedure, `setRooms()` (POST /api/admin/rooms): create / replace rooms by label and remove rooms;
 * dry run = preview with a per-room diff; all-or-nothing in one transaction.
 */
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { BED_TYPES, ROOM_FIELDS, type Room, type RoomChange, type RoomField, type RoomsResponse } from "@/lib/types";
import { overCapacity } from "@/lib/room-needs";
import { cached } from "./cache";
import { getDb } from "./db";
import { guests, rooms, type RoomRow } from "./db/schema";

export const MAX_ROOMS_PER_REQUEST = 200;

/** " 7 " → "7", "a 1" → "a1": labels match ignoring case and spaces. */
export function roomLabelKey(label: string | null | undefined): string {
  return (label ?? "").replace(/\s+/g, "").toLowerCase();
}

const byLabel = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Natural order: the resort's rooms first (1, 2, … 10), then other hotels by name. */
export function sortRooms<T extends Pick<Room, "label" | "hotelName">>(list: T[]): T[] {
  return list.sort((a, b) =>
    (a.hotelName ?? "") === (b.hotelName ?? "")
      ? byLabel.compare(a.label, b.label)
      : !a.hotelName
        ? -1
        : !b.hotelName
          ? 1
          : byLabel.compare(a.hotelName, b.hotelName),
  );
}

export function toRoomRecord(r: RoomRow): Room {
  return {
    label: r.label,
    hotelName: r.hotelName,
    floor: r.floor,
    bedType: r.bedType ?? null,
    extraBeds: r.extraBeds,
    maxAdults: r.maxAdults,
    maxKids: r.maxKids,
    roomNumber: r.roomNumber,
    notes: r.notes,
  };
}

export async function listRoomsDb(): Promise<Room[]> {
  const db = await getDb();
  return sortRooms((await db.select().from(rooms)).map(toRoomRecord));
}

/** The room list, cached (policy `rooms`). */
export async function listRooms(): Promise<Room[]> {
  return cached("rooms", "all", () => listRoomsDb());
}

// ---------------------------------------------------------------------------------------------
// Validation

const text = (max: number, label: string) =>
  z
    .string({ message: `${label} must be text or null` })
    .trim()
    .max(max, `${label} is too long (at most ${max} characters)`)
    .nullish()
    .transform((v) => (v ? v.replace(/\s+/g, " ") : null));

export const roomSchema = z
  .object({
    label: z
      .string({ message: "label is required (the room's number in your list, e.g. \"7\")" })
      .trim()
      .min(1, "label is required (the room's number in your list, e.g. \"7\")")
      .max(20, "label is too long (at most 20 characters)"),
    hotelName: text(200, "Hotel"),
    floor: z.number({ message: "floor must be a number (0 = ground floor, 1 = first floor)" }).int("floor must be a whole number").min(0, "floor must be 0 or more").max(50, "floor can be at most 50").nullish(),
    bedType: z.enum(BED_TYPES, { message: `bedType must be ${BED_TYPES.map((b) => `"${b}"`).join(" or ")}` }).nullish(),
    extraBeds: z.number({ message: "extraBeds must be a number" }).int("extraBeds must be a whole number").min(0, "extraBeds must be 0 or more").max(5, "extraBeds can be at most 5").nullish(),
    maxAdults: z.number({ message: "maxAdults must be a number" }).int("maxAdults must be a whole number").min(1, "maxAdults must be 1 or more").max(10, "maxAdults can be at most 10").nullish(),
    maxKids: z.number({ message: "maxKids must be a number" }).int("maxKids must be a whole number").min(0, "maxKids must be 0 or more").max(10, "maxKids can be at most 10").nullish(),
    roomNumber: text(20, "Hotel room number"),
    notes: text(500, "Notes"),
  })
  .strict();

export const roomsBodySchema = z
  .object({
    rooms: z.array(z.unknown(), { message: "rooms must be a list of rooms" }).max(MAX_ROOMS_PER_REQUEST, `At most ${MAX_ROOMS_PER_REQUEST} rooms per request`).optional(),
    remove: z.array(z.string({ message: "remove must be a list of room labels" }), { message: "remove must be a list of room labels" }).max(MAX_ROOMS_PER_REQUEST).optional(),
    dryRun: z.boolean({ message: "dryRun must be true or false" }).optional(),
  })
  .strict()
  .refine((b) => (b.rooms?.length ?? 0) + (b.remove?.length ?? 0) > 0, { message: "Send at least one room (rooms or remove)" });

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

function changesOf(from: Room, to: Room): Partial<Record<RoomField, { from: unknown; to: unknown }>> {
  const out: Partial<Record<RoomField, { from: unknown; to: unknown }>> = {};
  for (const f of ROOM_FIELDS) if (from[f] !== to[f]) out[f] = { from: from[f], to: to[f] };
  return out;
}

// ---------------------------------------------------------------------------------------------
// The procedure

/**
 * Create or replace each room in `rooms` (matched by label, ignoring case and spaces; omitted fields are empty,
 * extraBeds 0, maximum occupancy 2 adults + 2 kids) and delete each label in `remove` (guests in it become not roomed —
 * a warning). Lowering a room's maximum occupancy below the guests in it is an error. A label
 * may appear once per request. `dryRun` plans only; otherwise all-or-nothing: any error → nothing is written.
 */
export async function setRooms(
  input: { rooms?: readonly unknown[]; remove?: readonly string[] },
  opts: { dryRun?: boolean } = {},
): Promise<{ response: RoomsResponse; saved: boolean }> {
  const dryRun = !!opts.dryRun;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const existing = new Map((await tx.select().from(rooms)).map((r) => [roomLabelKey(r.label), toRoomRecord(r)]));
    const seen = new Map<string, number>();
    const results: RoomChange[] = [];
    const upserts: Room[] = [];
    const removals: string[] = [];

    (input.rooms ?? []).forEach((raw, index) => {
      const p = roomSchema.safeParse(raw);
      if (!p.success) return void results.push({ index, label: null, action: "error", from: null, to: null, errors: issuesOf(p.error) });
      const key = roomLabelKey(p.data.label);
      const before = existing.get(key) ?? null;
      const to: Room = {
        label: before?.label ?? p.data.label,
        hotelName: p.data.hotelName ?? null,
        floor: p.data.floor ?? null,
        bedType: p.data.bedType ?? null,
        extraBeds: p.data.extraBeds ?? 0,
        maxAdults: p.data.maxAdults ?? 2,
        maxKids: p.data.maxKids ?? 2,
        roomNumber: p.data.roomNumber ?? null,
        notes: p.data.notes ?? null,
      };
      if (seen.has(key)) {
        return void results.push({ index, label: to.label, action: "error", from: before, to: null, errors: { label: `Room ${to.label} is already in this request` } });
      }
      seen.set(key, index);
      if (!before) {
        upserts.push(to);
        return void results.push({ index, label: to.label, action: "add", from: null, to });
      }
      const changes = changesOf(before, to);
      if (!Object.keys(changes).length) return void results.push({ index, label: to.label, action: "unchanged", from: before, to });
      upserts.push(to);
      results.push({ index, label: to.label, action: "update", from: before, to, changes });
    });

    const offset = input.rooms?.length ?? 0;
    const removeKeys = (input.remove ?? []).map(roomLabelKey);
    const assigned = removeKeys.length
      ? await tx
          .select({ label: guests.roomLabel, firstName: guests.firstName, lastName: guests.lastName })
          .from(guests)
          .where(inArray(guests.roomLabel, [...existing.values()].filter((r) => removeKeys.includes(roomLabelKey(r.label))).map((r) => r.label)))
      : [];
    (input.remove ?? []).forEach((label, i) => {
      const index = offset + i;
      const key = roomLabelKey(label);
      const before = existing.get(key) ?? null;
      if (!before) return void results.push({ index, label, action: "error", from: null, to: null, errors: { label: `There is no room "${label}" to remove` } });
      if (seen.has(key)) {
        return void results.push({ index, label: before.label, action: "error", from: before, to: null, errors: { label: `Room ${before.label} is already in this request` } });
      }
      seen.set(key, index);
      removals.push(before.label);
      const who = assigned.filter((a) => a.label === before.label).map((a) => `${a.firstName} ${a.lastName}`);
      const warnings = who.length ? { label: `${who.join(", ")} ${who.length === 1 ? "is" : "are"} in it: they become not roomed` } : undefined;
      results.push({ index, label: before.label, action: "remove", from: before, to: null, ...(warnings ? { warnings } : {}) });
    });

    // Maximum occupancy can't go below the guests already in a room.
    const changed = results.filter((r) => r.action === "update" && r.changes && ("maxAdults" in r.changes || "maxKids" in r.changes));
    if (changed.length) {
      const occupants = await tx
        .select({ label: guests.roomLabel, kid: guests.kid })
        .from(guests)
        .where(inArray(guests.roomLabel, changed.map((r) => r.label!)));
      for (const r of changed) {
        const inRoom = occupants.filter((o) => o.label === r.label);
        const kids = inRoom.filter((o) => o.kid).length;
        const over = overCapacity(inRoom.length - kids, kids, r.to!);
        if (over) {
          r.action = "error";
          r.errors = { maxAdults: `Room ${r.label} has more guests than that: ${over}` };
          const i = upserts.findIndex((u) => u.label === r.label);
          if (i >= 0) upserts.splice(i, 1);
        }
      }
    }
    const errors = results.filter((r) => r.action === "error").length;
    const saved = !dryRun && errors === 0 && upserts.length + removals.length > 0;
    if (saved) {
      if (removals.length) await tx.delete(rooms).where(inArray(rooms.label, removals));
      for (const r of upserts) {
        await tx
          .insert(rooms)
          .values(r)
          .onConflictDoUpdate({
            target: rooms.label,
            set: { hotelName: r.hotelName, floor: r.floor, bedType: r.bedType, extraBeds: r.extraBeds, maxAdults: r.maxAdults, maxKids: r.maxKids, roomNumber: r.roomNumber, notes: r.notes, updatedAt: new Date() },
          });
      }
    }

    const count = (a: RoomChange["action"]) => results.filter((r) => r.action === a).length;
    const response: RoomsResponse = {
      dryRun,
      results,
      summary: { added: count("add"), updated: count("update"), unchanged: count("unchanged"), removed: count("remove"), errors },
    };
    if (!dryRun && errors > 0) response.error = `Nothing was saved: ${errors} ${errors === 1 ? "room has" : "rooms have"} errors`;
    return { response, saved };
  });
}
