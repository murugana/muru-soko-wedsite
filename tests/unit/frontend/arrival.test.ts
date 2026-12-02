import { describe, expect, it } from "vitest";
import {
  arrivalLine,
  missingArrivalParties,
  parseArrivalAt,
  arrivalToFormValues,
  buildArrivalPayload,
  formatArrival,
  isValidFlightNumber,
  normalizeFlightNumber,
  normalizePartyName,
  partyArrivalFor,
  partyKey,
  partyLabel,
  peopleLabel,
  type PartyMember,
} from "@/lib/arrival";
import { buildGuestPayload, EMPTY_GUEST_FORM } from "@/lib/admin-forms";

const TZ = "Asia/Kolkata";

describe("party names", () => {
  it("normalises spaces and treats blank as no party", () => {
    expect(normalizePartyName("  The  Sharma   family ")).toBe("The Sharma family");
    expect(normalizePartyName("   ")).toBeNull();
    expect(normalizePartyName(null)).toBeNull();
    expect(partyKey(" the SHARMA  family")).toBe("the sharma family");
    expect(partyKey("")).toBeNull();
  });

  it("labels the party for the accommodation card", () => {
    expect(partyLabel("The Sharma family", 2)).toBe("The Sharma family · 2 people");
    expect(partyLabel("Solo", 1)).toBe("Solo · 1 person");
    expect(partyLabel(null, 3)).toBe("3 people");
    expect(partyLabel("The Lees", null)).toBe("The Lees");
    expect(partyLabel(null, null)).toBeNull();
    expect(peopleLabel(5)).toBe("5 people");
  });
});

describe("flight numbers", () => {
  it("normalises and validates", () => {
    expect(normalizeFlightNumber("  ek   544 ")).toBe("EK 544");
    for (const ok of ["EK 544", "6E-2345", "QR529", "AI 174A"]) expect(isValidFlightNumber(ok), ok).toBe(true);
    for (const bad of ["", "E", "EMIRATES", "EK 544 TO MAA NOW", "EK/544"]) expect(isValidFlightNumber(bad), bad).toBe(false);
  });
});

describe("partyArrivalFor", () => {
  const arrival = (flight: string, at: string, updatedAt: string) => ({ flightNumber: flight, arrivalAt: at, updatedAt });
  const m = (id: string, partyName: string | null, a: PartyMember["arrival"] = null, self = false): PartyMember => ({
    id,
    firstName: id.toUpperCase(),
    lastName: "X",
    partyName,
    arrival: a,
    arrivalSelfArranged: self,
  });

  it("uses the guest's own details first", () => {
    const own = arrival("EK 544", "2026-12-07T22:05:00.000Z", "2026-11-01T00:00:00Z");
    const r = partyArrivalFor(m("a", "Sharma", own), []);
    expect(r).toEqual({ partyName: "Sharma", filled: true, filledBy: { guestId: "a", firstName: "A", lastName: "X", arrival: own, selfArranged: false, updatedAt: "2026-11-01T00:00:00Z" } });
  });

  it("counts another member of the same party (ignoring case/spaces), latest update wins", () => {
    const older = arrival("QR 528", "2026-12-07T20:00:00.000Z", "2026-11-01T00:00:00Z");
    const newer = arrival("EK 544", "2026-12-07T22:05:00.000Z", "2026-11-05T00:00:00Z");
    const members = [m("b", "the sharma  FAMILY", older), m("c", "The Sharma family", newer), m("d", "Other", arrival("X1 1", "2026-12-07T00:00:00Z", "2026-11-09T00:00:00Z"))];
    const r = partyArrivalFor(m("a", "The Sharma family"), members);
    expect(r.filled).toBe(true);
    expect(r.filledBy?.guestId).toBe("c");
  });

  it("is not filled when nobody in the party has details, or the guest has no party", () => {
    expect(partyArrivalFor(m("a", "Sharma"), [m("b", "Sharma"), m("c", "Other", arrival("X1 1", "2026-12-07T00:00:00Z", "z"))])).toEqual({
      partyName: "Sharma",
      filled: false,
      filledBy: null,
    });
    // No party name: other no-party guests don't count.
    expect(partyArrivalFor(m("a", null), [m("b", null, arrival("X1 1", "2026-12-07T00:00:00Z", "z"))]).filled).toBe(false);
  });

  it("counts 'making our own way' (own or a party member's) as done; a member's flight wins over it", () => {
    expect(partyArrivalFor(m("a", "Sharma", null, true), [])).toEqual({
      partyName: "Sharma",
      filled: true,
      filledBy: { guestId: "a", firstName: "A", lastName: "X", arrival: null, selfArranged: true, updatedAt: null },
    });
    const viaOwnWay = partyArrivalFor(m("a", "sharma"), [m("b", "Sharma", null, true), m("c", "Other")]);
    expect(viaOwnWay.filled).toBe(true);
    expect(viaOwnWay.filledBy).toMatchObject({ guestId: "b", selfArranged: true, arrival: null });
    const flight = arrival("EK 544", "2026-12-07T22:05:00.000Z", "2026-11-01T00:00:00Z");
    const both = partyArrivalFor(m("a", "Sharma"), [m("b", "Sharma", null, true), m("c", "Sharma", flight)]);
    expect(both.filledBy).toMatchObject({ guestId: "c", selfArranged: false, arrival: flight });
    // Without a party name only the guest's own answer counts.
    expect(partyArrivalFor(m("a", null), [m("b", null, null, true)]).filled).toBe(false);
  });
});

