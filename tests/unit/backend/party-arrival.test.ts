import { describe, expect, it } from "vitest";
import { arrivalSchema, guestCreateSchema, guestPatchSchema, guestUpsertItemSchema } from "@/server/validation";

describe("arrivalSchema", () => {
  it("takes who it is for: guest ids or \"unanswered\"", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(arrivalSchema.parse({ selfArranged: true, applyTo: "unanswered" })).toEqual({ selfArranged: true, applyTo: "unanswered" });
    expect(arrivalSchema.parse({ selfArranged: true, applyTo: [id, id] })).toEqual({ selfArranged: true, applyTo: [id] });
    expect(arrivalSchema.safeParse({ selfArranged: true, applyTo: [] }).success).toBe(false);
    expect(arrivalSchema.safeParse({ selfArranged: true, applyTo: ["nope"] }).success).toBe(false);
  });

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

  it("accepts and normalises party name and counts", () => {
    const g = guestCreateSchema.parse({ ...base, partyName: "  The  Sharma family ", partyAdults: 2 });
    expect(g).toMatchObject({ partyName: "The Sharma family", partyAdults: 2 });
    expect(guestCreateSchema.parse({ ...base, partyName: "   " }).partyName).toBeNull();
  });

  it("leaves missing fields undefined on PATCH and allows clearing with null", () => {
    expect(guestPatchSchema.parse({})).toEqual({});
    expect(guestPatchSchema.parse({ partyName: null, partyAdults: null })).toEqual({ partyName: null, partyAdults: null });
  });

  it("validates the counts", () => {
    for (const partyAdults of [-1, 2.5, 51, "2"]) expect(guestCreateSchema.safeParse({ ...base, partyAdults }).success, String(partyAdults)).toBe(false);
  });
});

describe("guestUpsertItemSchema: party fields", () => {
  const base = { firstName: "A", lastName: "B", phone: "1234" };

  it("normalises the party name and keeps omitted fields omitted", () => {
    const g = guestUpsertItemSchema.parse({ ...base, partyName: "  The Raman  family", partyAdults: 3, separateBeds: true, room: " 7 " });
    expect(g).toMatchObject({ partyName: "The Raman family", partyAdults: 3, separateBeds: true, room: "7" });
    const omitted = guestUpsertItemSchema.parse(base);
    expect(omitted).not.toHaveProperty("partyName");
    expect(omitted).not.toHaveProperty("partyAdults");
    expect(omitted).not.toHaveProperty("separateBeds");
    expect(omitted).not.toHaveProperty("arrivalAlsoFor");
    expect(guestUpsertItemSchema.parse({ ...base, partyName: null, partyAdults: null, separateBeds: null, room: null })).toMatchObject({
      partyName: null,
      partyAdults: null,
      separateBeds: null,
      room: null,
    });
  });

  it("rejects bad counts, extra-bed values and removed fields", () => {
    for (const partyAdults of [-1, 2.5, 51, "two"]) expect(guestUpsertItemSchema.safeParse({ ...base, partyAdults }).success, String(partyAdults)).toBe(false);
    expect(guestUpsertItemSchema.safeParse({ ...base, separateBeds: "maybe" }).success).toBe(false);
    for (const gone of ["partySize", "roomNumber", "roommates", "extraBed", "needsExtraBed"]) expect(guestUpsertItemSchema.safeParse({ ...base, [gone]: 1 }).success, gone).toBe(false);
  });

  it("arrivalAlsoFor is a list of guests", () => {
    expect(guestUpsertItemSchema.parse({ ...base, arrivalAlsoFor: [" Anu Rao "] }).arrivalAlsoFor).toEqual(["Anu Rao"]);
    expect(guestUpsertItemSchema.safeParse({ ...base, arrivalAlsoFor: "Anu" }).success).toBe(false);
  });
});
