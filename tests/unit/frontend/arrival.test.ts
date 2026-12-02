import { describe, expect, it } from "vitest";
import {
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
  const m = (id: string, partyName: string | null, a: PartyMember["arrival"] = null): PartyMember => ({
    id,
    firstName: id.toUpperCase(),
    lastName: "X",
    partyName,
    arrival: a,
  });

  it("uses the guest's own details first", () => {
    const own = arrival("EK 544", "2026-12-07T22:05:00.000Z", "2026-11-01T00:00:00Z");
    const r = partyArrivalFor(m("a", "Sharma", own), []);
    expect(r).toEqual({ partyName: "Sharma", filled: true, filledBy: { guestId: "a", firstName: "A", lastName: "X", arrival: own } });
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
