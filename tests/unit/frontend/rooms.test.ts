import { describe, expect, it } from "vitest";
import { findRoom, floorLabel, hotelChoices, resortHotelName, roomCounts, roomPlan, searchRooms, unroomedParties, type PlanGuest } from "@/lib/rooms";
import type { Room, RoomWithGuests } from "@/lib/types";
import uiJson from "../../../content/ui.json";

const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null, ...over });
const guest = (id: string, firstName: string, lastName: string, partyName: string | null, roomLabel: string | null, over: Partial<PlanGuest> = {}): PlanGuest => ({
  id,
  firstName,
  lastName,
  partyName,
  accommodation: { room: roomLabel, hotelName: "Fortune Beach Resort", stayingOnProperty: true },
  ...over,
});

describe("floorLabel", () => {
  it("says ground floor has no stairs, upper floors are reached by stairs; unknown → null", () => {
    const copy = uiJson.accommodation;
    expect(floorLabel(0, copy)).toBe("Ground floor — no stairs");
    expect(floorLabel(1, copy)).toBe("First floor — reached by stairs");
    expect(floorLabel(2, copy)).toBe("Floor 2 — reached by stairs");
    expect(floorLabel(null, copy)).toBeNull();
  });
});

describe("findRoom", () => {
  it("matches the label ignoring case and spaces; unknown / empty → null", () => {
    const rooms = [room("7"), room("A 1")];
    expect(findRoom(rooms, " 7 ")?.label).toBe("7");
    expect(findRoom(rooms, "a1")?.label).toBe("A 1");
    expect(findRoom(rooms, "99")).toBeNull();
    expect(findRoom(rooms, null)).toBeNull();
  });
});

describe("roomPlan", () => {
  const ram = guest("1", "Ram", "S", "Ram's family", "1");
  const divya = guest("2", "Divya", "S", "Ram's family", "1");
  const kid = guest("3", "Tara", "S", "Ram's family", "1", { kid: true });
  const sahana = guest("4", "Sahana", "Naresh", "Naresh", "2", { roomsWith: ["5"], floorNeed: "first" });
  const madhuri = guest("5", "Madhuri", "Popuri", "Popuri", null);
  const all = [ram, divya, kid, sahana, madhuri];

  it("puts each guest in their room with head counts, needs, unmet needs and split rooms-with", () => {
    const plan = roomPlan([room("1"), room("2", { floor: 0 }), room("3")], all);
    expect(plan.map((r) => r.guests.map((g) => g.name))).toEqual([["Divya S", "Ram S", "Tara S"], ["Sahana Naresh"], []]);
    expect(plan[0]).toMatchObject({ adults: 2, kids: 1, extraBed: { needed: true, auto: true }, unmet: [] });
    expect(plan[2].extraBed).toEqual({ needed: false, auto: false });
    expect(plan[0].overCapacity).toBeUndefined();
    expect(plan[1].unmet).toEqual(["On the ground floor — Sahana Naresh needs the first floor"]);
    expect(plan[1].apart).toEqual(["Sahana Naresh rooms with Madhuri Popuri, who is not roomed yet"]);
    expect(plan[1].guests[0].needs).toBe("first floor (one flight up); rooms with Madhuri Popuri");
    expect(roomCounts(plan)).toEqual({ total: 3, ground: 1, first: 0, otherFloor: 2, assigned: 2, extraBedsNeeded: 1 });
  });

  it("the admin's tick overrides the automatic extra bed (also on an empty room); too many people are flagged", () => {
    const small = roomPlan([room("1", { maxAdults: 1 })], all);
    expect(small[0].overCapacity).toBe("2 adults, 1 kid — room sleeps 1 adult + an extra bed (1 adult or 2 kids)");
    const waived = roomPlan([room("1", { extraBedNeeded: false })], all);
    expect(waived[0]).toMatchObject({ unmet: [], extraBed: { needed: false, auto: true } });
    expect(roomCounts(waived)).toMatchObject({ extraBedsNeeded: 0 });
    const ticked = roomPlan([room("9", { extraBedNeeded: true })], all);
    expect(ticked[0]).toMatchObject({ guests: [], extraBed: { needed: true, auto: false } });
    expect(roomCounts(ticked)).toMatchObject({ extraBedsNeeded: 1 });
  });

  it("unroomedParties: guests with a stay but no room, by party, with rooms-with groups", () => {
    const anu = guest("6", "Anu", "Popuri", "Popuri", null, { roomsWith: ["5"] });
    const noStay = guest("7", "Day", "Guest", null, null, { accommodation: { room: null, hotelName: null, stayingOnProperty: false } });
    const parties = unroomedParties([...all, anu, noStay]);
    expect(parties).toHaveLength(1);
    expect(parties[0]).toMatchObject({ name: "Popuri", hotel: "Fortune Beach Resort", groups: [["5", "6"]] });
    expect(parties[0].guests.map((g) => g.name)).toEqual(["Madhuri Popuri", "Anu Popuri"]);
  });

  it("unroomedParties: a member who hasn't said where they're staying is listed with a party that has; 'not at a hotel' never", () => {
    const none = { room: null, hotelName: null, stayingOnProperty: false };
    const gopi = guest("g1", "Gopi", "Krishna", "Gks", null);
    const latha = guest("g2", "Latha", "Subbu", "gks", null, { accommodation: none });
    const away = guest("g3", "Away", "Subbu", "Gks", null, { accommodation: none, noHotel: true });
    const lone = guest("g4", "Lone", "Party", "Nobody stays", null, { accommodation: none });
    const parties = unroomedParties([latha, gopi, away, lone]);
    expect(parties).toHaveLength(1);
    expect(parties[0]).toMatchObject({ hotel: "Fortune Beach Resort" });
    expect(parties[0].guests.map((g) => g.name)).toEqual(["Latha Subbu", "Gopi Krishna"]);
  });
});

