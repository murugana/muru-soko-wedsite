import { describe, expect, it } from "vitest";
import {
  deviceSummary,
  filterGroups,
  filterGuests,
  groupByParty,
  missingArrivalIds,
  partyHint,
  partyOptions,
} from "@/lib/guest-groups";
import type { GuestRecord } from "@/lib/types";

const TZ = "Asia/Kolkata";
const flight = { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", updatedAt: "2026-12-01T00:00:00Z" };

function g(id: string, first: string, last: string, over: Partial<GuestRecord> = {}): GuestRecord {
  return {
    id,
    firstName: first,
    lastName: last,
    role: "guest",
    invitations: [],
    partyName: null,
    partySize: null,
    partyAdults: null,
    partyKids: null,
    accommodation: { hotelName: null, stayingOnProperty: true, room: null, checkIn: null, checkOut: null, notes: null },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+1",
    createdAt: "2026-11-01T00:00:00Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
    ...over,
  };
}

const guests: GuestRecord[] = [
  // Answers are per person: Ravi entered the Rams' flight for Sita too, Lata said the Iyers make their own way.
  g("a", "Ravi", "Ram", { partyName: "The Rams", partyAdults: 3, partyKids: 0, arrival: flight, arrivalBy: "a", pushSubscriptions: 2 }),
  g("b", "Sita", "Ram", { partyName: "the  rams", partyAdults: 3, partyKids: 0, arrival: flight, arrivalBy: "a", needsExtraBed: true }),
  g("c", "Lata", "Iyer", { partyName: "The Iyers", partyAdults: 2, partyKids: 0, arrivalSelfArranged: true, arrivalBy: "c" }),
  g("d", "Mani", "Iyer", { partyName: "The Iyers", partyAdults: 2, partyKids: 0, arrivalSelfArranged: true, arrivalBy: "c", pushSubscriptions: 1 }),
  g("e", "Zed", "Zee", { partyName: "The Zees" }),
  g("f", "Solo", "Traveller"),
];

describe("partyOptions / partyHint", () => {
  it("lists existing parties once (most common spelling) with member counts, optionally without one guest", () => {
    expect(partyOptions(guests)).toEqual([
      { key: "the iyers", name: "The Iyers", members: 2 },
      { key: "the rams", name: "The Rams", members: 2 },
      { key: "the zees", name: "The Zees", members: 1 },
    ]);
    expect(partyOptions(guests, "e").map((o) => o.name)).toEqual(["The Iyers", "The Rams"]);
  });

  it("says whether a typed name joins a party (respelled when only case/spaces differ) or starts a new one", () => {
    const opts = partyOptions(guests);
    expect(partyHint("", opts)).toEqual({ kind: "none" });
    expect(partyHint("The Rams", opts)).toEqual({ kind: "existing", name: "The Rams", members: 2, respelled: false });
    expect(partyHint("  the   RAMS ", opts)).toEqual({ kind: "existing", name: "The Rams", members: 2, respelled: true });
    expect(partyHint("The Rans", opts)).toEqual({ kind: "new", name: "The Rans" });
    // Editing the only member of a party: keeping its name is not "new".
    expect(partyHint("The Zees", partyOptions(guests, "e"), "The Zees")).toEqual({ kind: "none" });
  });
});

describe("groupByParty", () => {
  it("groups by party (case/space-insensitive), one-person parties for guests without a name, with party facts", () => {
    const groups = groupByParty(guests, TZ);
    expect(groups.map((p) => [p.partyName, p.members.map((m) => m.id)])).toEqual([
      [null, ["f"]],
      ["The Iyers", ["c", "d"]],
      ["The Rams", ["a", "b"]],
      ["The Zees", ["e"]],
    ]);
    const rams = groups.find((p) => p.partyName === "The Rams")!;
    expect(rams).toMatchObject({ declaredSizes: [3], sizeMismatch: true, withDevices: 1 });
    expect(rams.arrival).toEqual({ status: "flight", text: "Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST" });
    const iyers = groups.find((p) => p.partyName === "The Iyers")!;
    expect(iyers).toMatchObject({ declaredSizes: [2], sizeMismatch: false, withDevices: 1 });
    expect(iyers.arrival).toEqual({ status: "self", text: "Arrival: making their own way" });
    // Some members still missing: who.
    const split = groupByParty([guests[0], { ...guests[1], arrival: null, arrivalBy: null }], TZ)[0];
    expect(split.arrival).toEqual({ status: "missing", text: "Arrival: 1 of 2 entered — missing Sita" });
    expect(groups.find((p) => p.partyName === "The Zees")!.arrival).toEqual({ status: "missing", text: "Arrival: not entered yet" });
    expect(groups[0]).toMatchObject({ declaredSizes: [], sizeMismatch: false });
  });
});

describe("summaries and filters", () => {
  it("counts guests with notifications on", () => {
    expect(deviceSummary(guests)).toEqual({ withDevices: 2, total: 6 });
  });

  it("missing arrival = party with neither a flight nor 'own way'", () => {
    expect([...missingArrivalIds(guests)].sort()).toEqual(["e", "f"]);
  });

  it("filters combine (missing arrival AND no devices AND search text incl. the arrival line)", () => {
    const ids = (f: Partial<Parameters<typeof filterGuests>[1]>) =>
      filterGuests(guests, { query: "", onlyMissingArrival: false, onlyNoDevices: false, ...f }, TZ).map((x) => x.id);
    expect(ids({ onlyNoDevices: true })).toEqual(["b", "c", "e", "f"]);
    expect(ids({ onlyMissingArrival: true })).toEqual(["e", "f"]);
    expect(ids({ onlyMissingArrival: true, onlyNoDevices: true, query: "zee" })).toEqual(["e"]);
    expect(ids({ query: "own way" })).toEqual(["c", "d"]);
    expect(ids({ query: "qr 528" })).toEqual(["a", "b"]);
    expect(ids({ query: "not entered" })).toEqual(["e", "f"]);
  });

  it("the By-party view keeps whole parties that have a matching member", () => {
    const groups = filterGroups(guests, { query: "sita", onlyMissingArrival: false, onlyNoDevices: false }, TZ);
    expect(groups.map((p) => p.members.map((m) => m.id))).toEqual([["a", "b"]]);
    expect(filterGroups(guests, { query: "", onlyMissingArrival: false, onlyNoDevices: true }, TZ).map((p) => p.partyName)).toEqual([
      null,
      "The Iyers",
      "The Rams",
      "The Zees",
    ]);
  });
});
