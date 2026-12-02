import { describe, expect, it } from "vitest";
import { arrivalSchema, guestCreateSchema, guestPatchSchema, guestUpsertItemSchema } from "@/server/validation";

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

describe("guestUpsertItemSchema: party fields", () => {
  const base = { firstName: "A", lastName: "B", phone: "1234" };

  it("normalises the party name and keeps omitted fields omitted", () => {
    const g = guestUpsertItemSchema.parse({ ...base, partyName: "  The Raman  family", partySize: 3, extraBed: true });
    expect(g).toMatchObject({ partyName: "The Raman family", partySize: 3, extraBed: true });
    const omitted = guestUpsertItemSchema.parse(base);
    expect(omitted).not.toHaveProperty("partyName");
    expect(omitted).not.toHaveProperty("partySize");
    expect(omitted).not.toHaveProperty("extraBed");
    expect(guestUpsertItemSchema.parse({ ...base, partyName: null, partySize: null, extraBed: null })).toMatchObject({ partyName: null, partySize: null, extraBed: null });
  });

  it("rejects bad party sizes and extra-bed values", () => {
    for (const partySize of [0, 2.5, 51, "two"]) expect(guestUpsertItemSchema.safeParse({ ...base, partySize }).success, String(partySize)).toBe(false);
    expect(guestUpsertItemSchema.safeParse({ ...base, extraBed: "maybe" }).success).toBe(false);
  });
});
