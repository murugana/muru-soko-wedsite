import { describe, expect, it } from "vitest";
import { buildDirectory, filterDirectory, groupDirectory } from "@/lib/guest-directory";
import { EMPTY_ROOM, linkPartyRooms, partyInfoFrom } from "@/lib/party-rooms";
import type { GuestRecord, PartyRoom, Room } from "@/lib/types";

const RESORT = ["Fortune Beach Resort, ECR Chennai", "Fortune Beach Resort"];

let n = 0;
function guest(firstName: string, lastName: string, over: Partial<GuestRecord> = {}, acc: Partial<GuestRecord["accommodation"]> = {}): GuestRecord {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    firstName,
    lastName,
    role: "guest",
    invitations: [],
    partyName: null,
    partySize: null,
    partyAdults: null,
    partyKids: null,
    accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null, ...acc },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+1 555 000 0000",
    createdAt: "2026-11-01T00:00:00.000Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
    ...over,
  };
}
const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBeds: 0, maxAdults: 2, maxKids: 2, roomNumber: null, notes: null, ...over });

function directory(guests: GuestRecord[], partyRooms: Record<string, PartyRoom[]>, rooms: Room[]) {
  const inventory = Object.fromEntries(rooms.map((r) => [r.label, r]));
  const links = linkPartyRooms(partyRooms, partyInfoFrom(guests.map((g) => ({ partyName: g.partyName, hotelName: g.accommodation.hotelName }))), RESORT, inventory);
  return buildDirectory({ guests, partyRooms, shares: links.shares, rooms, resortNames: RESORT, resortLabel: "Fortune Beach Resort", timeZone: "Asia/Kolkata" });
}

describe("guest directory", () => {
  const ram = guest("Ram", "Sharma", { partyName: "The Sharma family" });
  const priya = guest("Priya", "Sharma", { partyName: "the  sharma FAMILY" });
  const raghavan = guest("Raghavan", "Sharma", { partyName: "The Sharma family" });
  const karthik = guest("Karthik", "Iyer", { partyName: "The Iyers" });
  const solo = guest("Sam", "Solo", {}, { hotelName: "Partner Inn", roomNumber: "12", roommates: "Alex", extraBed: true });
  const nobody = guest("Nia", "Nobody");
  const partyRooms: Record<string, PartyRoom[]> = {
    "the sharma family": [
      { ...EMPTY_ROOM, occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true, room: "7" },
      { ...EMPTY_ROOM, occupants: "Raghavan & Lakshmi", people: 2, room: "3" },
    ],
    "the iyers": [{ ...EMPTY_ROOM, occupants: "Karthik", people: 1, room: "3" }],
  };
  const rooms = [room("3", { floor: 0, roomNumber: "103" }), room("7", { floor: 1, roomNumber: "214" })];
  const rows = directory([ram, priya, raghavan, karthik, solo, nobody], partyRooms, rooms);
  const row = (g: GuestRecord) => rows.find((r) => r.guestId === g.id)!;

  it("puts each guest in their party room (by first name) with floor, extra bed and the hotel's number", () => {
    expect(row(ram)).toMatchObject({ partyName: "The Sharma family", roomLabel: "7", roomNumber: "214", roomText: "Room 7 · hotel no. 214", floor: 1, extraBed: true, shared: false, hotel: "Fortune Beach Resort" });
    expect(row(priya)).toMatchObject({ roomLabel: "7", partyName: "The Sharma family" });
    expect(row(raghavan)).toMatchObject({ roomLabel: "3", floor: 0, extraBed: false });
  });

  it("marks a room shared with another party, on both sides", () => {
    expect(row(raghavan)).toMatchObject({ shared: true, sharedWith: "Karthik (The Iyers)" });
    expect(row(karthik)).toMatchObject({ shared: true, sharedWith: "Raghavan & Lakshmi (The Sharma family)", roomLabel: "3" });
  });

  it("falls back to the guest's own room fields when the party has no rooms", () => {
    expect(row(solo)).toMatchObject({ roomText: "Room 12", hotel: "Partner Inn", extraBed: true, shared: true, sharedWith: "Alex", floor: null, partyName: null });
    expect(row(nobody)).toMatchObject({ roomText: null, roomGroup: null, extraBed: false, shared: false });
  });

  it("finds the floor of a guest's own room number on the room list (same hotel)", () => {
    const g = guest("Ola", "Own", {}, { roomNumber: "214" });
    expect(directory([g], {}, rooms)[0]).toMatchObject({ roomLabel: "7", floor: 1 });
    const other = guest("Ola", "Other", {}, { roomNumber: "214", hotelName: "Partner Inn" });
    expect(directory([other], {}, rooms)[0]).toMatchObject({ roomLabel: null, floor: null });
  });

  it("notes the party's rooms when a guest can't be matched to one", () => {
    const anon = guest("Zed", "Sharma", { partyName: "The Sharma family" });
    const r = directory([ram, anon], partyRooms, rooms).find((x) => x.guestId === anon.id)!;
    expect(r).toMatchObject({ roomText: null, partyRoomsNote: "Party rooms: Room 7, Room 3", extraBed: null });
  });

  it("searches every field, all words", () => {
    const names = (q: string) => filterDirectory(rows, q).map((r) => r.name).sort();
    // Karthik matches too: he shares a room with the Sharmas ("shared with" is searchable).
    expect(names("sharma")).toEqual(["Karthik Iyer", "Priya Sharma", "Raghavan Sharma", "Ram Sharma"]);
    expect(names("first floor")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("partner")).toEqual(["Sam Solo"]);
    expect(names("214")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("shared iyers")).toEqual(["Karthik Iyer", "Raghavan Sharma"]);
    expect(names("extra bed sharma")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("")).toHaveLength(6);
  });

  it("groups by party, by room (resort rooms in order, other hotels, then no room) and by hotel (resort first)", () => {
    expect(groupDirectory(rows, "party").map((g) => [g.title, g.rows.length])).toEqual([
      ["The Iyers", 1],
      ["The Sharma family", 3],
      ["No party name", 2],
    ]);
    const byRoom = groupDirectory(rows, "room");
    expect(byRoom.map((g) => g.title)).toEqual(["Room 3 · hotel no. 103", "Room 7 · hotel no. 214", "Room 12 · Partner Inn", "No room yet"]);
    expect(byRoom[0].rows.map((r) => r.name)).toEqual(["Karthik Iyer", "Raghavan Sharma"]);
    expect(groupDirectory(rows, "hotel").map((g) => [g.title, g.rows.length])).toEqual([
      ["Fortune Beach Resort", 5],
      ["Partner Inn", 1],
    ]);
  });
});

