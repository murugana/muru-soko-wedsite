import { describe, expect, it } from "vitest";
import {
  roomNeedsText,
  roomsWithPairs,
  unmetNeeds,
  partiesWithoutRooms,
  diffRooms,
  EMPTY_ROOM,
  EMPTY_ROOM_FORM,
  fill,
  formToRooms,
  hotelKey,
  linkPartyRooms,
  ownRoomIndex,
  partyInfoFrom,
  roomNumberKey,
  roomSummary,
  shareText,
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

describe("shared rooms (linking rooms across parties)", () => {
  const RESORT = ["Fortune Beach Resort, ECR Chennai (ITC Group)", "Fortune Beach Resort, ECR Chennai"];
  const parties = {
    "swaminathan family": { name: "Swaminathan family", hotelName: null },
    "the karthiks": { name: "The Karthiks", hotelName: null },
    "the iyers": { name: "The Iyers", hotelName: "Partner Hotel" },
  };
  const ids = (shares: { partyKey: string; roomIndex: number }[]) => shares.map((s) => `${s.partyKey}#${s.roomIndex}`);

  it("roomNumberKey ignores case and spaces; blank → null", () => {
    expect(roomNumberKey(" 2 14a ")).toBe("214a");
    expect(roomNumberKey("214A")).toBe("214a");
    expect(roomNumberKey("   ")).toBeNull();
    expect(roomNumberKey(null)).toBeNull();
  });
  it("hotelKey: no hotel and the resort's names are the same hotel", () => {
    expect(hotelKey(null, RESORT)).toBe("");
    expect(hotelKey(" fortune beach resort,  ECR chennai ", RESORT)).toBe("");
    expect(hotelKey("Partner  Hotel", RESORT)).toBe("partner hotel");
  });
  it("partyInfoFrom: most common spelling and hotel per party", () => {
    expect(
      partyInfoFrom([
        { partyName: "The Iyers", hotelName: "Partner Hotel" },
        { partyName: "the  iyers", hotelName: null },
        { partyName: "The Iyers", hotelName: "Partner Hotel" },
        { partyName: null, hotelName: "X" },
      ]),
    ).toEqual({ "the iyers": { name: "The Iyers", hotelName: "Partner Hotel" } });
  });

  it("the same number at the same hotel links (case / space-insensitive); each side sees the other", () => {
    const { shares, list } = linkPartyRooms(
      {
        "swaminathan family": [room({ roomNumber: "212", occupants: "Parents", people: 2 }), room({ roomNumber: "214A", occupants: "Swaminathan", people: 1 })],
        "the karthiks": [room({ roomNumber: " 214 a", occupants: "Karthik", people: 1, extraBed: true })],
      },
      parties,
      RESORT,
    );
    expect(shares["swaminathan family"][0]).toEqual([]);
    expect(shares["swaminathan family"][1]).toEqual([{ partyKey: "the karthiks", partyName: "The Karthiks", roomIndex: 0, occupants: "Karthik", people: 1 }]);
    expect(ids(shares["the karthiks"][0])).toEqual(["swaminathan family#1"]);
    expect(shareText(shares["the karthiks"][0])).toBe("Swaminathan (Swaminathan family)");
    expect(list.map((l) => [l.roomNumber, l.entries.length, l.people])).toEqual([
      ["212", 1, 2],
      ["214A", 2, 2],
    ]);
    expect(list[1].entries[1]).toMatchObject({ partyName: "The Karthiks", extraBed: true });
  });

  it("a different hotel doesn't link; the party's hotel counts; the resort's name = no hotel", () => {
    const { shares } = linkPartyRooms(
      {
        "swaminathan family": [room({ roomNumber: "214" }), room({ roomNumber: "300", hotelName: "Fortune Beach Resort, ECR Chennai" })],
        "the karthiks": [room({ roomNumber: "214", hotelName: "Partner Hotel" }), room({ roomNumber: "300" })],
        "the iyers": [room({ roomNumber: "214" })], // at Partner Hotel (the party's hotel)
      },
      parties,
      RESORT,
    );
    expect(shares["swaminathan family"][0]).toEqual([]);
    expect(ids(shares["the karthiks"][0])).toEqual(["the iyers#0"]);
    expect(ids(shares["swaminathan family"][1])).toEqual(["the karthiks#1"]);
  });

  it("blank room numbers never link, a party never shares with itself, unknown (renamed) parties are left out", () => {
    const { shares, list } = linkPartyRooms(
      {
        "swaminathan family": [room({ occupants: "A" }), room({ roomNumber: "5" }), room({ roomNumber: "5" })],
        "the karthiks": [room({ occupants: "B" })],
        "renamed party": [room({ roomNumber: "5" })],
      },
      parties,
      RESORT,
    );
    expect(shares["swaminathan family"]).toEqual([[], [], []]);
    expect(shares["the karthiks"]).toEqual([[]]);
    expect(shares["renamed party"]).toBeUndefined();
    expect(list.map((l) => [l.roomNumber, l.entries.map((e) => e.partyName)])).toEqual([
      ["5", ["Swaminathan family", "Swaminathan family"]],
      [null, ["Swaminathan family"]],
      [null, ["The Karthiks"]],
    ]);
  });

  it("room list: the resort first in natural room-number order, other hotels after; three parties in one room", () => {
    const { list, shares } = linkPartyRooms(
      {
        "swaminathan family": [room({ roomNumber: "10" }), room({ roomNumber: "9" })],
        "the karthiks": [room({ roomNumber: "10", occupants: "Karthik" }), room({ roomNumber: "1", hotelName: "Partner Hotel" })],
        "the iyers": [room({ roomNumber: "10", hotelName: "Fortune Beach Resort, ECR Chennai", occupants: "Ravi" })],
      },
      parties,
      RESORT,
    );
    expect(list.map((l) => [l.roomNumber, l.hotelName])).toEqual([
      ["9", null],
      ["10", null],
      ["1", "Partner Hotel"],
    ]);
    expect(shareText(shares["swaminathan family"][0])).toBe("Ravi (The Iyers); Karthik (The Karthiks)");
  });
});

describe("parties without rooms (admin Room list)", () => {
  const acc = (o: Partial<{ hotelName: string | null; stayingOnProperty: boolean; roomNumber: string | null }> = {}) => ({ hotelName: null, stayingOnProperty: false, roomNumber: null, ...o });
  const g = (id: string, first: string, last: string, partyName: string | null, a = acc(), partySize: number | null = null) => ({ id, firstName: first, lastName: last, partyName, partySize, accommodation: a });

  it("lists parties with a stay and no party rooms; skips roomed parties and guests with no stay", () => {
    const guests = [
      g("1", "Ram", "J", "Ram J", acc({ hotelName: "Resort", stayingOnProperty: true }), 5),
      g("2", "Gautam", "Rao", "Gautam Rao", acc({ hotelName: "Resort", stayingOnProperty: true }), 3),
      g("3", "Arathi", "Rao", "gautam  rao", acc({ hotelName: "Resort", stayingOnProperty: true, roomNumber: "12" })),
      g("4", "Rahul", "V", null), // no stay
      g("5", "Solo", "Guest", null, acc({ stayingOnProperty: true })),
      g("6", "Ana", "Palomar", "Ana P", acc({ hotelName: "The Palomar" })),
    ];
    const out = partiesWithoutRooms(guests, { "ram j": [{}] });
    expect(out).toEqual([
      { key: "guest:5", name: "Solo Guest", hotel: "At the resort", people: 1, members: ["Solo Guest"] },
      { key: "gautam rao", name: "Gautam Rao", hotel: "Resort", people: 3, members: ["Gautam Rao", "Arathi Rao (room 12)"] },
      { key: "ana p", name: "Ana P", hotel: "The Palomar", people: 1, members: ["Ana Palomar"] },
    ]);
  });
});

describe("room needs and 'rooms with'", () => {
  const parties = {
    "sahana naresh": { name: "Sahana Naresh", hotelName: null },
    "madhuri popuri": { name: "Madhuri Popuri", hotelName: null },
    "the iyers": { name: "The Iyers", hotelName: null },
  };
  const inv = { "7": { roomNumber: null, hotelName: null, floor: 2, bedType: "king" as const }, "3": { roomNumber: null, hotelName: null, floor: 1, bedType: "twin" as const } };

  it("describes needs and flags what a room-list room doesn't meet", () => {
    expect(roomNeedsText({ floorNeed: "first", separateBeds: true, roomsWith: "Madhuri Popuri" })).toBe("needs first floor (one flight up) + separate beds · rooms with Madhuri Popuri");
    expect(roomNeedsText({ floorNeed: null, separateBeds: false, roomsWith: null })).toBe("");
    expect(unmetNeeds({ floorNeed: "first", separateBeds: true }, inv["7"])).toEqual(["on floor 2, needs the first floor", "king bed, needs separate beds"]);
    expect(unmetNeeds({ floorNeed: "ground", separateBeds: false }, { floor: 1, bedType: null })).toEqual(["on the first floor, needs the ground floor"]);
    expect(unmetNeeds({ floorNeed: "first", separateBeds: true }, inv["3"])).toEqual([]);
    expect(unmetNeeds({ floorNeed: "first", separateBeds: true }, { floor: null, bedType: null })).toEqual([]); // unknown → not flagged
    expect(roomSummary(room({ occupants: "Sahana", floorNeed: "first", separateBeds: true }))).toBe("Room to be assigned · Sahana · needs first floor (one flight up) + separate beds");
  });

  it("'rooms with' puts both parties' rooms on one line before any room is picked; either side naming the other is enough", () => {
    const { list, shares } = linkPartyRooms(
      { "sahana naresh": [room({ occupants: "Sahana", people: 1, roomsWith: "Madhuri Popuri", separateBeds: true })], "madhuri popuri": [room({ occupants: "Madhuri", people: 1 })] },
      parties,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ roomNumber: null, room: null, people: 2 });
    expect(list[0].entries.map((e) => e.partyName)).toEqual(["Madhuri Popuri", "Sahana Naresh"]);
    expect(shares["sahana naresh"][0].map((s) => s.partyName)).toEqual(["Madhuri Popuri"]);
    expect(shares["madhuri popuri"][0].map((s) => s.partyName)).toEqual(["Sahana Naresh"]);
  });

  it("a partner without a room joins the room the other side picked; unmet needs are flagged on that line", () => {
    const { list } = linkPartyRooms(
      {
        "sahana naresh": [room({ occupants: "Sahana", roomsWith: "madhuri  popuri", room: "7", floorNeed: "first" })],
        "madhuri popuri": [room({ occupants: "Madhuri", roomsWith: "Sahana Naresh" })],
      },
      parties,
      [],
      inv,
    );
    expect(list).toHaveLength(1);
    expect(list[0].room).toBe("7");
    const sahana = list[0].entries.find((e) => e.partyKey === "sahana naresh")!;
    expect(sahana.unmet).toEqual(["on floor 2, needs the first floor"]);
  });

  it("roomsWithPairs: the room naming this party back wins over a party's several rooms; no link when unclear", () => {
    const pairs = roomsWithPairs({
      "sahana naresh": [room({ roomsWith: "The Iyers" })],
      "the iyers": [room({}), room({ roomsWith: "Sahana Naresh" })],
      "madhuri popuri": [room({ roomsWith: "The Iyers" })], // the Iyers have 2 rooms, neither naming Madhuri
    });
    expect(pairs.get("sahana naresh#0")).toBe("the iyers#1");
    expect(pairs.get("the iyers#1")).toBe("sahana naresh#0");
    expect(pairs.has("madhuri popuri#0")).toBe(false);
  });
});
