import { describe, expect, it } from "vitest";
import { findGuestByName, guestNeedsText, guestsByRoom, nameLookup, needsLines, overCapacity, roomOfGuest, roomsWithGroups, sharesWith, unmetNeeds, type NeedsGuest } from "@/lib/room-needs";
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
    const nameOf = nameLookup([g("2", "Madhuri", "Popuri", "P"), g("3", "Anu", "Rao", "R")]);
    expect(guestNeedsText({ floorNeed: "first", separateBeds: true, roomsWith: ["2", "3"] }, nameOf)).toBe(
      "first floor (one flight up), separate beds; rooms with Madhuri Popuri, Anu Rao",
    );
    expect(guestNeedsText({ floorNeed: "ground" })).toBe("ground floor (no stairs)");
    // A removed guest (unknown id) is left out.
    expect(guestNeedsText({ roomsWith: ["3", "gone"] }, nameOf)).toBe("rooms with Anu Rao");
    expect(guestNeedsText({ roomsWith: ["gone"] }, nameOf)).toBe("");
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
  const sahana = g("1", "Sahana", "Naresh", "Naresh", { floorNeed: "first", separateBeds: true, roomsWith: ["2"] });
  const madhuri = g("2", "Madhuri", "Popuri", "Popuri", { roomsWith: ["1"] });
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
    expect(needsLines(by.get("naresh#0")!, nameLookup([sahana, madhuri, parent]))).toEqual(["Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri"]);
  });

  it("roomsWithGroups puts both rooms in one group; one side is enough; unknown ids link nothing", () => {
    expect([...roomsWithGroups(rooms, [sahana, madhuri, parent])]).toEqual([
      ["naresh#0", "naresh#0"],
      ["popuri#0", "naresh#0"],
    ]);
    expect(roomsWithGroups(rooms, [sahana, { ...madhuri, roomsWith: [] }]).size).toBe(2);
    expect(roomsWithGroups(rooms, [{ ...sahana, roomsWith: ["nobody"] }, { ...madhuri, roomsWith: [] }]).size).toBe(0);
  });

  it("roomsWithGroups: a chain of three parties (A with B, C with A) is one group", () => {
    const three = { ...rooms, rao: [room({ occupants: "Anu" })] };
    const anu = g("4", "Anu", "Rao", "Rao", { roomsWith: ["1"] });
    const groups = roomsWithGroups(three, [{ ...sahana, roomsWith: ["2"] }, { ...madhuri, roomsWith: [] }, anu]);
    expect(new Set(groups.values())).toEqual(new Set(["naresh#0"]));
    expect([...groups.keys()].sort()).toEqual(["naresh#0", "popuri#0", "rao#0"]);
  });

  it("sharesWith: own list plus the guests who list them", () => {
    expect(sharesWith({ ...madhuri, roomsWith: [] }, [sahana, madhuri, parent])).toEqual(["1"]);
    expect(sharesWith(sahana, [sahana, madhuri])).toEqual(["2"]);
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

describe("overCapacity", () => {
  const room = { maxAdults: 2, maxKids: 2 };
  it("2 adults + 2 kids fit; a kid can take an adult's place; more is flagged", () => {
    expect(overCapacity(2, 2, room)).toBeNull();
    expect(overCapacity(1, 3, room)).toBeNull();
    expect(overCapacity(3, 0, room)).toBe("3 adults — room holds 2 adults + 2 kids");
    expect(overCapacity(2, 3, room)).toBe("2 adults, 3 kids — room holds 2 adults + 2 kids");
    expect(overCapacity(1, 0, { maxAdults: 1, maxKids: 0 })).toBeNull();
    expect(overCapacity(2, 0, { maxAdults: 1, maxKids: 0 })).toBe("2 adults — room holds 1 adult");
    expect(overCapacity(9, 9, null)).toBeNull();
  });
});

describe("linkPartyRooms with guests' needs", () => {
  const parties = { naresh: { name: "Naresh", hotelName: null }, popuri: { name: "Popuri", hotelName: null } };
  const sahana = g("1", "Sahana", "Naresh", "Naresh", { floorNeed: "first", separateBeds: true, roomsWith: ["2"] });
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

  it("three parties linked before any room is picked share one line; a picked room flags more people than it holds", () => {
    const parties3 = { ...parties, rao: { name: "Rao", hotelName: null } };
    const anu = g("4", "Anu", "Rao", "Rao", { roomsWith: ["1"] });
    const kid = g("5", "Tara", "Rao", "Rao", { kid: true });
    const rooms3 = { naresh: [room({ occupants: "Sahana", people: 1 })], popuri: [room({ occupants: "Madhuri", people: 1 })], rao: [room({ occupants: "Anu, Tara", people: 2 })] };
    const before = linkPartyRooms(rooms3, parties3, [], {}, [sahana, madhuri, anu, kid]);
    expect(before.list).toHaveLength(1);
    expect(before.list[0].entries.map((e) => e.partyName)).toEqual(["Naresh", "Popuri", "Rao"]);
    expect(before.list[0]).toMatchObject({ people: 4, kids: 1 });
    expect(before.list[0].overCapacity).toBeUndefined(); // no room picked → nothing to check against
    const inv = { R1: { roomNumber: "101", hotelName: null, floor: 1, bedType: "twin" as const, maxAdults: 2, maxKids: 2 } };
    const after = linkPartyRooms({ ...rooms3, rao: [room({ occupants: "Anu, Tara", people: 2, room: "R1" })] }, parties3, [], inv, [sahana, madhuri, anu, kid]);
    expect(after.list).toHaveLength(1);
    expect(after.list[0]).toMatchObject({ room: "R1", people: 4, kids: 1, overCapacity: "3 adults, 1 kid — room holds 2 adults + 2 kids" });
  });

  it("without guests nothing changes (no needs)", () => {
    const { list } = linkPartyRooms({ naresh: [room({ occupants: "Sahana" })], popuri: [room({ occupants: "Madhuri" })] }, parties);
    expect(list).toHaveLength(2);
    expect(list[0].entries[0].needs).toEqual([]);
  });
});
