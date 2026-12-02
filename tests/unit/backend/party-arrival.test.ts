import { describe, expect, it } from "vitest";
import { parseGuestCsv } from "@/server/guests";
import { arrivalSchema, guestCreateSchema, guestPatchSchema } from "@/server/validation";

const OLD_HEADER = "firstName,lastName,phone,role,tags,hotelName,stayingOnProperty,roomNumber,roommates,checkIn,checkOut,accommodationNotes";
const NEW_HEADER = `${OLD_HEADER},partyName,partySize,extraBed`;

describe("arrivalSchema", () => {
  it("normalises the flight number and the time to UTC", () => {
    const r = arrivalSchema.safeParse({ flightNumber: " ek  544 ", arrivalAt: "2026-12-08T03:35:00+05:30" });
    expect(r.success && r.data).toEqual({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
  });

  it("clears when both are null/empty", () => {
    expect(arrivalSchema.parse({ flightNumber: null, arrivalAt: null })).toEqual({ flightNumber: null, arrivalAt: null });
    expect(arrivalSchema.parse({ flightNumber: "", arrivalAt: "" })).toEqual({ flightNumber: null, arrivalAt: null });
    expect(arrivalSchema.parse({})).toEqual({ flightNumber: null, arrivalAt: null });
  });

  it("rejects half-filled, malformed and out-of-range input with field issues", () => {
    const issues = (body: unknown) => {
      const r = arrivalSchema.safeParse(body);
      expect(r.success).toBe(false);
      return Object.fromEntries(r.error!.issues.map((i) => [i.path.join("."), i.message]));
    };
    expect(issues({ flightNumber: "EK 544" })).toEqual({ arrivalAt: "Please enter your arrival date and time" });
    expect(issues({ arrivalAt: "2026-12-08T03:35:00Z" })).toEqual({ flightNumber: "Please enter your flight number" });
    expect(issues({ flightNumber: "Emirates", arrivalAt: "yesterday" })).toEqual({
      flightNumber: "Please enter a flight number like EK 544",
      arrivalAt: "Must be an ISO date-time",
    });
    expect(issues({ flightNumber: "EK 544", arrivalAt: "2062-12-08T03:35:00Z" })).toEqual({ arrivalAt: "Please check the arrival date" });
    expect(arrivalSchema.safeParse({ flightNumber: 544, arrivalAt: "2026-12-08T03:35:00Z" }).success).toBe(false);
  });
});

describe("guest schemas: party fields", () => {
  const base = { firstName: "A", lastName: "B", phone: "1234" };

  it("accepts and normalises party name, size and extra bed", () => {
    const g = guestCreateSchema.parse({ ...base, partyName: "  The  Sharma family ", partySize: 2, accommodation: { extraBed: true } });
    expect(g).toMatchObject({ partyName: "The Sharma family", partySize: 2, accommodation: { extraBed: true } });
    expect(guestCreateSchema.parse({ ...base, partyName: "   " }).partyName).toBeNull();
  });

  it("leaves missing fields undefined on PATCH and allows clearing with null", () => {
    expect(guestPatchSchema.parse({})).toEqual({});
    expect(guestPatchSchema.parse({ partyName: null, partySize: null })).toEqual({ partyName: null, partySize: null });
  });

  it("validates the party size", () => {
    for (const partySize of [0, 2.5, 51, "2"]) expect(guestCreateSchema.safeParse({ ...base, partySize }).success, String(partySize)).toBe(false);
    expect(guestCreateSchema.safeParse({ ...base, accommodation: { extraBed: "yes" } }).success).toBe(false);
  });
});

describe("parseGuestCsv: party columns", () => {
  it("reads partyName, partySize and extraBed", () => {
    const csv = `${NEW_HEADER}\nAsha,Raman,+919840012345,,,,no,,,,,,"  The Raman  family",3,yes\nBen,Lee,+12065550100,,,,no,,,,,,,,`;
    const { rows, errors } = parseGuestCsv(csv);
    expect(errors).toEqual([]);
    expect(rows[0].values).toMatchObject({ partyName: "The Raman family", partySize: 3, extraBed: true });
    expect(rows[1].values).toMatchObject({ partyName: null, partySize: null, extraBed: false });
  });

  it("still accepts an old CSV without the new columns and leaves those fields out", () => {
    const { rows, errors } = parseGuestCsv(`${OLD_HEADER}\nAsha,Raman,+919840012345,,family,Taj,no,1,,2026-12-08,2026-12-11,`);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].values).not.toHaveProperty("partyName");
    expect(rows[0].values).not.toHaveProperty("partySize");
    expect(rows[0].values).not.toHaveProperty("extraBed");
  });

  it("reports bad party sizes and extra-bed values per row", () => {
    const csv = `${NEW_HEADER}\nA,One,1111,,,,no,,,,,,P,0,no\nB,Two,2222,,,,no,,,,,,P,two,maybe`;
    const { rows, errors } = parseGuestCsv(csv);
    expect(rows).toHaveLength(0);
    expect(errors[0]).toMatch(/Row 2 .*partySize must be a whole number from 1 to 50/);
    expect(errors[1]).toMatch(/Row 3 .*partySize.*extraBed must be true or false/);
  });
});
