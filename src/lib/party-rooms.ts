/**
 * Party rooms (several rooms per party) — pure helpers shared by the server procedure, the guest /accommodation page
 * and the admin "By party" editor. No DB access.
 */
import { peopleLabel } from "./arrival";
import { PARTY_ROOM_FIELDS, type PartyRoom, type PartyRoomChange, type PartyRoomField, type PartyRoomInput } from "./types";

export const MAX_ROOMS_PER_PARTY = 20;

export const EMPTY_ROOM: PartyRoom = {
  roomNumber: null,
  occupants: null,
  people: null,
  extraBed: false,
  hotelName: null,
  checkIn: null,
  checkOut: null,
  notes: null,
};

const text = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/\s+/g, " ");
  return s ? s : null;
};

/** Input (validated) → a complete room: omitted / blank → null, extraBed → boolean. */
export function toRoom(input: PartyRoomInput): PartyRoom {
  return {
    roomNumber: text(input.roomNumber),
    occupants: text(input.occupants),
    people: typeof input.people === "number" ? input.people : null,
    extraBed: !!input.extraBed,
    hotelName: text(input.hotelName),
    checkIn: text(input.checkIn),
    checkOut: text(input.checkOut),
    notes: text(input.notes),
  };
}

/** A room as the procedure's input: only the filled-in fields (what the admin editor sends). */
export function roomToInput(room: PartyRoom): PartyRoomInput {
  const out: PartyRoomInput = {};
  for (const f of PARTY_ROOM_FIELDS) {
    const v = room[f];
    if (v !== null && v !== false) (out as Record<string, unknown>)[f] = v;
  }
  return out;
}

/** Field-by-field changes between two rooms (empty object = the same). */
export function roomChanges(from: PartyRoom, to: PartyRoom): Partial<Record<PartyRoomField, { from: unknown; to: unknown }>> {
  const out: Partial<Record<PartyRoomField, { from: unknown; to: unknown }>> = {};
  for (const f of PARTY_ROOM_FIELDS) if (from[f] !== to[f]) out[f] = { from: from[f], to: to[f] };
  return out;
}

/**
 * Position-by-position diff of a party's room list (room 1 with room 1, …): `add` past the old list's end, `remove`
 * past the new list's end, else `update` / `unchanged`.
 */
export function diffRooms(from: readonly PartyRoom[], to: readonly PartyRoom[]): PartyRoomChange[] {
  const n = Math.max(from.length, to.length);
  const out: PartyRoomChange[] = [];
  for (let i = 0; i < n; i++) {
    const a = from[i] ?? null;
    const b = to[i] ?? null;
    if (!a) out.push({ index: i, action: "add", from: null, to: b });
    else if (!b) out.push({ index: i, action: "remove", from: a, to: null });
    else {
      const changes = roomChanges(a, b);
      out.push(Object.keys(changes).length ? { index: i, action: "update", from: a, to: b, changes } : { index: i, action: "unchanged", from: a, to: b });
    }
  }
  return out;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Which of the party's rooms is this guest's own, or -1 if that can't be told: the room whose number matches the
 * guest's own room number; otherwise the only room whose "who's in it" names the guest's first name.
 */
export function ownRoomIndex(
  rooms: readonly Pick<PartyRoom, "roomNumber" | "occupants">[],
  guest: { firstName: string; accommodation: { roomNumber: string | null } },
): number {
  const byNumber = rooms.findIndex((r) => sameText(r.roomNumber, guest.accommodation.roomNumber));
  if (byNumber >= 0) return byNumber;
  const first = guest.firstName.trim();
  if (!first) return -1;
  const re = new RegExp(`(^|[^\\p{L}])${escapeRe(first)}($|[^\\p{L}])`, "iu");
  const named = rooms.map((r, i) => (r.occupants && re.test(r.occupants) ? i : -1)).filter((i) => i >= 0);
  return named.length === 1 ? named[0] : -1;
}

/** Fill "{number}"-style placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

/** Admin one-liner: "Room 214 · Ram, Priya + 2 kids · 4 people · extra bed" ("Room to be assigned" without a number). */
export function roomSummary(room: PartyRoom): string {
  return [
    room.roomNumber ? `Room ${room.roomNumber}` : "Room to be assigned",
    room.occupants,
    room.people ? peopleLabel(room.people) : null,
    room.extraBed ? "extra bed" : null,
    room.hotelName,
    room.checkIn || room.checkOut ? `${room.checkIn ?? "…"} – ${room.checkOut ?? "…"}` : null,
    room.notes,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** People across the rooms (rooms without a number don't count). */
export function totalPeople(rooms: readonly Pick<PartyRoom, "people">[]): number {
  return rooms.reduce((n, r) => n + (r.people ?? 0), 0);
}

// ---------------------------------------------------------------------------------------------
// Admin editor form (one row of text inputs per room)

export type RoomFormValues = { [K in PartyRoomField]: K extends "extraBed" ? boolean : string };

export const EMPTY_ROOM_FORM: RoomFormValues = {
  roomNumber: "",
  occupants: "",
  people: "",
  extraBed: false,
  hotelName: "",
  checkIn: "",
  checkOut: "",
  notes: "",
};

export function roomToForm(r: PartyRoom): RoomFormValues {
  return {
    roomNumber: r.roomNumber ?? "",
    occupants: r.occupants ?? "",
    people: r.people == null ? "" : String(r.people),
    extraBed: r.extraBed,
    hotelName: r.hotelName ?? "",
    checkIn: r.checkIn ?? "",
    checkOut: r.checkOut ?? "",
    notes: r.notes ?? "",
  };
}

/**
 * Editor rows → procedure input (filled-in fields only), or per-room errors keyed like the procedure's
 * ("rooms.<i>.<field>"). The server validates again; this only catches the obvious before a round trip.
 */
export function formToRooms(rows: readonly RoomFormValues[]): { rooms: PartyRoomInput[] | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const rooms = rows.map((v, i) => {
    const out: PartyRoomInput = {};
    for (const f of ["roomNumber", "occupants", "hotelName", "checkIn", "checkOut", "notes"] as const) {
      const s = v[f].trim();
      if (s) out[f] = s;
    }
    const people = v.people.trim();
    if (people) {
      const n = Number(people);
      if (!Number.isInteger(n) || n < 1 || n > 50) errors[`rooms.${i}.people`] = "People must be a whole number from 1 to 50";
      else out.people = n;
    }
    if (v.extraBed) out.extraBed = true;
    return out;
  });
  if (rows.length > MAX_ROOMS_PER_PARTY) errors.rooms = `At most ${MAX_ROOMS_PER_PARTY} rooms per party`;
  return Object.keys(errors).length ? { rooms: null, errors } : { rooms, errors };
}
