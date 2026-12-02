import { buildEventPayload, buildGuestPayload, EMPTY_EVENT_FORM, EMPTY_GUEST_FORM, eventToFormValues, parseTags } from "@/lib/admin-forms";
import { makeEvent } from "./fixtures";

const IST = "Asia/Kolkata";

describe("parseTags", () => {
  it("trims, lower-cases and de-duplicates", () => {
    expect(parseTags(" Family, friends ,,FAMILY ")).toEqual(["family", "friends"]);
    expect(parseTags("")).toEqual([]);
  });
});

describe("buildEventPayload", () => {
  const valid = {
    ...EMPTY_EVENT_FORM,
    title: " Muhurtham ",
    venueName: "Seaside Mandapam",
    category: "wedding" as const,
    startsAtLocal: "2026-12-10T07:30",
    endsAtLocal: "2026-12-10T10:30",
    audience: "family, friends",
    reminderMinutesBefore: "90",
  };

  it("converts IST to UTC and normalises fields", () => {
    const { payload, errors } = buildEventPayload(valid, IST);
    expect(errors).toEqual({});
    expect(payload).toEqual({
      title: "Muhurtham",
      description: "",
      category: "wedding",
      venueName: "Seaside Mandapam",
      venueAddress: null,
      mapUrl: null,
      onProperty: true,
      startsAt: "2026-12-10T02:00:00.000Z",
      endsAt: "2026-12-10T05:00:00.000Z",
      dressCode: null,
      audience: ["family", "friends"],
      reminderMinutesBefore: 90,
      published: true,
    });
  });

  it("sends notify only when ticked and null reminder for none", () => {
    const { payload } = buildEventPayload({ ...valid, notify: true, reminderMinutesBefore: "" }, IST);
    expect(payload?.notify).toBe(true);
    expect(payload?.reminderMinutesBefore).toBeNull();
  });

  it("validates required fields, end after start, and map URL", () => {
    const { payload, errors } = buildEventPayload(
      { ...EMPTY_EVENT_FORM, endsAtLocal: "2026-12-10T07:00", mapUrl: "maps.google.com" },
      IST,
    );
    expect(payload).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(["mapUrl", "startsAt", "title", "venueName"]);
    const r = buildEventPayload({ ...valid, endsAtLocal: "2026-12-10T07:00" }, IST);
    expect(r.errors.endsAt).toMatch(/after/);
  });

  it("round-trips an existing event", () => {
    const e = makeEvent({ startsAt: "2026-12-10T02:00:00.000Z", endsAt: null, audience: ["vip"], reminderMinutesBefore: null });
    const v = eventToFormValues(e, IST);
    expect(v.startsAtLocal).toBe("2026-12-10T07:30");
    expect(v.endsAtLocal).toBe("");
    expect(v.audience).toBe("vip");
    expect(v.reminderMinutesBefore).toBe("");
    const { payload } = buildEventPayload(v, IST);
    expect(payload?.startsAt).toBe(e.startsAt);
    expect(payload?.endsAt).toBeNull();
  });
});

describe("buildGuestPayload", () => {
  it("requires names and phone", () => {
    expect(Object.keys(buildGuestPayload(EMPTY_GUEST_FORM).errors).sort()).toEqual(["firstName", "lastName", "phone"]);
  });
  it("builds a GuestInput", () => {
    const { payload } = buildGuestPayload({
      ...EMPTY_GUEST_FORM,
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      tags: "Family",
      hotelName: "Fortune Beach Resort, ECR Chennai",
      roomNumber: "101",
      checkIn: "2026-12-08",
    });
    expect(payload).toEqual({
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      role: "guest",
      tags: ["family"],
      partyName: null,
      partySize: null,
      accommodation: {
        hotelName: "Fortune Beach Resort, ECR Chennai",
        stayingOnProperty: true,
        roomNumber: "101",
        roommates: null,
        checkIn: "2026-12-08",
        checkOut: null,
        extraBed: false,
        notes: null,
      },
    });
  });
});