describe("guest directory search words", () => {
  it('"shared" and "extra bed" never match the guests who don\'t have them', () => {
    const a = guest("Ann", "Alone", {}, { roomNumber: "5" });
    const b = guest("Bea", "Both", {}, { roomNumber: "6", roommates: "Cy", extraBed: true });
    const rows = directory([a, b], {}, []);
    expect(filterDirectory(rows, "shared").map((r) => r.name)).toEqual(["Bea Both"]);
    expect(filterDirectory(rows, "extra bed").map((r) => r.name)).toEqual(["Bea Both"]);
    expect(filterDirectory(rows, "private").map((r) => r.name)).toEqual(["Ann Alone"]);
  });
});

describe("guest directory arrivals", () => {
  const flight = (flightNumber: string, arrivalAt: string, updatedAt = "2026-12-01T00:00:00.000Z") => ({ flightNumber, arrivalAt, updatedAt });
  // 03:05 and 03:50 IST on Dec 8 share the 3 AM hour; 21:30 UTC Dec 7 = 03:00 IST Dec 8 too; 14:10 IST is later.
  const a1 = guest("Asha", "Rao", { partyName: "The Raos", arrival: flight("EK 544", "2026-12-07T21:35:00.000Z") });
  const a2 = guest("Arun", "Rao", { partyName: "the raos" });
  const b = guest("Bina", "Das", { arrival: flight("AI 101", "2026-12-07T22:20:00.000Z") });
  const c = guest("Chitra", "Iyer", { arrival: flight("6E 22", "2026-12-08T08:40:00.000Z") });
  const d = guest("Dev", "Nair", { arrivalSelfArranged: true });
  const e = guest("Esha", "Menon");
  const rows = directory([c, e, d, b, a2, a1], {}, []);
  const row = (g: GuestRecord) => rows.find((r) => r.guestId === g.id)!;

  it("shows each guest's arrival in IST, covered by the party (with who entered it)", () => {
    expect(row(a1)).toMatchObject({ arrivalStatus: "flight", arrivalFlight: "EK 544", arrivalText: "EK 544 · Tue, Dec 8, 3:05 AM IST", arrivalBy: null, arrivalHour: "2026-12-08T03" });
    expect(row(a2)).toMatchObject({ arrivalStatus: "flight", arrivalText: "EK 544 · Tue, Dec 8, 3:05 AM IST", arrivalBy: "Asha Rao" });
    expect(row(c)).toMatchObject({ arrivalHour: "2026-12-08T14", arrivalHourTitle: "Tue, Dec 8 · 2 PM – 3 PM IST" });
    expect(row(d)).toMatchObject({ arrivalStatus: "self", arrivalText: "Making their own way", arrivalHour: null });
    expect(row(e)).toMatchObject({ arrivalStatus: "missing", arrivalText: "Not entered yet" });
  });

  it("groups by landing day + hour (earliest first), then own way, then not entered", () => {
    const groups = groupDirectory(rows, "arrival");
    expect(groups.map((g) => g.title)).toEqual(["Tue, Dec 8 · 3 AM – 4 AM IST", "Tue, Dec 8 · 2 PM – 3 PM IST", "Making their own way", "Arrival not entered yet"]);
    // Within the hour: by landing time, then party, then name.
    expect(groups[0].rows.map((r) => r.name)).toEqual(["Arun Rao", "Asha Rao", "Bina Das"]);
  });

  it("finds guests by flight number and arrival words", () => {
    expect(filterDirectory(rows, "ek 544").map((r) => r.name).sort()).toEqual(["Arun Rao", "Asha Rao"]);
    expect(filterDirectory(rows, "own way").map((r) => r.name)).toEqual(["Dev Nair"]);
    expect(filterDirectory(rows, "not entered").map((r) => r.name)).toEqual(["Esha Menon"]);
  });
});
