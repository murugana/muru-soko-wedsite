import { describe, expect, it } from "vitest";
import { roomKids, roomPeopleLabel, roomSummary } from "@/lib/party-rooms";
import type { PartyRoom } from "@/lib/types";

const room = (r: Partial<PartyRoom>): PartyRoom => ({
  roomNumber: null,
  occupants: null,
  people: null,
  extraBed: false,
  hotelName: null,
  checkIn: null,
  checkOut: null,
  notes: null,
  room: null,
  ...r,
});
const member = (firstName: string, kid = false, roomNumber: string | null = null) => ({ firstName, kid, accommodation: { roomNumber } });

// Ram's party: Ram, Divya and their two kids in one room, Ram's parents in another.
const rooms = [room({ occupants: "Ram, Divya, Indira & Eshaan", people: 4, extraBed: true }), room({ occupants: "Jagadeeswaran & Geetha", people: 2 })];
const members = [member("Ram"), member("Divya"), member("Indira", true), member("Eshaan", true), member("Jagadeeswaran"), member("Geetha")];

describe("kids in a party room", () => {
  it("counts the members ticked as kids whose own room it is (named in occupants, or by room number)", () => {
    expect(rooms.map((_, i) => roomKids(rooms, i, members))).toEqual([2, 0]);
    const numbered = [room({ roomNumber: "12", occupants: "Family", people: 3 }), room({ roomNumber: "14", people: 2 })];
    expect(roomKids(numbered, 0, [member("Anu", true, "12"), member("Ravi", true, "14")])).toBe(1);
  });

  it("a kid not named in any room (or named in two) isn't counted anywhere", () => {
    const vague = [room({ occupants: "Ram, Divya, 2 kids", people: 4 }), room({ occupants: "Parents", people: 2 })];
    expect(roomKids(vague, 0, members)).toBe(0);
  });

  it("reads '2 adults, 2 kids' instead of '4 people'; capped at the room's people", () => {
    expect(roomPeopleLabel(4, 2)).toBe("2 adults, 2 kids");
    expect(roomPeopleLabel(4, 0)).toBe("4 people");
    expect(roomPeopleLabel(2, 1)).toBe("1 adult, 1 kid");
    expect(roomPeopleLabel(1, 3)).toBe("1 kid");
    expect(roomPeopleLabel(null, 2)).toBeNull();
  });

  it("admin room line uses the split", () => {
    expect(roomSummary(rooms[0], 2)).toBe("Room to be assigned · Ram, Divya, Indira & Eshaan · 2 adults, 2 kids · extra bed");
    expect(roomSummary(rooms[1])).toBe("Room to be assigned · Jagadeeswaran & Geetha · 2 people");
  });
});
