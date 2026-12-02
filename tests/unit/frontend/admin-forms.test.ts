import {
  audienceFromForm,
  audienceReach,
  buildAudienceOptions,
  buildEventPayload,
  buildGuestPayload,
  buildNotifyPayload,
  EMPTY_EVENT_FORM,
  EMPTY_GUEST_FORM,
  EMPTY_NOTIFY_FORM,
  eventToFormValues,
  parseTags,
} from "@/lib/admin-forms";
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
    audienceMode: "tags" as const,
    audience: ["Family", "friends", "family"],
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

  it("audience: everyone sends [] (ignoring stale ticks); tags mode needs at least one tag", () => {
    expect(buildEventPayload({ ...valid, audienceMode: "everyone", audience: ["vip"] }, IST).payload?.audience).toEqual([]);
    const r = buildEventPayload({ ...valid, audienceMode: "tags", audience: [] }, IST);
    expect(r.payload).toBeNull();
    expect(r.errors).toEqual({ audience: "Choose at least one tag, or Everyone" });
    expect(eventToFormValues(makeEvent({ audience: [] }), IST)).toMatchObject({ audienceMode: "everyone", audience: [] });
  });

  it("round-trips an existing event", () => {
    const e = makeEvent({ startsAt: "2026-12-10T02:00:00.000Z", endsAt: null, audience: ["vip"], reminderMinutesBefore: null });
    const v = eventToFormValues(e, IST);
    expect(v.startsAtLocal).toBe("2026-12-10T07:30");
    expect(v.endsAtLocal).toBe("");
    expect(v.audienceMode).toBe("tags");
    expect(v.audience).toEqual(["vip"]);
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

describe("audience helpers", () => {
  const guests = [
    { role: "guest" as const, tags: ["Mehendi", "family"] },
    { role: "guest" as const, tags: ["mehendi"] },
    { role: "guest" as const, tags: ["friends"] },
    { role: "guest" as const, tags: [] },
    { role: "admin" as const, tags: ["family", "planner"] },
  ];

  it("lists every tag on a guest with per-tag guest counts (admins not counted)", () => {
    const o = buildAudienceOptions(guests);
    expect(o.total).toBe(4);
    expect(o.tags).toEqual([
      { tag: "family", guests: 1 },
      { tag: "friends", guests: 1 },
      { tag: "mehendi", guests: 2 },
      { tag: "planner", guests: 0 },
    ]);
    expect(buildAudienceOptions([])).toEqual({ total: 0, tags: [], groups: [] });
  });

  it("counts the reach of a tag selection, each guest once", () => {
    const o = buildAudienceOptions(guests);
    expect(audienceReach(o, [])).toBe(4);
    expect(audienceReach(o, ["mehendi"])).toBe(2);
    expect(audienceReach(o, ["mehendi", "family"])).toBe(2);
    expect(audienceReach(o, ["MEHENDI", "friends"])).toBe(3);
    expect(audienceReach(o, ["planner"])).toBe(0);
  });

  it("audienceFromForm", () => {
    expect(audienceFromForm("everyone", ["x"])).toEqual([]);
    expect(audienceFromForm("tags", [" Mehendi ", "mehendi", ""])).toEqual(["mehendi"]);
    expect(audienceFromForm("tags", [])).toBeNull();
  });
});

describe("buildNotifyPayload", () => {
  it("requires title and message", () => {
    expect(Object.keys(buildNotifyPayload(EMPTY_NOTIFY_FORM).errors).sort()).toEqual(["body", "title"]);
  });
  it("sends to everyone without an audience key, trims, omits an empty url", () => {
    expect(buildNotifyPayload({ ...EMPTY_NOTIFY_FORM, title: " Hi ", body: " Hello ", url: " " }).payload).toEqual({ title: "Hi", body: "Hello" });
  });
  it("sends chosen tags (normalised) and the url", () => {
    const { payload } = buildNotifyPayload({ title: "Mehendi", body: "4 PM", url: "/#event-mehendi", audienceMode: "tags", audience: ["Mehendi", "family"] });
    expect(payload).toEqual({ title: "Mehendi", body: "4 PM", url: "/#event-mehendi", audience: ["mehendi", "family"] });
  });
  it("rejects tags mode with nothing ticked", () => {
    const r = buildNotifyPayload({ ...EMPTY_NOTIFY_FORM, title: "a", body: "b", audienceMode: "tags" });
    expect(r.payload).toBeNull();
    expect(r.errors.audience).toMatch(/at least one tag/);
  });
});
