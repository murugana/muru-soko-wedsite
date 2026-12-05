import {
  buildEventPayload,
  buildInvitationOptions,
  eventReach,
  notifyReach,
  buildGuestPayload,
  buildNotifyPayload,
  EMPTY_EVENT_FORM,
  EMPTY_GUEST_FORM,
  EMPTY_NOTIFY_FORM,
  eventToFormValues,
} from "@/lib/admin-forms";
import { makeEvent } from "./fixtures";

const IST = "Asia/Kolkata";

describe("buildEventPayload", () => {
  const valid = {
    ...EMPTY_EVENT_FORM,
    title: " Muhurtham ",
    venueName: "Seaside Mandapam",
    category: "wedding" as const,
    startsAtLocal: "2026-12-10T07:30",
    endsAtLocal: "2026-12-10T10:30",
    audience: ["Marriage", "reception", "marriage"],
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
      audience: ["marriage", "reception"],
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
    expect(Object.keys(errors).sort()).toEqual(["audience", "mapUrl", "startsAt", "title", "venueName"]);
    const r = buildEventPayload({ ...valid, endsAtLocal: "2026-12-10T07:00" }, IST);
    expect(r.errors.endsAt).toMatch(/after/);
  });

  it("needs at least one invitation (no implicit everyone)", () => {
    const r = buildEventPayload({ ...valid, audience: [] }, IST);
    expect(r.payload).toBeNull();
    expect(r.errors).toEqual({ audience: "Choose at least one invitation" });
    expect(eventToFormValues(makeEvent({ audience: [] }), IST).audience).toEqual([]);
  });

  it("editing drops keys that are no longer invitations (old tags) but keeps the admin test audience", () => {
    expect(eventToFormValues(makeEvent({ audience: ["vip", "Mehendi"] }), IST).audience).toEqual(["mehendi"]);
    expect(eventToFormValues(makeEvent({ audience: ["admin-test"] }), IST).audience).toEqual(["admin-test"]);
  });

  it("round-trips an existing event", () => {
    const e = makeEvent({ startsAt: "2026-12-10T02:00:00.000Z", endsAt: null, audience: ["mehendi"], reminderMinutesBefore: null });
    const v = eventToFormValues(e, IST);
    expect(v.startsAtLocal).toBe("2026-12-10T07:30");
    expect(v.endsAtLocal).toBe("");
    expect(v.audience).toEqual(["mehendi"]);
    expect(v.reminderMinutesBefore).toBe("");
    const { payload } = buildEventPayload(v, IST);
    expect(payload?.startsAt).toBe(e.startsAt);
    expect(payload?.endsAt).toBeNull();
  });
});

describe("buildGuestPayload", () => {
  it("requires names; a blank phone means no login, a short one is an error", () => {
    expect(Object.keys(buildGuestPayload(EMPTY_GUEST_FORM).errors).sort()).toEqual(["firstName", "lastName"]);
    expect(buildGuestPayload({ ...EMPTY_GUEST_FORM, firstName: "Eshaan", lastName: "Ram" }).payload?.phone).toBeNull();
    expect(buildGuestPayload({ ...EMPTY_GUEST_FORM, firstName: "A", lastName: "B", phone: "12" }).errors).toHaveProperty("phone");
  });
  it("builds a GuestInput", () => {
    const { payload } = buildGuestPayload({
      ...EMPTY_GUEST_FORM,
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      invitations: ["mehendi", "Marriage", "family"],
      hotelName: "Fortune Beach Resort, ECR Chennai",
      roomNumber: "101",
      checkIn: "2026-12-08",
      stayingOnProperty: true,
    });
    expect(payload).toEqual({
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      role: "guest",
      invitations: ["marriage", "mehendi"], // list order; unknown keys can't be ticked
      partyName: null,
      partySize: null,
      partyAdults: null,
      partyKids: null,
      kid: false,
      floorNeed: null,
      separateBeds: false,
      roomsWith: null,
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

describe("invitation helpers", () => {
  const guests = [
    { role: "guest" as const, invitations: ["Mehendi", "marriage"] },
    { role: "guest" as const, invitations: ["mehendi"] },
    { role: "guest" as const, invitations: ["all"] }, // retired "all", left over → every invitation
    { role: "guest" as const, invitations: [] },
    { role: "guest" as const, invitations: ["family"] }, // old tag only → no invitation
    { role: "admin" as const, invitations: ["all"] },
  ];

  it("counts guests holding each invitation exactly (admins not counted); `none` = no invitation set", () => {
    const o = buildInvitationOptions(guests);
    expect(o.total).toBe(5);
    expect(o.counts).toEqual({ marriage: 2, reception: 1, "resort-events": 1, "social-mixer": 1, mehendi: 3, none: 2 });
    expect(o.invitations.map((i) => i.key)).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect(buildInvitationOptions([]).total).toBe(0);
  });

  it("notification reach: exact match, each guest once", () => {
    const o = buildInvitationOptions(guests);
    expect(notifyReach(o, [])).toBe(0);
    expect(notifyReach(o, ["mehendi"])).toBe(3);
    expect(notifyReach(o, ["mehendi", "marriage"])).toBe(3);
    expect(notifyReach(o, ["none"])).toBe(2);
    expect(notifyReach(o, ["reception"])).toBe(1);
  });

  it("event reach: guests holding any of the invitations, with no invitation count as reception", () => {
    const o = buildInvitationOptions(guests);
    expect(eventReach(o, [])).toBe(0);
    expect(eventReach(o, ["mehendi"])).toBe(3);
    expect(eventReach(o, ["reception"])).toBe(3);
    expect(eventReach(o, ["marriage", "reception"])).toBe(4);
    expect(eventReach(o, ["social-mixer"])).toBe(1);
  });
});

describe("buildNotifyPayload", () => {
  it("requires title and message", () => {
    expect(Object.keys(buildNotifyPayload(EMPTY_NOTIFY_FORM).errors).sort()).toEqual(["audience", "body", "title"]);
  });
  it("trims and omits an empty url", () => {
    expect(buildNotifyPayload({ ...EMPTY_NOTIFY_FORM, title: " Hi ", body: " Hello ", url: " ", audience: ["marriage"] }).payload).toEqual({
      title: "Hi",
      body: "Hello",
      audience: ["marriage"],
    });
  });
  it("sends the chosen invitations (normalised) and the url", () => {
    const { payload } = buildNotifyPayload({ title: "Mehendi", body: "4 PM", url: "/#event-mehendi", audience: ["Mehendi", "none"] });
    expect(payload).toEqual({ title: "Mehendi", body: "4 PM", url: "/#event-mehendi", audience: ["mehendi", "none"] });
  });
  it("refuses to send without a selection (no implicit everyone)", () => {
    const r = buildNotifyPayload({ ...EMPTY_NOTIFY_FORM, title: "a", body: "b" });
    expect(r.payload).toBeNull();
    expect(r.errors.audience).toMatch(/at least one invitation/);
  });
});
