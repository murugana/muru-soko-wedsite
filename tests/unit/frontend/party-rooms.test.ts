import { describe, expect, it } from "vitest";
import {
  diffRooms,
  EMPTY_ROOM,
  EMPTY_ROOM_FORM,
  fill,
  formToRooms,
  ownRoomIndex,
  roomSummary,
  roomToForm,
  roomToInput,
  toRoom,
  totalPeople,
} from "@/lib/party-rooms";
import type { PartyRoom } from "@/lib/types";

const room = (over: Partial<PartyRoom> = {}): PartyRoom => ({ ...EMPTY_ROOM, ...over });
const guest = (firstName: string, roomNumber: string | null = null) => ({ firstName, accommodation: { roomNumber } });

describe("toRoom / roomToInput", () => {
  it("fills omitted fields, trims and collapses spaces, blank → null", () => {
    expect(toRoom({ roomNumber: " 214 ", occupants: "Ram,  Priya ", people: 4, extraBed: null, notes: "  " })).toEqual(
      room({ roomNumber: "214", occupants: "Ram, Priya", people: 4 }),
    );
    expect(toRoom({})).toEqual(EMPTY_ROOM);
  });
  it("round-trips through the procedure input (only filled fields)", () => {
    const r = room({ roomNumber: "214", people: 2, extraBed: true, checkIn: "2026-12-08" });
    expect(roomToInput(r)).toEqual({ roomNumber: "214", people: 2, extraBed: true, checkIn: "2026-12-08" });
    expect(toRoom(roomToInput(r))).toEqual(r);
  });
});

describe("diffRooms", () => {
  it("compares room by position: add / update (with changes) / remove / unchanged", () => {
    const a = room({ roomNumber: "214", people: 3 });
    const b = room({ occupants: "Parents" });
    expect(diffRooms([], [a])).toEqual([{ index: 0, action: "add", from: null, to: a }]);
    expect(diffRooms([a], [])).toEqual([{ index: 0, action: "remove", from: a, to: null }]);
    expect(diffRooms([a, b], [a, { ...b, roomNumber: "215" }])).toEqual([
      { index: 0, action: "unchanged", from: a, to: a },
      { index: 1, action: "update", from: b, to: { ...b, roomNumber: "215" }, changes: { roomNumber: { from: null, to: "215" } } },
    ]);
  });
});

describe("ownRoomIndex", () => {
  const rooms = [room({ roomNumber: "214", occupants: "Ram, Priya + 2 kids" }), room({ occupants: "Parents: Raghavan & Lakshmi" })];
  it("matches the guest's own room number first (case/space-insensitive)", () => {
    expect(ownRoomIndex(rooms, guest("Lakshmi", " 214 "))).toBe(0);
  });
  it("else the only room naming the guest's first name as a whole word", () => {
    expect(ownRoomIndex(rooms, guest("lakshmi"))).toBe(1);
    expect(ownRoomIndex(rooms, guest("Ram"))).toBe(0); // not "Raghavan"
    expect(ownRoomIndex(rooms, guest("Raghu"))).toBe(-1);
    expect(ownRoomIndex([room({ occupants: "Ram" }), room({ occupants: "Ram's parents" })], guest("Ram"))).toBe(-1); // ambiguous
    expect(ownRoomIndex(rooms, guest(""))).toBe(-1);
    expect(ownRoomIndex(rooms, guest("Ra.m"))).toBe(-1); // regex characters are literal
  });
});

describe("display helpers", () => {
  it("roomSummary", () => {
    expect(roomSummary(room({ roomNumber: "214", occupants: "Ram, Priya", people: 2, extraBed: true }))).toBe("Room 214 · Ram, Priya · 2 people · extra bed");
    expect(roomSummary(room({ people: 1, checkIn: "2026-12-09" }))).toBe("Room to be assigned · 1 person · 2026-12-09 – …");
  });
  it("fill + totalPeople", () => {
    expect(fill("Room {number}", { number: "214" })).toBe("Room 214");
    expect(fill("{missing}", {})).toBe("{missing}");
    expect(totalPeople([room({ people: 4 }), room({ people: 2 }), room()])).toBe(6);
  });
});

describe("admin editor rows", () => {
  it("rows → filled-in fields; bad people → error keyed like the procedure", () => {
    const rows = [
      { ...EMPTY_ROOM_FORM, roomNumber: " 214 ", people: "4", extraBed: true },
      { ...EMPTY_ROOM_FORM, occupants: "Parents" },
    ];
    expect(formToRooms(rows)).toEqual({ rooms: [{ roomNumber: "214", people: 4, extraBed: true }, { occupants: "Parents" }], errors: {} });
    expect(formToRooms([{ ...EMPTY_ROOM_FORM, people: "2.5" }])).toEqual({ rooms: null, errors: { "rooms.0.people": expect.stringMatching(/whole number/) } });
    expect(formToRooms([])).toEqual({ rooms: [], errors: {} });
  });
  it("roomToForm", () => {
    expect(roomToForm(room({ roomNumber: "214", people: 3 }))).toEqual({ ...EMPTY_ROOM_FORM, roomNumber: "214", people: "3" });
  });
});