describe("resortHotelName", () => {
  it("is the most common hotel of guests staying at the resort, else the fallback", () => {
    expect(resortHotelName([guest("1", "A", "B", null, null)], "Resort")).toBe("Fortune Beach Resort");
    expect(resortHotelName([], "Resort")).toBe("Resort");
  });
});

describe("searchRooms", () => {
  const r = (label: string, extra: Partial<RoomWithGuests> = {}): RoomWithGuests => ({
    ...room(label, { floor: 0 }),
    guests: [],
    adults: 0,
    kids: 0,
    unmet: [],
    apart: [],
    extraBed: { needed: false, auto: false },
    ...extra,
  });
  const list = [
    r("1", { guests: [{ id: "1", name: "Ram Jagadeeswaran", partyName: "Ram's family", kid: false, needs: "" }, { id: "2", name: "Divya J", partyName: "Ram's family", kid: false, needs: "" }] }),
    r("2", { roomNumber: "114" }),
    r("12"),
  ];
  const labels = (q: string) => searchRooms(list, q).map((x) => x.label);
  it("matches label, hotel number, party and guests' names; all words must match", () => {
    expect(labels("")).toEqual(["1", "2", "12"]);
    expect(labels("room 2")).toEqual(["2"]);
    expect(labels("2")).toEqual(["2"]);
    expect(labels("114")).toEqual(["2"]);
    expect(labels("divya")).toEqual(["1"]);
    expect(labels("RAM'S")).toEqual(["1"]);
    expect(labels("jagadeeswaran")).toEqual(["1"]);
    expect(labels("divya 114")).toEqual([]);
  });
});

describe("hotelChoices (the room form's Hotel dropdown)", () => {
  it("puts the wedding resort first (as named in the Hotels tab) and the other hotels after it, sorted", () => {
    const resortNames = ["Fortune Beach Resort, ECR Chennai (ITC Group)", "Fortune Beach Resort, ECR Chennai"];
    expect(hotelChoices(["Umino Beach Resort", "fortune beach resort,  ECR Chennai", "The Palomar"], resortNames)).toEqual({
      resort: "fortune beach resort,  ECR Chennai",
      others: ["The Palomar", "Umino Beach Resort"],
    });
    expect(hotelChoices([], resortNames)).toEqual({ resort: "Fortune Beach Resort, ECR Chennai", others: [] });
  });
});
