import { buildGuestUpsert, EMPTY_GUEST_FORM, guestToForm } from "@/lib/admin-forms";
import type { GuestRecord } from "@/lib/types";

describe("buildGuestUpsert (guest form → upsert parameters)", () => {
  const filled = {
    ...EMPTY_GUEST_FORM,
    firstName: " Asha ",
    lastName: "Raman",
    phone: "+91 98400 12345",
    invitations: ["mehendi", "marriage"],
    hotelName: "Fortune Beach Resort, ECR Chennai",
    room: "12",
    stayingOnProperty: true,
  };

  it("adding: sends only filled-in, non-default fields", () => {
    const { item, errors } = buildGuestUpsert(filled);
    expect(errors).toEqual({});
    expect(item).toEqual({
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      invitations: ["marriage", "mehendi"],
      hotelName: "Fortune Beach Resort, ECR Chennai",
      stayingOnProperty: true,
      room: "12",
    });
  });

  it("editing: id + only the changed fields; a cleared field becomes null", () => {
    const original = { id: "g1", values: filled };
    expect(buildGuestUpsert(filled, original).item).toEqual({ id: "g1" });
    const { item } = buildGuestUpsert({ ...filled, room: "", needsExtraBed: true, invitations: ["marriage", "mehendi"] }, original);
    expect(item).toEqual({ id: "g1", room: null, needsExtraBed: true });
  });

  it("invitations: no invitation is left out when adding; editing them sends the new list (in list order)", () => {
    expect(buildGuestUpsert({ ...filled, invitations: [] }).item).not.toHaveProperty("invitations");
    const original = { id: "g1", values: filled };
    expect(buildGuestUpsert({ ...filled, invitations: ["mehendi"] }, original).item).toEqual({ id: "g1", invitations: ["mehendi"] });
    expect(buildGuestUpsert({ ...filled, invitations: [] }, original).item).toEqual({ id: "g1", invitations: [] });
  });

  it("validates like the add form", () => {
    expect(buildGuestUpsert({ ...filled, phone: "12" }).errors).toHaveProperty("phone");
    expect(buildGuestUpsert({ ...filled, phone: "12" }).item).toBeNull();
  });

  it("guestToForm round-trips a guest record (no changes → just the id)", () => {
    const g: GuestRecord = {
      id: "g1",
      firstName: "Asha",
      lastName: "Raman",
      role: "guest",
      invitations: ["mehendi", "family"],
      partyName: "The Ramans",
      partySize: 3,
      partyAdults: 3,
      partyKids: 0,
      needsExtraBed: true,
      accommodation: { hotelName: "Taj", stayingOnProperty: false, room: "4", checkIn: "2026-12-08", checkOut: null, notes: null },
      arrival: null,
      arrivalSelfArranged: false,
      phone: "+919840012345",
      createdAt: "2026-01-01T00:00:00Z",
      lastLoginAt: null,
      pushSubscriptions: 0,
    };
    const v = guestToForm(g);
    expect(v).toMatchObject({ invitations: ["mehendi"], partyAdults: "3", partyKids: "0", hotelName: "Taj", room: "4", checkIn: "2026-12-08", needsExtraBed: true, stayingOnProperty: false });
    expect(buildGuestUpsert(v, { id: "g1", values: v }).item).toEqual({ id: "g1" });
  });
});
