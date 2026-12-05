import { upsertIssues } from "@/server/guest-upsert";
import { guestUpsertBodySchema, guestUpsertItemSchema } from "@/server/validation";

describe("guestUpsertItemSchema", () => {
  it("keeps omitted fields omitted and turns blanks / null into null (clear)", () => {
    const g = guestUpsertItemSchema.parse({ lastName: " Raman ", phone: "+91 98400 12345", room: "", notes: null, hotelName: "  Fortune Beach Resort, ECR Chennai " });
    expect(g).toEqual({ lastName: "Raman", phone: "+91 98400 12345", room: null, notes: null, hotelName: "Fortune Beach Resort, ECR Chennai" });
    expect(Object.keys(guestUpsertItemSchema.parse({}))).toEqual([]);
  });

  it("normalises invitations (lower case, unique) and null → []", () => {
    expect(guestUpsertItemSchema.parse({ invitations: [" Mehendi", "mehendi", "MARRIAGE"] }).invitations).toEqual(["mehendi", "marriage"]);
    expect(guestUpsertItemSchema.parse({ invitations: null }).invitations).toEqual([]);
  });

  it("rejects invitation keys that are not on content/invitations.json", () => {
    const r = guestUpsertItemSchema.safeParse({ invitations: ["mehendi", "family"] });
    expect(r.success).toBe(false);
    expect(upsertIssues(r.error!).invitations).toBe(
      "Unknown invitation “family”. Use one of: marriage, reception, resort-events, social-mixer, mehendi",
    );
  });

  it("accepts the legacy `tags` name as an alias of `invitations` (not both)", () => {
    const g = guestUpsertItemSchema.parse({ tags: ["All"] });
    // The retired "all" is shorthand for every invitation.
    expect(g).toEqual({ invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] });
    expect(upsertIssues(guestUpsertItemSchema.safeParse({ tags: ["vip"] }).error!).tags).toMatch(/^Unknown invitation “vip”/);
    expect(upsertIssues(guestUpsertItemSchema.safeParse({ tags: ["all"], invitations: ["all"] }).error!).tags).toBe(
      "Send invitations (tags is its old name), not both",
    );
  });

  it("accepts booleans, dates, party fields and a guest id", () => {
    const id = "6f1c1a52-6d55-4b8e-9b2a-2a8f4f7f1c11";
    expect(
      guestUpsertItemSchema.parse({ id, stayingOnProperty: false, needsExtraBed: true, checkIn: "2026-12-08", checkOut: null, partyName: " The  Iyers ", partyAdults: 4, role: "admin" }),
    ).toEqual({ id, stayingOnProperty: false, needsExtraBed: true, checkIn: "2026-12-08", checkOut: null, partyName: "The Iyers", partyAdults: 4, role: "admin" });
  });

  it("accepts partyAdults / partyKids as whole numbers 0–50 or null", () => {
    expect(guestUpsertItemSchema.parse({ partyAdults: 2, partyKids: 0 })).toEqual({ partyAdults: 2, partyKids: 0 });
    expect(guestUpsertItemSchema.parse({ partyAdults: null, partyKids: null })).toEqual({ partyAdults: null, partyKids: null });
    const bad = guestUpsertItemSchema.safeParse({ partyAdults: -1, partyKids: 1.5 });
    expect(upsertIssues(bad.error!)).toEqual({ partyAdults: "Number of adults can't be negative", partyKids: "Number of kids must be a whole number" });
    expect(upsertIssues(guestUpsertItemSchema.safeParse({ partyAdults: "2", partyKids: 51 }).error!)).toEqual({
      partyAdults: "Number of adults (partyAdults) must be a whole number",
      partyKids: "Number of kids must be at most 50",
    });
  });

  it("reports readable per-field errors, unknown fields included", () => {
    const r = guestUpsertItemSchema.safeParse({
      firstName: "",
      lastName: "--",
      phone: "12",
      role: "boss",
      invitations: "family",
      stayingOnProperty: "yes",
      checkIn: "08/12/2026",
      partyAdults: -1,
      hotel: "Taj",
      id: "nope",
    });
    expect(r.success).toBe(false);
    const issues = upsertIssues(r.error!);
    expect(issues).toMatchObject({
      firstName: "First name can't be empty",
      lastName: "Last name must contain letters",
      phone: "Phone must contain at least 4 digits",
      role: 'Role must be "guest", "manager" or "admin"',
      invitations: "Invitations must be a list of invitation keys",
      stayingOnProperty: "stayingOnProperty must be true or false (yes / no)",
      checkIn: "Check-in must be a date like 2026-12-08",
      partyAdults: "Number of adults can't be negative",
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
