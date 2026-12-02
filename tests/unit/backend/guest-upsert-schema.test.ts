import { upsertIssues } from "@/server/guest-upsert";
import { guestUpsertBodySchema, guestUpsertItemSchema } from "@/server/validation";

describe("guestUpsertItemSchema", () => {
  it("keeps omitted fields omitted and turns blanks / null into null (clear)", () => {
    const g = guestUpsertItemSchema.parse({ lastName: " Raman ", phone: "+91 98400 12345", roomNumber: "", notes: null, hotelName: "  Fortune Beach Resort, ECR Chennai " });
    expect(g).toEqual({ lastName: "Raman", phone: "+91 98400 12345", roomNumber: null, notes: null, hotelName: "Fortune Beach Resort, ECR Chennai" });
    expect(Object.keys(guestUpsertItemSchema.parse({}))).toEqual([]);
  });

  it("normalises tags (lower case, unique) and null tags → []", () => {
    expect(guestUpsertItemSchema.parse({ tags: [" Family", "family", "VIP"] }).tags).toEqual(["family", "vip"]);
    expect(guestUpsertItemSchema.parse({ tags: null }).tags).toEqual([]);
  });

  it("accepts booleans, dates, party fields and a guest id", () => {
    const id = "6f1c1a52-6d55-4b8e-9b2a-2a8f4f7f1c11";
    expect(
      guestUpsertItemSchema.parse({ id, stayingOnProperty: false, extraBed: true, checkIn: "2026-12-08", checkOut: null, partyName: " The  Iyers ", partySize: 4, role: "admin" }),
    ).toEqual({ id, stayingOnProperty: false, extraBed: true, checkIn: "2026-12-08", checkOut: null, partyName: "The Iyers", partySize: 4, role: "admin" });
  });

  it("reports readable per-field errors, unknown fields included", () => {
    const r = guestUpsertItemSchema.safeParse({
      firstName: "",
      lastName: "--",
      phone: "12",
      role: "boss",
      tags: "family",
      stayingOnProperty: "yes",
      checkIn: "08/12/2026",
      partySize: 0,
      hotel: "Taj",
      id: "nope",
    });
    expect(r.success).toBe(false);
    const issues = upsertIssues(r.error!);
    expect(issues).toMatchObject({
      firstName: "First name can't be empty",
      lastName: "Last name must contain letters",
      phone: "Phone must contain at least 4 digits",
      role: 'Role must be "guest" or "admin"',
      tags: "Tags must be a list of words",
      stayingOnProperty: "stayingOnProperty must be true or false (yes / no)",
      checkIn: "Check-in must be a date like 2026-12-08",
      partySize: "Number of people must be at least 1",
      id: "id must be a guest id",
    });
    expect(issues.hotel).toMatch(/^Unknown field "hotel"/);
  });

  it("body: 1–500 guests, optional dryRun, nothing else", () => {
    expect(guestUpsertBodySchema.safeParse({ guests: [{}], dryRun: true }).success).toBe(true);
    expect(guestUpsertBodySchema.safeParse({ guests: [] }).success).toBe(false);
    expect(guestUpsertBodySchema.safeParse({ guests: Array(501).fill({}) }).success).toBe(false);
    expect(guestUpsertBodySchema.safeParse({ guests: [{}], dryRun: "yes" }).success).toBe(false);
    expect(guestUpsertBodySchema.safeParse({ guests: [{}], csv: "a,b" }).success).toBe(false);
  });
});
