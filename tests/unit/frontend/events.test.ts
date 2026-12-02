import {
  eventEndMs,
  groupEventsByDay,
  isHappeningNow,
  isPast,
  needsTransport,
  pickFeaturedEvent,
  telHref,
  whatsappHref,
} from "@/lib/events";
import { ist, makeEvent, makeGuest } from "./fixtures";

describe("eventEndMs", () => {
  it("uses endsAt when present", () => {
    const e = makeEvent({ startsAt: ist("2026-12-10T07:30:00"), endsAt: ist("2026-12-10T10:30:00") });
    expect(eventEndMs(e)).toBe(Date.parse(ist("2026-12-10T10:30:00")));
  });
  it("defaults to startsAt + 2h", () => {
    const e = makeEvent({ startsAt: ist("2026-12-10T07:30:00"), endsAt: null });
    expect(eventEndMs(e)).toBe(Date.parse(ist("2026-12-10T09:30:00")));
  });
});

describe("pickFeaturedEvent", () => {
  const welcome = makeEvent({ slug: "welcome", category: "social", startsAt: ist("2026-12-08T19:00:00"), endsAt: ist("2026-12-08T22:30:00") });
  const games = makeEvent({ slug: "games", category: "games", startsAt: ist("2026-12-09T09:30:00"), endsAt: ist("2026-12-09T12:30:00") });
  const mehendi = makeEvent({ slug: "mehendi", category: "wedding", startsAt: ist("2026-12-09T16:00:00"), endsAt: ist("2026-12-09T22:00:00") });
  const muhurtham = makeEvent({ slug: "muhurtham", category: "wedding", startsAt: ist("2026-12-10T07:30:00"), endsAt: ist("2026-12-10T10:30:00") });
  const lunch = makeEvent({ slug: "lunch", category: "wedding", startsAt: ist("2026-12-10T11:30:00"), endsAt: ist("2026-12-10T13:30:00") });
  const all = [welcome, games, mehendi, muhurtham, lunch];

  it("returns null when there are no events", () => {
    expect(pickFeaturedEvent([], Date.parse(ist("2026-12-01T00:00:00")))).toBeNull();
  });

  it("returns null when everything is over", () => {
    expect(pickFeaturedEvent(all, Date.parse(ist("2026-12-11T00:00:00")))).toBeNull();
  });

  it("weeks before, the first event (the welcome mixer) is featured", () => {
    expect(pickFeaturedEvent(all, Date.parse(ist("2026-12-01T10:00:00")))?.slug).toBe("welcome");
  });

  it("features the soonest event even when a wedding event follows later the same day", () => {
    expect(pickFeaturedEvent(all, Date.parse(ist("2026-12-09T08:00:00")))?.slug).toBe("games");
  });

  it("features an event in progress (Happening now) before the next one", () => {
    const now = Date.parse(ist("2026-12-09T10:00:00"));
    const f = pickFeaturedEvent(all, now);
    expect(f?.slug).toBe("games");
    expect(isHappeningNow(f!, now)).toBe(true);
  });

  it("moves to the next event once the current one has ended", () => {
    expect(pickFeaturedEvent(all, Date.parse(ist("2026-12-09T12:31:00")))?.slug).toBe("mehendi");
    expect(pickFeaturedEvent(all, Date.parse(ist("2026-12-10T10:31:00")))?.slug).toBe("lunch");
  });

  it("features an in-progress Muhurtham", () => {
    const now = Date.parse(ist("2026-12-10T08:00:00"));
    const f = pickFeaturedEvent(all, now);
    expect(f?.slug).toBe("muhurtham");
    expect(isHappeningNow(f!, now)).toBe(true);
  });

  it("only breaks exact start-time ties by category (wedding first)", () => {
    const at = ist("2026-12-09T15:00:00");
    const g = makeEvent({ slug: "g", category: "games", startsAt: at });
    const w = makeEvent({ slug: "w", category: "wedding", startsAt: at });
    expect(pickFeaturedEvent([g, w], Date.parse(ist("2026-12-09T08:00:00")))?.slug).toBe("w");
  });

  it("treats an event with no end as lasting 2 hours", () => {
    const e = makeEvent({ slug: "open", startsAt: ist("2026-12-09T10:00:00"), endsAt: null });
    expect(pickFeaturedEvent([e], Date.parse(ist("2026-12-09T11:59:00")))?.slug).toBe("open");
    expect(pickFeaturedEvent([e], Date.parse(ist("2026-12-09T12:00:00")))).toBeNull();
  });

  it("ignores unpublished events", () => {
    const draft = makeEvent({ slug: "draft", category: "wedding", published: false, startsAt: ist("2026-12-08T20:00:00") });
    expect(pickFeaturedEvent([welcome, draft], Date.parse(ist("2026-12-01T00:00:00")))?.slug).toBe("welcome");
  });

  it("does not depend on input order", () => {
    const now = Date.parse(ist("2026-12-09T08:00:00"));
    expect(pickFeaturedEvent([...all].reverse(), now)?.slug).toBe("games");
  });

  it("accepts Date and ISO strings for now", () => {
    expect(pickFeaturedEvent(all, new Date(ist("2026-12-09T08:00:00")))?.slug).toBe("games");
    expect(pickFeaturedEvent(all, ist("2026-12-09T08:00:00"))?.slug).toBe("games");
  });
});

