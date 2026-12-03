import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { cached, cacheStats, clearDataCache, CACHE_POLICY, readVersions } from "@/server/cache";
import { getGuestFromCookieValue } from "@/server/auth";
import { listAllEvents, listEventsForGuest } from "@/server/services";
import { POST as createEvent } from "@/app/api/admin/events/route";
import { eventBody, loginAs, req } from "./_helpers";

const token = (cookie: string) => cookie.split("=").slice(1).join("=");

describe("data_versions triggers", () => {
  beforeAll(async () => {
    await resetDbForTests();
  });

  it("exist for every tracked table", async () => {
    const v = await readVersions();
    expect(Object.keys(v).sort()).toEqual(["events", "guests", "hotels", "notifications", "party_rooms", "push_subscriptions", "rooms"]);
  });

  it("bump on app writes, raw SQL writes (e.g. the Supabase dashboard), deletes and truncates — only for that table", async () => {
    const db = await getDb();
    const v0 = await readVersions();
    await db.execute(sql`update guests set room_number = '501' where last_name = 'Guest'`);
    const v1 = await readVersions();
    expect(v1.guests).toBeGreaterThan(v0.guests);
    expect(v1.events).toBe(v0.events);

    await db.execute(sql`insert into notifications (title, body, kind) values ('t', 'b', 'broadcast')`);
    const v2 = await readVersions();
    expect(v2.notifications).toBeGreaterThan(v1.notifications);

    await db.execute(sql`delete from notifications`);
    const v3 = await readVersions();
    expect(v3.notifications).toBeGreaterThan(v2.notifications);

    await db.execute(sql`truncate push_subscriptions`);
    expect((await readVersions()).push_subscriptions).toBeGreaterThan(v3.push_subscriptions);
  });
});

describe("cached()", () => {
  beforeAll(async () => {
    await resetDbForTests();
  });
  beforeEach(() => clearDataCache());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("serves a hit without touching the loader while nothing changed", async () => {
    const load = vi.fn(async () => ({ n: 1 }));
    expect(await cached("allEvents", "t1", load)).toEqual({ n: 1 });
    expect(await cached("allEvents", "t1", load)).toEqual({ n: 1 });
    expect(load).toHaveBeenCalledTimes(1);
    expect(cacheStats()).toMatchObject({ hits: 1, misses: 1 });
  });

  it("reloads after a change to a table the entry depends on — even one made with raw SQL", async () => {
    const db = await getDb();
    const load = vi.fn(async () => "value");
    await cached("allEvents", "t2", load);
    await db.execute(sql`update events set title = title`);
    await cached("allEvents", "t2", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ignores changes to tables it doesn't depend on", async () => {
    const db = await getDb();
    expect(CACHE_POLICY.allEvents.deps).not.toContain("notifications");
    const load = vi.fn(async () => "value");
    await cached("allEvents", "t3", load);
    await db.execute(sql`insert into notifications (title, body, kind) values ('x', 'y', 'broadcast')`);
    await cached("allEvents", "t3", load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reloads once the entry is older than its max-age flag", async () => {
    const load = vi.fn(async () => "value");
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(t0);
    await cached("allEvents", "t4", load);
    vi.spyOn(Date, "now").mockReturnValue(t0 + CACHE_POLICY.allEvents.maxAgeMs - 1);
    await cached("allEvents", "t4", load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.spyOn(Date, "now").mockReturnValue(t0 + CACHE_POLICY.allEvents.maxAgeMs);
    await cached("allEvents", "t4", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("DATA_CACHE=off sends every read to the database", async () => {
    vi.stubEnv("DATA_CACHE", "off");
    const load = vi.fn(async () => "value");
    await cached("allEvents", "t5", load);
    await cached("allEvents", "t5", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps entries for different ids separate", async () => {
    expect(await cached("allEvents", "a", async () => "A")).toBe("A");
    expect(await cached("allEvents", "b", async () => "B")).toBe("B");
    expect(await cached("allEvents", "a", async () => "changed")).toBe("A");
  });
});

describe("cached reads stay correct end-to-end", () => {
  let admin: string;
  let guestCookie: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guestCookie = await loginAs("Guest");
  });

  it("a guest's own record reflects edits immediately (e.g. room changed in the dashboard)", async () => {
    const db = await getDb();
    const before = await getGuestFromCookieValue(token(guestCookie));
    expect(before?.lastName).toBe("Guest");
    // Same read again is served from cache…
    expect((await getGuestFromCookieValue(token(guestCookie)))?.accommodation.roomNumber).toBe(before?.accommodation.roomNumber);
    // …until the row changes.
    await db.execute(sql`update guests set room_number = 'Sea View 7' where last_name = 'Guest'`);
    expect((await getGuestFromCookieValue(token(guestCookie)))?.accommodation.roomNumber).toBe("Sea View 7");
  });

  it("revoking a session (token_version bump) takes effect on the next request despite the cache", async () => {
    const db = await getDb();
    expect(await getGuestFromCookieValue(token(guestCookie))).not.toBeNull();
    await db.execute(sql`update guests set token_version = token_version + 1 where last_name = 'Guest'`);
    expect(await getGuestFromCookieValue(token(guestCookie))).toBeNull();
  });

  it("a new event is visible on the next read, for guests and admins", async () => {
    const guest = (await getGuestFromCookieValue(token(admin)))!;
    const before = await listEventsForGuest(guest);
    const adminBefore = await listAllEvents();
    await createEvent(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Cache Check Dinner" }) }));
    const after = await listEventsForGuest(guest);
    expect(after.length).toBe(before.length + 1);
    expect(after.some((e) => e.title === "Cache Check Dinner")).toBe(true);
    expect((await listAllEvents()).length).toBe(adminBefore.length + 1);
  });

  afterAll(() => clearDataCache());
});
