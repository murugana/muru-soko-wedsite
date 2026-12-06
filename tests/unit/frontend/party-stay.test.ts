import { describe, expect, it } from "vitest";
import { hasStay, mateText, ownStay, partyStay, roomMates, stayTimeline, to24h, type StayGuest } from "@/lib/party-stay";
import type { Room } from "@/lib/types";

const RESORT = "Fortune Beach Resort";
const guest = (id: string, firstName: string, a: Partial<StayGuest["accommodation"]> = {}, over: Partial<StayGuest> = {}): StayGuest => ({
  id,
  firstName,
  lastName: "Iyer",
  partyName: "The Iyers",
  accommodation: { hotelName: RESORT, stayingOnProperty: true, room: null, checkIn: "2026-12-08", checkOut: "2026-12-11", ...a },
  ...over,
});
const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null, ...over });
const ROOMS = [room("12", { roomNumber: "112", floor: 1 }), room("7", { hotelName: "Palomar Inn", roomNumber: "305" })];

const aparna = guest("a", "Aparna", { room: "12" });
const vaisagh = guest("v", "Vaisagh", { room: "12" });
const julieta = guest("j", "Julieta", { hotelName: "Palomar Inn", stayingOnProperty: false, checkIn: "2026-12-09", checkOut: "2026-12-10" });
const madhuri = { ...guest("m", "Madhuri", { room: "12" }), lastName: "Popuri", partyName: "Popuri" };

describe("own stay (prime)", () => {
  it("is the room's hotel, hotel number and room; without a room the guest's own hotel", () => {
    expect(ownStay(aparna, ROOMS, RESORT)).toEqual({ hotel: RESORT, roomNumber: "112", room: ROOMS[0], extraBed: false, checkIn: "2026-12-08", checkOut: "2026-12-11" });
    expect(ownStay(guest("k", "Kid", { room: "7" }), ROOMS, RESORT)).toMatchObject({ hotel: "Palomar Inn", roomNumber: "305" });
    // The room's extra bed: the admin's tick, else a 3rd adult or any kid in it (counted from everyone).
    expect(ownStay(aparna, [room("12", { extraBedNeeded: true })], RESORT).extraBed).toBe(true);
    const kidInRoom = guest("k2", "Kiddo", { room: "12" });
    expect(ownStay(aparna, [room("12")], RESORT, [aparna, { ...kidInRoom, kid: true }]).extraBed).toBe(true);
    expect(ownStay(aparna, [room("12")], RESORT, [aparna, kidInRoom]).extraBed).toBe(false);
    expect(ownStay(julieta, ROOMS, RESORT)).toEqual({ hotel: "Palomar Inn", roomNumber: null, room: null, extraBed: false, checkIn: "2026-12-09", checkOut: "2026-12-10" });
    expect(ownStay(guest("x", "X", { hotelName: null }), [], RESORT).hotel).toBe(RESORT); // on the property, no hotel set
  });

  it("sharing with: the other guests in the room, any party", () => {
    const mates = roomMates(aparna, [aparna, vaisagh, julieta, madhuri]);
    expect(mateText(mates)).toBe("Madhuri Popuri (Popuri); Vaisagh Iyer (The Iyers)");
    expect(roomMates(julieta, [aparna, julieta])).toEqual([]);
  });
});

describe("party stay (grouped by hotel, own hotel first)", () => {
  it("rooms with the party's members (own marked) and others sharing; members without a room listed on their own", () => {
    const kid = guest("t", "Tara", { room: "7" }, { kid: true });
    const groups = partyStay(aparna, [aparna, vaisagh, julieta, kid], [aparna, vaisagh, julieta, kid, madhuri], ROOMS, RESORT);
    expect(groups.map((g) => g.hotel)).toEqual([RESORT, "Palomar Inn"]);
    expect(groups[0].entries).toMatchObject([{ kind: "room", own: true, occupants: "Aparna Iyer, Vaisagh Iyer", others: [{ name: "Madhuri Popuri", partyName: "Popuri" }], adults: 3, kids: 0 }]);
    expect(groups[1].entries).toMatchObject([
      { kind: "room", own: false, occupants: "Tara Iyer", adults: 0, kids: 1 },
      { kind: "member", guestId: "j", name: "Julieta Iyer", checkIn: "2026-12-09" },
    ]);
  });

  it("a guest alone in their party has nothing else to show", () => {
    expect(partyStay(julieta, [julieta], [julieta], ROOMS, RESORT)).toEqual([]);
  });
});

describe("timeline check-in / check-out", () => {
  it("reads 12- and 24-hour times", () => {
    expect(["2:00 PM", "2 pm", "11:00 AM", "12:00 AM", "12:30 PM", "14:00", "nope"].map(to24h)).toEqual(["14:00", "14:00", "11:00", "00:00", "12:30", "14:00", null]);
  });

  it("puts the guest's own dates at the hotel times in IST; nothing without a date", () => {
    const own = ownStay(aparna, [room("12", { roomNumber: "12" })], RESORT);
    const items = stayTimeline(own, { timeZone: "Asia/Kolkata", checkInTime: "2:00 PM", checkOutTime: "11:00 AM" });
    expect(items).toEqual([
      { id: "stay-check-in", kind: "check-in", startsAt: "2026-12-08T08:30:00.000Z", hotel: RESORT, roomNumber: "12" },
      { id: "stay-check-out", kind: "check-out", startsAt: "2026-12-11T05:30:00.000Z", hotel: RESORT, roomNumber: "12" },
    ]);
    expect(stayTimeline({ ...own, checkIn: null, checkOut: "bad" }, { timeZone: "Asia/Kolkata" })).toEqual([]);
    expect(stayTimeline({ ...own, checkOut: null }, { timeZone: "Asia/Kolkata" })[0].startsAt).toBe("2026-12-08T06:30:00.000Z"); // noon by default
  });

  it("nothing for a guest with no stay (no hotel, no room), even with dates set", () => {
    const none = { hotel: null, roomNumber: null, room: null, extraBed: false, checkIn: "2026-12-09", checkOut: "2026-12-11" };
    expect(hasStay(none)).toBe(false);
    expect(stayTimeline(none, { timeZone: "Asia/Kolkata" })).toEqual([]);
    expect(hasStay({ ...none, roomNumber: "12" })).toBe(true);
    expect(hasStay({ ...none, room: room("3") })).toBe(true);
    expect(stayTimeline({ ...none, hotel: RESORT }, { timeZone: "Asia/Kolkata" })).toHaveLength(2);
  });
});