describe("isHappeningNow / isPast", () => {
  const e = makeEvent({ startsAt: ist("2026-12-10T07:30:00"), endsAt: ist("2026-12-10T10:30:00") });
  it("is false before start, true at start, false at end", () => {
    expect(isHappeningNow(e, Date.parse(ist("2026-12-10T07:29:59")))).toBe(false);
    expect(isHappeningNow(e, Date.parse(ist("2026-12-10T07:30:00")))).toBe(true);
    expect(isHappeningNow(e, Date.parse(ist("2026-12-10T10:30:00")))).toBe(false);
  });
  it("isPast after end", () => {
    expect(isPast(e, Date.parse(ist("2026-12-10T10:29:00")))).toBe(false);
    expect(isPast(e, Date.parse(ist("2026-12-10T10:30:00")))).toBe(true);
  });
});

describe("needsTransport", () => {
  it("is false for on-property guest at on-property event", () => {
    expect(needsTransport(makeGuest({}, true), { onProperty: true })).toBe(false);
  });
  it("is true for on-property guest at off-property event", () => {
    expect(needsTransport(makeGuest({}, true), { onProperty: false })).toBe(true);
  });
  it("is true for off-property guest at on-property event", () => {
    expect(needsTransport(makeGuest({}, false), { onProperty: true })).toBe(true);
  });
  it("is true for off-property guest at off-property event", () => {
    expect(needsTransport(makeGuest({}, false), { onProperty: false })).toBe(true);
  });
});

describe("groupEventsByDay", () => {
  it("groups by IST day in chronological order", () => {
    const a = makeEvent({ slug: "a", startsAt: ist("2026-12-10T07:30:00") });
    const b = makeEvent({ slug: "b", startsAt: ist("2026-12-08T19:00:00") });
    const c = makeEvent({ slug: "c", startsAt: ist("2026-12-10T01:00:00") }); // Dec 9 in UTC
    const days = groupEventsByDay([a, b, c], "Asia/Kolkata");
    expect(days.map((d) => d.key)).toEqual(["2026-12-08", "2026-12-10"]);
    expect(days[1].events.map((e) => e.slug)).toEqual(["c", "a"]);
    expect(days[0].label).toBe("Tuesday, December 8");
  });
  it("returns [] for no events", () => {
    expect(groupEventsByDay([], "Asia/Kolkata")).toEqual([]);
  });
});

describe("contact links", () => {
  it("builds tel: links", () => {
    expect(telHref("+91 98765 43210")).toBe("tel:+919876543210");
  });
  it("builds WhatsApp links", () => {
    expect(whatsappHref("+919876543210")).toBe("https://wa.me/919876543210");
    expect(whatsappHref("+91 98765-43210", "Hi there")).toBe("https://wa.me/919876543210?text=Hi%20there");
  });
});
