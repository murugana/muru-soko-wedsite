import { describe, expect, it } from "vitest";
import { hasStay, ownStay, partyStay, stayTimeline, to24h, type StayGuest } from "@/lib/party-stay";
import type { PartyRoom } from "@/lib/types";

const RESORT = "Fortune Beach Resort";
const guest = (id: string, firstName: string, a: Partial<StayGuest["accommodation"]> = {}): StayGuest => ({
  id,
  firstName,
  lastName: "Iyer",
  accommodation: { hotelName: RESORT, stayingOnProperty: true, roomNumber: null, checkIn: "2026-12-08", checkOut: "2026-12-11", ...a },
});
const room = (r: Partial<PartyRoom>): PartyRoom => ({
  floorNeed: null,
  separateBeds: false,
  roomsWith: null,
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

const aparna = guest("a", "Aparna");
const vaisagh = guest("v", "Vaisagh");
const julieta = guest("j", "Julieta", { hotelName: "Palomar Inn", stayingOnProperty: false, roomNumber: "305", checkIn: "2026-12-09", checkOut: "2026-12-10" });

describe("own stay (prime)", () => {
  it("is the guest's own fields when the party has no rooms", () => {
    expect(ownStay(julieta, [], RESORT)).toEqual({ hotel: "Palomar Inn", roomNumber: "305", checkIn: "2026-12-09", checkOut: "2026-12-10", roomIndex: -1 });
    expect(ownStay(guest("x", "X", { hotelName: null }), [], RESORT).hotel).toBe(RESORT); // on the property, no hotel set
  });

  it("takes the guest's party room (number, hotel, dates) over their own fields; empty room fields fall back", () => {
    const rooms = [room({ roomNumber: "12", occupants: "Aparna, Vaisagh" }), room({ roomNumber: "7", occupants: "Julieta", hotelName: "Palomar Inn", checkOut: "2026-12-12" })];
    expect(ownStay(aparna, rooms, RESORT)).toEqual({ hotel: RESORT, roomNumber: "12", checkIn: "2026-12-08", checkOut: "2026-12-11", roomIndex: 0 });
    expect(ownStay(guest("j", "Julieta"), rooms, RESORT)).toMatchObject({ hotel: "Palomar Inn", roomNumber: "7", checkOut: "2026-12-12", roomIndex: 1 });
  });
});

describe("party stay (everyone else, grouped by hotel, own hotel first)", () => {
  it("no party rooms: other members by their own hotel, with room and dates", () => {
    const groups = partyStay(aparna, [], [aparna, vaisagh, julieta], RESORT);
    expect(groups.map((g) => g.hotel)).toEqual([RESORT, "Palomar Inn"]);
    expect(groups[0].entries).toEqual([{ kind: "member", guestId: "v", name: "Vaisagh Iyer", roomNumber: null, checkIn: "2026-12-08", checkOut: "2026-12-11" }]);
    expect(groups[1].entries).toMatchObject([{ kind: "member", name: "Julieta Iyer", roomNumber: "305" }]);
  });

  it("Julieta (alone at her hotel, shown in her own stay card) sees the rest of her party at the resort", () => {
    const groups = partyStay(julieta, [], [aparna, vaisagh, julieta], RESORT);
    expect(groups.map((g) => g.hotel)).toEqual([RESORT]);
    expect(groups[0].entries.map((e) => (e.kind === "member" ? e.name : ""))).toEqual(["Aparna Iyer", "Vaisagh Iyer"]);
  });

  it("party rooms: every room (own marked), members not in any room listed on their own; rooms in other hotels grouped there", () => {
    const rooms = [room({ roomNumber: "12", occupants: "Aparna, Vaisagh" }), room({ roomNumber: "7", occupants: "Kids", hotelName: "Palomar Inn" })];
    const groups = partyStay(aparna, rooms, [aparna, vaisagh, julieta], RESORT);
    expect(groups.map((g) => g.hotel)).toEqual([RESORT, "Palomar Inn"]);
    expect(groups[0].entries).toMatchObject([{ kind: "room", index: 0, own: true }]); // Vaisagh is in room 12: not repeated
    expect(groups[1].entries).toMatchObject([{ kind: "room", index: 1, own: false }, { kind: "member", name: "Julieta Iyer" }]);
  });

  it("a guest alone in their party has nothing else to show", () => {
    expect(partyStay(aparna, [], [aparna], RESORT)).toEqual([]);
  });
});

describe("timeline check-in / check-out", () => {
  it("reads 12- and 24-hour times", () => {
    expect(["2:00 PM", "2 pm", "11:00 AM", "12:00 AM", "12:30 PM", "14:00", "nope"].map(to24h)).toEqual(["14:00", "14:00", "11:00", "00:00", "12:30", "14:00", null]);
  });

  it("puts the guest's own dates at the hotel times in IST; nothing without a date", () => {
    const own = ownStay(aparna, [room({ roomNumber: "12", occupants: "Aparna" })], RESORT);
    const items = stayTimeline(own, { timeZone: "Asia/Kolkata", checkInTime: "2:00 PM", checkOutTime: "11:00 AM" });
    expect(items).toEqual([
      { id: "stay-check-in", kind: "check-in", startsAt: "2026-12-08T08:30:00.000Z", hotel: RESORT, roomNumber: "12" },
      { id: "stay-check-out", kind: "check-out", startsAt: "2026-12-11T05:30:00.000Z", hotel: RESORT, roomNumber: "12" },
    ]);
    expect(stayTimeline({ ...own, checkIn: null, checkOut: "bad" }, { timeZone: "Asia/Kolkata" })).toEqual([]);
    expect(stayTimeline({ ...own, checkOut: null }, { timeZone: "Asia/Kolkata" })[0].startsAt).toBe("2026-12-08T06:30:00.000Z"); // noon by default
  });

  it("nothing for a guest with no stay (no hotel, no room), even with dates set", () => {
    const none = { hotel: null, roomNumber: null, checkIn: "2026-12-09", checkOut: "2026-12-11", roomIndex: -1 };
    expect(hasStay(none)).toBe(false);
    expect(stayTimeline(none, { timeZone: "Asia/Kolkata" })).toEqual([]);
    expect(hasStay({ ...none, roomNumber: "12" })).toBe(true);
    expect(hasStay({ ...none, roomIndex: 0 })).toBe(true);
    expect(stayTimeline({ ...none, hotel: RESORT }, { timeZone: "Asia/Kolkata" })).toHaveLength(2);
  });
});
