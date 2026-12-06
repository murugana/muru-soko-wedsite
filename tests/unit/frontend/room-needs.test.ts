import { describe, expect, it } from "vitest";
import { extraBedAuto, extraBedNeeded, findGuestByName, guestNeedsText, headCount, nameLookup, needsLines, overCapacity, roomsWithGroups, sharesWith, unmetNeeds, type NeedsGuest } from "@/lib/room-needs";

const g = (id: string, firstName: string, lastName: string, partyName: string | null, over: Partial<NeedsGuest> = {}): NeedsGuest => ({
  id,
  firstName,
  lastName,
  partyName,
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
  const sahana = g("1", "Sahana", "Naresh", "Naresh", { floorNeed: "first", separateBeds: true, roomsWith: ["2"] });
  const madhuri = g("2", "Madhuri", "Popuri", "Popuri", { roomsWith: ["1"] });
  const parent = g("3", "Lakshmi", "Naresh", "Naresh");

  it("needsLines names only the guests who need something", () => {
    expect(needsLines([sahana, parent], nameLookup([sahana, madhuri, parent]))).toEqual([
      "Sahana Naresh: first floor (one flight up), separate beds; rooms with Madhuri Popuri",
    ]);
    expect(guestNeedsText({ separateBeds: true })).toBe("separate beds");
  });

  it("roomsWithGroups: both sides in one group; one side is enough; unknown ids link nothing", () => {
    expect([...roomsWithGroups([sahana, madhuri, parent])]).toEqual([
      ["1", ["1", "2"]],
      ["2", ["1", "2"]],
    ]);
    expect(roomsWithGroups([sahana, { ...madhuri, roomsWith: [] }]).size).toBe(2);
    expect(roomsWithGroups([{ ...sahana, roomsWith: ["nobody"] }, { ...madhuri, roomsWith: [] }]).size).toBe(0);
  });

  it("roomsWithGroups: a chain of three (A with B, C with A) is one group", () => {
    const anu = g("4", "Anu", "Rao", "Rao", { roomsWith: ["1"] });
    const groups = roomsWithGroups([{ ...sahana, roomsWith: ["2"] }, { ...madhuri, roomsWith: [] }, anu]);
    expect(groups.get("4")).toEqual(["1", "2", "4"]);
    expect([...groups.keys()].sort()).toEqual(["1", "2", "4"]);
  });

  it("sharesWith: own list plus the guests who list them", () => {
    expect(sharesWith({ ...madhuri, roomsWith: [] }, [sahana, madhuri, parent])).toEqual(["1"]);
    expect(sharesWith(sahana, [sahana, madhuri])).toEqual(["2"]);
  });

  it("unmetNeeds flags floor, bed type and an extra bed the room needs but hasn't got; unknown capability flags nothing", () => {
    expect(unmetNeeds([sahana], { floor: 1, bedType: "twin" })).toEqual([]);
    expect(unmetNeeds([sahana], { floor: 0, bedType: "king" })).toEqual([
      "On the ground floor — Sahana Naresh needs the first floor",
      "King bed — Sahana Naresh needs separate beds",
    ]);
    expect(unmetNeeds([g("5", "A", "B", "X", { floorNeed: "ground" }), g("6", "C", "D", "X", { floorNeed: "ground" })], { floor: 2 })).toEqual([
      "On floor 2 — A B, C D need the ground floor",
    ]);
    const kid = g("7", "Tara", "S", "S", { kid: true });
    const NEED = "Extra bed needed — not arranged with the hotel yet";
    expect(unmetNeeds([parent, kid], { extraBeds: 0 })).toEqual([NEED]);
    expect(unmetNeeds([parent, kid], { extraBeds: 1 })).toEqual([]);
    expect(unmetNeeds([parent, kid], { extraBeds: 0, extraBedNeeded: false })).toEqual([]);
    expect(unmetNeeds([parent, madhuri], { extraBeds: 0 })).toEqual([]);
    expect(unmetNeeds([parent, madhuri], { extraBeds: 0, extraBedNeeded: true })).toEqual([NEED]);
    expect(unmetNeeds([], { extraBeds: 0, extraBedNeeded: true })).toEqual([]);
    expect(unmetNeeds([sahana], { floor: null, bedType: null })).toEqual([]);
    expect(unmetNeeds([sahana], null)).toEqual([]);
  });
});

describe("extra bed", () => {
  it("automatic: more adults than the beds sleep, or any kid", () => {
    expect(extraBedAuto(2, 0, { maxAdults: 2 })).toBe(false);
    expect(extraBedAuto(3, 0, { maxAdults: 2 })).toBe(true);
    expect(extraBedAuto(1, 1, { maxAdults: 2 })).toBe(true);
    expect(extraBedAuto(3, 0, { maxAdults: 3 })).toBe(false);
    expect(extraBedAuto(3, 0, null)).toBe(true);
  });
  it("the admin's choice wins over the automatic rule", () => {
    expect(extraBedNeeded(2, 1, { extraBedNeeded: false })).toBe(false);
    expect(extraBedNeeded(1, 0, { extraBedNeeded: true })).toBe(true);
    expect(extraBedNeeded(2, 1, { extraBedNeeded: null })).toBe(true);
  });
  it("headCount", () => expect(headCount([{ kid: true }, {}, { kid: false }])).toEqual({ adults: 2, kids: 1 }));
});

describe("overCapacity", () => {
  const room = { maxAdults: 2 };
  it("beds for 2 adults + an extra bed (1 adult or 2 kids); kids can take free bed places; more is flagged", () => {
    expect(overCapacity(2, 2, room)).toBeNull();
    expect(overCapacity(3, 0, room)).toBeNull();
    expect(overCapacity(1, 3, room)).toBeNull();
    expect(overCapacity(0, 4, room)).toBeNull();
    expect(overCapacity(4, 0, room)).toBe("4 adults — room sleeps 2 adults + an extra bed (1 adult or 2 kids)");
    expect(overCapacity(3, 1, room)).toBe("3 adults, 1 kid — room sleeps 2 adults + an extra bed (1 adult or 2 kids)");
    expect(overCapacity(2, 3, room)).toBe("2 adults, 3 kids — room sleeps 2 adults + an extra bed (1 adult or 2 kids)");
    expect(overCapacity(2, 0, { maxAdults: 1 })).toBeNull();
    expect(overCapacity(3, 0, { maxAdults: 1 })).toBe("3 adults — room sleeps 1 adult + an extra bed (1 adult or 2 kids)");
    expect(overCapacity(3, 0, {})).toBeNull();
    expect(overCapacity(9, 9, null)).toBeNull();
  });
});
