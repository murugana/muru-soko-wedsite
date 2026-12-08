import { describe, expect, it } from "vitest";
import { buildDirectory, directoryTotals, extraBedLabel, transportLabel, transportText, filterDirectory, groupDirectory } from "@/lib/guest-directory";
import type { GuestRecord, Room } from "@/lib/types";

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
    accommodation: { hotelName: null, stayingOnProperty: true, room: null, checkIn: null, checkOut: null, notes: null, ...acc },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+1 555 000 0000",
    createdAt: "2026-11-01T00:00:00.000Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
    ...over,
  };
}
const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null, ...over });

function directory(guests: GuestRecord[], rooms: Room[]) {
  return buildDirectory({ guests, rooms, resortNames: RESORT, resortLabel: "Fortune Beach Resort", timeZone: "Asia/Kolkata" });
}

describe("guest directory", () => {
  const rooms = [room("3", { floor: 0, roomNumber: "103" }), room("7", { floor: 1, roomNumber: "214", extraBedNeeded: true }), room("12", { hotelName: "Partner Inn" })];
  const ram = guest("Ram", "Sharma", { partyName: "The Sharma family" }, { room: "7" });
  const priya = guest("Priya", "Sharma", { partyName: "the  sharma FAMILY" }, { room: "7" });
  const raghavan = guest("Raghavan", "Sharma", { partyName: "The Sharma family" }, { room: "3" });
  const karthik = guest("Karthik", "Iyer", { partyName: "The Iyers" }, { room: "3" });
  const solo = guest("Sam", "Solo", {}, { hotelName: "Partner Inn", stayingOnProperty: false, room: "12" });
  const nobody = guest("Nia", "Nobody");
  const rows = directory([ram, priya, raghavan, karthik, solo, nobody], rooms);
  const row = (g: GuestRecord) => rows.find((r) => r.guestId === g.id)!;

  it("puts each guest in their room with floor, extra bed and the hotel's number", () => {
    expect(row(ram)).toMatchObject({ partyName: "The Sharma family", roomLabel: "7", roomNumber: "214", roomText: "Room 7 · hotel no. 214", floor: 1, extraBed: true, hotel: "Fortune Beach Resort" });
    expect(row(priya)).toMatchObject({ roomLabel: "7", partyName: "The Sharma family" });
    expect(row(raghavan)).toMatchObject({ roomLabel: "3", floor: 0, extraBed: false });
  });

  it("extra bed = the room's bit: automatic for a 3rd adult or any kid, else the admin's tick; every guest in the room shows it", () => {
    const three = [guest("A", "One", {}, { room: "3" }), guest("B", "Two", {}, { room: "3" }), guest("C", "Three", {}, { room: "3" })];
    expect(directory(three, rooms).map((r) => r.extraBed)).toEqual([true, true, true]);
    expect(directory(three, [room("3", { extraBedNeeded: false })])[0].extraBed).toBe(false);
    expect(directory([guest("K", "Kid", { kid: true }, { room: "3" })], rooms)[0].extraBed).toBe(true);
    expect(directory([guest("D", "Solo", {}, { room: "3" })], [room("3", { extraBedNeeded: true })])[0].extraBed).toBe(true);
    expect([true, false, null].map(extraBedLabel)).toEqual(["Yes", "No", "Not known"]);
    const found = (q: string) => filterDirectory(directory(three, rooms), q).length;
    expect(found("extra bed")).toBe(3);
    expect(filterDirectory(directory(three, [room("3", { extraBedNeeded: false })]), "extra bed")).toEqual([]);
  });

  it("shared = the others in the room, any party", () => {
    expect(row(ram)).toMatchObject({ shared: true, sharedWith: "Priya Sharma (the  sharma FAMILY)" });
    expect(row(raghavan)).toMatchObject({ shared: true, sharedWith: "Karthik Iyer (The Iyers)" });
    expect(row(karthik)).toMatchObject({ shared: true, sharedWith: "Raghavan Sharma (The Sharma family)", roomLabel: "3" });
  });

  it("rooms at another hotel; no room → nothing shared", () => {
    expect(row(solo)).toMatchObject({ roomText: "Room 12", hotel: "Partner Inn", extraBed: false, shared: false, floor: null, partyName: null });
    expect(row(nobody)).toMatchObject({ roomText: null, roomGroup: null, shared: false, extraBed: null });
  });

  it("rooms-with partners without a room yet are shown as shared", () => {
    const sahana = guest("Sahana", "Naresh", { partyName: "Naresh" });
    const madhuri = guest("Madhuri", "Popuri", { partyName: "Popuri", roomsWith: [sahana.id] });
    const r = directory([sahana, madhuri], rooms);
    expect(r[0]).toMatchObject({ shared: true, sharedWith: "Madhuri Popuri (Popuri) (rooms with — no room yet)" });
    expect(r[1]).toMatchObject({ shared: true, sharedWith: "Sahana Naresh (Naresh) (rooms with — no room yet)" });
  });

  it("searches every field, all words", () => {
    const names = (q: string) => filterDirectory(rows, q).map((r) => r.name).sort();
    // Karthik matches too: he shares a room with a Sharma ("shared with" is searchable).
    expect(names("sharma")).toEqual(["Karthik Iyer", "Priya Sharma", "Raghavan Sharma", "Ram Sharma"]);
    expect(names("first floor")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("partner")).toEqual(["Sam Solo"]);
    expect(names("214")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("shared iyers")).toEqual(["Karthik Iyer", "Raghavan Sharma"]);
    expect(names("extra bed sharma")).toEqual(["Priya Sharma", "Ram Sharma"]);
    expect(names("private")).toEqual(["Nia Nobody", "Sam Solo"]);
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

describe("guest directory arrivals", () => {
  const flight = (flightNumber: string, arrivalAt: string, updatedAt = "2026-12-01T00:00:00.000Z") => ({ flightNumber, arrivalAt, updatedAt });
  // 03:05 and 03:50 IST on Dec 8 share the 3 AM hour; 21:30 UTC Dec 7 = 03:00 IST Dec 8 too; 14:10 IST is later.
  const a1 = guest("Asha", "Rao", { partyName: "The Raos", arrival: flight("EK 544", "2026-12-07T21:35:00.000Z") });
  // Asha entered the same flight for Arun.
  const a2 = guest("Arun", "Rao", { partyName: "the raos", arrival: flight("EK 544", "2026-12-07T21:35:00.000Z"), arrivalBy: a1.id });
  const b = guest("Bina", "Das", { arrival: flight("AI 101", "2026-12-07T22:20:00.000Z") });
  const c = guest("Chitra", "Iyer", { arrival: flight("6E 22", "2026-12-08T08:40:00.000Z") });
  const d = guest("Dev", "Nair", { arrivalSelfArranged: true });
  const e = guest("Esha", "Menon");
  const rows = directory([c, e, d, b, a2, a1], []);
  const row = (g: GuestRecord) => rows.find((r) => r.guestId === g.id)!;

  it("shows each guest's arrival in IST (with who entered it for them)", () => {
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

describe("directory: events, transport and not staying at a hotel", () => {
  const events = [
    { id: "e1", title: "Wedding" },
    { id: "e2", title: "Reception" },
  ];
  const a = guest("Ann", "Bose", { attendingEventIds: ["e2", "e1"], needsTransport: true });
  const b = guest("Ben", "Bose", { attendingEventIds: [], needsTransport: false, noHotel: true }, { stayingOnProperty: false });
  const c = guest("Cal", "Bose");
  const rows = buildDirectory({ guests: [a, b, c], rooms: [], resortNames: RESORT, resortLabel: "Fortune Beach Resort", timeZone: "Asia/Kolkata", events, noHotelLabel: "Not staying at a hotel" });
  const byName = (name: string) => rows.find((r) => r.name === name)!;

  it("'Coming to' in schedule order, transport and the no-hotel label", () => {
    expect(byName("Ann Bose")).toMatchObject({ events: ["Wedding", "Reception"], transport: true });
    expect(byName("Ben Bose")).toMatchObject({ events: [], transport: false, hotel: "Not staying at a hotel" });
    expect(byName("Cal Bose")).toMatchObject({ events: null, transport: null });
    expect([true, false, null].map(transportLabel)).toEqual(["Needs transport", "No", expect.stringMatching(/not answered/i)]);
  });

  it("totals per event and for transport; search finds events", () => {
    expect(directoryTotals(rows, ["Wedding", "Reception"])).toEqual({
      events: [
        { title: "Wedding", coming: 1 },
        { title: "Reception", coming: 1 },
      ],
      eventsNotAnswered: 1,
      transport: { yes: 1, no: 1, notAnswered: 1 },
      returnTransport: { yes: 0, no: 0, notAnswered: 3 },
      departures: { leaveBy: 0, flights: 0 },
    });
    expect(filterDirectory(rows, "reception").map((r) => r.name)).toEqual(["Ann Bose"]);
  });
});

describe("directory: departures and transport each way", () => {
  const departure = (leaveAt: string | null, flightNumber: string | null = null, departureAt: string | null = null) => ({ leaveAt, flightNumber, departureAt, updatedAt: null });
  // Ram's family: coming directly (no ride there), a ride back. 01:30Z = 7:00 AM IST; 04:45Z = 10:15 AM IST.
  const ram = guest("Ram", "Iyer", { needsTransport: false, needsReturnTransport: true, departure: departure("2026-12-11T01:30:00Z", "EK 545", "2026-12-11T04:45:00Z") });
  const sita = guest("Sita", "Iyer", { needsTransport: false, needsReturnTransport: true, departure: departure("2026-12-11T01:45:00Z") });
  const both = guest("Bo", "Th", { needsTransport: true, needsReturnTransport: true, departure: departure(null, "AI 101", "2026-12-12T10:00:00Z") });
  const there = guest("Thea", "Re", { needsTransport: true, needsReturnTransport: false });
  const blank = guest("Nob", "Ody");
  const rows = buildDirectory({ guests: [ram, sita, both, there, blank], rooms: [], resortNames: RESORT, resortLabel: "Fortune Beach Resort", timeZone: "Asia/Kolkata" });
  const byName = (name: string) => rows.find((r) => r.name === name)!;

  it("departure text: leave-by time, then the return flight (time only on the same day)", () => {
    expect(byName("Ram Iyer")).toMatchObject({ leaveAt: "2026-12-11T01:30:00Z", departureFlight: "EK 545", departureText: "Leave by Fri, Dec 11, 7:00 AM IST · EK 545 departs 10:15 AM" });
    expect(byName("Bo Th").departureText).toBe("AI 101 departs Sat, Dec 12, 3:30 PM IST");
    expect(byName("Nob Ody")).toMatchObject({ departureText: "Not entered yet", departureHour: null });
  });

  it("By departure: leave-by hour buckets (else the flight's), earliest first, then not entered", () => {
    const groups = groupDirectory(rows, "departure");
    expect(groups.map((g) => [g.title, g.rows.map((r) => r.name)])).toEqual([
      ["Fri, Dec 11 · 7 AM – 8 AM IST", ["Ram Iyer", "Sita Iyer"]],
      ["Sat, Dec 12 · 3 PM – 4 PM IST", ["Bo Th"]],
      ["Departure not entered yet", ["Nob Ody", "Thea Re"]],
    ]);
    expect(groups[0].rows[0].departureShort).toBe("Leave by 7:00 AM · EK 545 departs 10:15 AM");
  });

  it("By transport: both ways, there only, back only, none, not answered", () => {
    expect(groupDirectory(rows, "transport").map((g) => [g.title, g.rows.map((r) => r.name)])).toEqual([
      ["Getting there and heading back", ["Bo Th"]],
      ["Getting there only", ["Thea Re"]],
      ["Heading back only", ["Ram Iyer", "Sita Iyer"]],
      ["Not answered", ["Nob Ody"]],
    ]);
    expect(transportText(byName("Ram Iyer"))).toBe("There: no · Back: yes");
    expect(transportText(byName("Nob Ody"))).toBe("Not answered");
  });

  it("'Needs transport back' narrows the rows (and combines with search); totals count each way", () => {
    expect(filterDirectory(rows, "", { returnTransportOnly: true }).map((r) => r.name)).toEqual(["Ram Iyer", "Sita Iyer", "Bo Th"]);
    expect(filterDirectory(rows, "ek 545", { returnTransportOnly: true }).map((r) => r.name)).toEqual(["Ram Iyer"]);
    expect(directoryTotals(rows, [])).toMatchObject({
      transport: { yes: 2, no: 2, notAnswered: 1 },
      returnTransport: { yes: 3, no: 1, notAnswered: 1 },
      departures: { leaveBy: 2, flights: 2 },
    });
  });
});
