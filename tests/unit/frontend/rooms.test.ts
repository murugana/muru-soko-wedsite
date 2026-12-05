import { describe, expect, it } from "vitest";
import { EMPTY_ROOM, linkPartyRooms } from "@/lib/party-rooms";
import { effectiveRoom, floorLabel, roomCounts, roomsWithParties, searchRooms } from "@/lib/rooms";
import type { Room, RoomWithParties } from "@/lib/types";
import uiJson from "../../../content/ui.json";

const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBeds: 0, roomNumber: null, notes: null, ...over });

describe("floorLabel", () => {
  it("says ground floor has no stairs, upper floors are reached by stairs; unknown → null", () => {
    const copy = uiJson.accommodation;
    expect(floorLabel(0, copy)).toBe("Ground floor — no stairs");
    expect(floorLabel(1, copy)).toBe("First floor — reached by stairs");
    expect(floorLabel(2, copy)).toBe("Floor 2 — reached by stairs");
    expect(floorLabel(null, copy)).toBeNull();
  });
});

describe("effectiveRoom", () => {
  it("takes the room-list room's hotel number and hotel; unassigned / unknown labels stay as they are", () => {
    const inv = { "7": room("7", { roomNumber: "114", floor: 1 }) };
    expect(effectiveRoom({ ...EMPTY_ROOM, roomNumber: "old", room: "7" }, inv)).toMatchObject({ roomNumber: "114", listed: { floor: 1 } });
    expect(effectiveRoom({ ...EMPTY_ROOM, roomNumber: "214" }, inv)).toMatchObject({ roomNumber: "214", listed: null });
    expect(effectiveRoom({ ...EMPTY_ROOM, room: "99" }, inv).listed).toBeNull();
  });
});

describe("room list links", () => {
  const parties = { a: { name: "A", hotelName: null }, b: { name: "B", hotelName: null } };
  it("links parties assigned to the same room-list room, with or without a hotel number", () => {
    const linked = linkPartyRooms({ a: [{ ...EMPTY_ROOM, occupants: "Ann", people: 2, room: "7" }], b: [{ ...EMPTY_ROOM, occupants: "Bo", people: 1, room: "7" }] }, parties, [], { "7": room("7") });
    expect(linked.list).toHaveLength(1);
    expect(linked.list[0]).toMatchObject({ room: "7", roomNumber: null, people: 3 });
    expect(linked.shares.a[0]).toEqual([expect.objectContaining({ partyName: "B" })]);

    const rooms = roomsWithParties([room("7", { floor: 0 }), room("8", { floor: 1 }), room("9")], linked.list);
    expect(rooms[0].entries).toHaveLength(2);
    expect(roomCounts(rooms)).toEqual({ total: 3, ground: 1, first: 1, otherFloor: 1, assigned: 1 });
  });
});

describe("searchRooms", () => {
  const room = (label: string, extra: Partial<RoomWithParties> = {}): RoomWithParties => ({
    label, hotelName: null, floor: 0, bedType: null, extraBeds: 0, roomNumber: null, notes: null, entries: [], people: 0, ...extra,
  });
  const list = [
    room("1", { entries: [{ partyKey: "ram's family", partyName: "Ram's family", roomIndex: 0, occupants: "Ram, Divya, 2 kids", people: 4, extraBed: true, floorNeed: null, separateBeds: false, roomsWith: null, unmet: [] }], people: 4 }),
    room("2", { roomNumber: "114" }),
    room("12"),
  ];
  const labels = (q: string, members = {}) => searchRooms(list, q, members).map((r) => r.label);
  it("matches label, hotel number, party, occupants and guests' names; all words must match", () => {
    expect(labels("")).toEqual(["1", "2", "12"]);
    expect(labels("room 2")).toEqual(["2"]);
    expect(labels("2")).toEqual(["2"]);
    expect(labels("kids")).toEqual(["1"]);
    expect(labels("114")).toEqual(["2"]);
    expect(labels("divya")).toEqual(["1"]);
    expect(labels("RAM'S")).toEqual(["1"]);
    expect(labels("jagadeeswaran", { "ram's family": ["Ram Jagadeeswaran"] })).toEqual(["1"]);
    expect(labels("divya 114")).toEqual([]);
  });
});
