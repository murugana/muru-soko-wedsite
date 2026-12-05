import { describe, expect, it } from "vitest";
import { findGuestByName, guestNeedsText, guestsByRoom, needsLines, roomOfGuest, roomsWithPairs, unmetNeeds, type NeedsGuest } from "@/lib/room-needs";
import { EMPTY_ROOM, linkPartyRooms } from "@/lib/party-rooms";
import type { PartyRoom } from "@/lib/types";

const room = (over: Partial<PartyRoom> = {}): PartyRoom => ({ ...EMPTY_ROOM, ...over });
const g = (id: string, firstName: string, lastName: string, partyName: string | null, over: Partial<NeedsGuest> = {}): NeedsGuest => ({
  id,
  firstName,
  lastName,
  partyName,
  accommodation: { roomNumber: null },
  ...over,
});

describe("guestNeedsText", () => {
  it("lists floor, separate beds and who they room with; nothing → empty", () => {
    expect(guestNeedsText({})).toBe("");
    expect(guestNeedsText({ floorNeed: "first", separateBeds: true, roomsWith: "Madhuri Popuri" })).toBe(
      "first floor (one flight up), separate beds; rooms with Madhuri Popuri",
    );
    expect(guestNeedsText({ floorNeed: "ground" })).toBe("ground floor (no stairs)");
    expect(guestNeedsText({ roomsWith: "A B" })).toBe("rooms with A B");
  });
});

describe("findGuestByName", () => {
  const list = [g("1", "Sahana", "Naresh", "N"), g("2", "Madhuri", " Popuri", "P"), g("3", "Ram", "S", "X"), g("4", "ram", "s", "Y")];
  it("matches exactly one full name, ignoring case and spaces", () => {
    expect(findGuestByName(list, "  madhuri   POPURI ")?.id).toBe("2");
    expect(findGuestByName(list, "Madhuri")).toBeNull();
    expect(findGuestByName(list, "Ram S")).toBeNull(); // two guests
    expect(findGuestByName(list, "")).toBeNull();
    expect(findGuestByName(list, null)).toBeNull();
  });
});

describe("rooms and needs", () => {
  const rooms = {
    naresh: [room({ occupants: "Sahana Naresh" }), room({ occupants: "Parents" })],
    popuri: [room({ occupants: "Madhuri" })],
  };
  const sahana = g("1", "Sahana", "Naresh", "Naresh", { floorNeed: "first", separateBeds: true, roomsWith: "Madhuri Popuri" });
  const madhuri = g("2", "Madhuri", "Popuri", "Popuri", { roomsWith: "Sahana Naresh" });
  const parent = g("3", "Lakshmi", "Naresh", "Naresh");

  it("roomOfGuest: the party's only room, else their own room; unknown → null", () => {
    expect(roomOfGuest(rooms, sahana)).toEqual({ key: "naresh", index: 0 });
    expect(roomOfGuest(rooms, madhuri)).toEqual({ key: "popuri", index: 0 });
    expect(roomOfGuest(rooms, parent)).toBeNull();
    expect(roomOfGuest(rooms, g("4", "No", "Party", null))).toBeNull();
  });

  it("guestsByRoom keeps only guests who need something; needsLines names them", () => {
    const by = guestsByRoom(rooms, [sahana, madhuri, parent]);
    expect([...by.keys()]).toEqual(["naresh#0", "popuri#0"]);
    expect(needsLines(by.get("naresh#0")!)).toEqual(["Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri"]);
  });

  it("roomsWithPairs links both rooms, once each way", () => {
    expect([...roomsWithPairs(rooms, [sahana, madhuri, parent])]).toEqual([
      ["naresh#0", "popuri#0"],
      ["popuri#0", "naresh#0"],
    ]);
    // One-sided is enough; a name that matches nobody links nothing.
    expect(roomsWithPairs(rooms, [sahana, { ...madhuri, roomsWith: null }]).size).toBe(2);
    expect(roomsWithPairs(rooms, [{ ...sahana, roomsWith: "Nobody" }, madhuri]).size).toBe(2);
    expect(roomsWithPairs(rooms, [{ ...sahana, roomsWith: "Nobody" }, { ...madhuri, roomsWith: null }]).size).toBe(0);
  });

  it("unmetNeeds flags floor and bed type; unknown capability flags nothing", () => {
    expect(unmetNeeds([sahana], { floor: 1, bedType: "twin" })).toEqual([]);
    expect(unmetNeeds([sahana], { floor: 0, bedType: "king" })).toEqual([
      "On the ground floor — Sahana Naresh needs the first floor",
      "King bed — Sahana Naresh needs separate beds",
    ]);
    expect(unmetNeeds([g("5", "A", "B", "X", { floorNeed: "ground" }), g("6", "C", "D", "X", { floorNeed: "ground" })], { floor: 2 })).toEqual([
      "On floor 2 — A B, C D need the ground floor",
    ]);
    expect(unmetNeeds([sahana], { floor: null, bedType: null })).toEqual([]);
    expect(unmetNeeds([sahana], null)).toEqual([]);
  });
});

describe("linkPartyRooms with guests' needs", () => {
  const parties = { naresh: { name: "Naresh", hotelName: null }, popuri: { name: "Popuri", hotelName: null } };
  const sahana = g("1", "Sahana", "Naresh", "Naresh", { floorNeed: "first", separateBeds: true, roomsWith: "Madhuri Popuri" });
  const madhuri = g("2", "Madhuri", "Popuri", "Popuri");

  it("rooms-with partners share one line before any room is picked, each side sees the other", () => {
    const { list, shares } = linkPartyRooms({ naresh: [room({ occupants: "Sahana" })], popuri: [room({ occupants: "Madhuri" })] }, parties, [], {}, [sahana, madhuri]);
    expect(list).toHaveLength(1);
    expect(list[0].entries.map((e) => e.partyName)).toEqual(["Naresh", "Popuri"]);
    expect(list[0].entries[0].needs).toEqual(["Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri"]);
    expect(list[0].entries[1].needs).toEqual([]);
    expect(shares.naresh[0].map((s) => s.partyKey)).toEqual(["popuri"]);
  });

  it("the partner without a room follows the one with a room-list room; unmet needs are flagged there", () => {
    const { list } = linkPartyRooms(
      { naresh: [room({ room: "R1" })], popuri: [room({ occupants: "Madhuri" })] },
      parties,
      [],
      { R1: { roomNumber: "101", hotelName: null, floor: 0, bedType: "king" } },
      [sahana, madhuri],
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ room: "R1", roomNumber: "101", floor: 0, bedType: "king" });
    expect(list[0].entries.map((e) => e.partyName)).toEqual(["Naresh", "Popuri"]);
    expect(list[0].entries[0].unmet).toEqual(["On the ground floor — Sahana Naresh needs the first floor", "King bed — Sahana Naresh needs separate beds"]);
  });

  it("without guests nothing changes (no needs)", () => {
    const { list } = linkPartyRooms({ naresh: [room({ occupants: "Sahana" })], popuri: [room({ occupants: "Madhuri" })] }, parties);
    expect(list).toHaveLength(2);
    expect(list[0].entries[0].needs).toEqual([]);
  });
});