describe("missingArrivalParties / arrivalLine", () => {
  const flight = { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", updatedAt: "2026-12-01T00:00:00Z" };
  const g = (id: string, first: string, partyName: string | null, a: PartyMember["arrival"] = null, self = false): PartyMember => ({
    id,
    firstName: first,
    lastName: "Ram",
    partyName,
    arrival: a,
    arrivalSelfArranged: self,
  });
  const all = [
    g("a", "Ravi", "The Rams", flight),
    g("b", "Sita", "the rams"),
    g("c", "Lata", "The Iyers", null, true),
    g("d", "Mani", "The Iyers"),
    g("e", "Zed", "The Zs"),
    g("f", "Yan", "the  zs"),
    g("h", "Solo", null),
    g("i", "Uma", null, null, true),
  ];

  it("lists only parties where nobody has a flight or is making their own way (no party name = party of one)", () => {
    const missing = missingArrivalParties(all);
    expect(missing.map((p) => [p.partyName, p.guests.map((x) => x.id)])).toEqual([
      [null, ["h"]],
      ["The Zs", ["f", "e"]],
    ]);
  });

  it("describes each guest's arrival for the admin list", () => {
    expect(arrivalLine(all[0], all, TZ)).toEqual({ text: "Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST", status: "flight" });
    expect(arrivalLine(all[1], all, TZ)).toEqual({ text: "Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST (entered by Ravi Ram)", status: "flight" });
    expect(arrivalLine(all[2], all, TZ)).toEqual({ text: "Arrival: making their own way", status: "self" });
    expect(arrivalLine(all[3], all, TZ)).toEqual({ text: "Arrival: making their own way (set by Lata Ram)", status: "self" });
    expect(arrivalLine(all[6], all, TZ)).toEqual({ text: "Arrival: not entered yet", status: "missing" });
  });
});

describe("parseArrivalAt", () => {
  it("reads wall-clock times in the wedding zone and zoned ISO times exactly", () => {
    expect(parseArrivalAt("2026-12-08 03:35", TZ)).toBe("2026-12-07T22:05:00.000Z");
    expect(parseArrivalAt("2026-12-08T03:35", TZ)).toBe("2026-12-07T22:05:00.000Z");
    expect(parseArrivalAt("2026-12-08T03:35:30", TZ)).toBe("2026-12-07T22:05:30.000Z");
    expect(parseArrivalAt("2026-12-08T03:35:00+05:30", TZ)).toBe("2026-12-07T22:05:00.000Z");
    expect(parseArrivalAt("2026-12-07T22:05:00.000Z", TZ)).toBe("2026-12-07T22:05:00.000Z");
    for (const bad of ["", "tomorrow", "2026-12-08", "08/12/2026 03:35", "2026-12-08 3am"]) expect(parseArrivalAt(bad, TZ), bad).toBeNull();
  });
});

describe("arrival form", () => {
  it("converts IST wall clock to UTC and back", () => {
    const { payload, errors } = buildArrivalPayload({ flightNumber: " ek 544", date: "2026-12-08", time: "03:35" }, TZ);
    expect(errors).toEqual({});
    expect(payload).toEqual({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect(arrivalToFormValues({ ...payload!, updatedAt: null }, TZ)).toEqual({ flightNumber: "EK 544", date: "2026-12-08", time: "03:35" });
    expect(arrivalToFormValues(null, TZ)).toEqual({ flightNumber: "", date: "", time: "" });
  });

  it("reports missing or invalid fields", () => {
    expect(buildArrivalPayload({ flightNumber: "", date: "", time: "" }, TZ)).toEqual({
      payload: null,
      errors: { flightNumber: "Please enter your flight number.", date: "Please enter your arrival date.", time: "Please enter your landing time." },
    });
    expect(buildArrivalPayload({ flightNumber: "EK/544", date: "2026-12-08", time: "03:35" }, TZ).errors).toEqual({
      flightNumber: "Please enter a flight number like EK 544.",
    });
  });

  it("formats an arrival in IST", () => {
    expect(formatArrival({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" }, TZ)).toBe("EK 544 · Tue, Dec 8, 3:35 AM IST");
  });
});

describe("buildGuestPayload party fields", () => {
  const base = { ...EMPTY_GUEST_FORM, firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345" };

  it("includes party name, size and extra bed", () => {
    const { payload } = buildGuestPayload({ ...base, partyName: "  The Raman  family ", partySize: "3", extraBed: true });
    expect(payload).toMatchObject({ partyName: "The Raman family", partySize: 3, accommodation: { extraBed: true } });
  });

  it("sends null for an empty party and validates the size", () => {
    expect(buildGuestPayload(base).payload).toMatchObject({ partyName: null, partySize: null, accommodation: { extraBed: false } });
    for (const bad of ["0", "2.5", "abc", "51"]) {
      const r = buildGuestPayload({ ...base, partySize: bad });
      expect(r.payload, bad).toBeNull();
      expect(r.errors.partySize, bad).toMatch(/whole number/);
    }
  });
});
