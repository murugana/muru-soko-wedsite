import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/server/db";
import { setPushSender } from "@/server/push";
import { GET as listAdmin, POST as create } from "@/app/api/admin/events/route";
import { DELETE as del, GET as getOne, PATCH as patch } from "@/app/api/admin/events/[id]/route";
import { GET as guestEvents } from "@/app/api/events/route";
import { GET as guestNotifications } from "@/app/api/notifications/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as createGuest } from "@/app/api/admin/guests/route";
import { ctx, eventBody, loginAs, req } from "./_helpers";

const sender = vi.fn(async () => ({}));

describe("admin events API", () => {
  let admin: string;
  let guest: string;

  beforeAll(async () => {
    await resetDbForTests();
    setPushSender(sender);
    admin = await loginAs("Admin");
    // A wedding guest (invitation "marriage"): sees the events for "marriage" only.
    const res = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "M", lastName: "Marr", phone: "555-1111", invitations: ["marriage"] } }));
    expect(res.status).toBe(201);
    guest = await loginAs("Marr", "1111");
  });
  afterAll(() => setPushSender(null));

  it("401 when logged out, 403 for guests", async () => {
    expect((await listAdmin(req("GET", "/api/admin/events"))).status).toBe(401);
    expect((await listAdmin(req("GET", "/api/admin/events", { cookie: guest }))).status).toBe(403);
    expect((await create(req("POST", "/api/admin/events", { cookie: guest, body: eventBody() }))).status).toBe(403);
    expect((await patch(req("PATCH", "/x", { cookie: guest, body: {} }), ctx("x"))).status).toBe(403);
    expect((await del(req("DELETE", "/x"), ctx("x"))).status).toBe(401);
  });

  it("creates events with unique auto slugs", async () => {
    const r1 = await create(req("POST", "/api/admin/events", { cookie: admin, body: eventBody({ title: "Beach Party!" }) }));
    expect(r1.status).toBe(201);
    const e1 = (await r1.json()).event;
    expect(e1).toMatchObject({ slug: "beach-party", title: "Beach Party!", reminderSentAt: null, published: true });
    const e2 = (await (await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Beach Party" }) }))).json()).event;
    expect(e2.slug).toBe("beach-party-2");
    const dup = await create(req("POST", "/x", { cookie: admin, body: eventBody({ slug: "beach-party" }) }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).issues.slug).toBeTruthy();
  });

  it("validates input", async () => {
    const res = await create(
      req("POST", "/x", { cookie: admin, body: eventBody({ title: "", category: "party", endsAt: "2026-12-09T10:00:00Z" }) }),
    );
    expect(res.status).toBe(400);
    const { issues } = await res.json();
    expect(Object.keys(issues)).toEqual(expect.arrayContaining(["title", "category"]));
    const bad = await create(req("POST", "/x", { cookie: admin, body: eventBody({ endsAt: "2026-12-09T10:00:00Z" }) }));
    expect((await bad.json()).issues.endsAt).toBeTruthy();
  });

  it("an event needs at least one invitation from the list (no implicit everyone)", async () => {
    const issue = async (body: Record<string, unknown>) => {
      const res = await create(req("POST", "/x", { cookie: admin, body: eventBody(body) }));
      expect(res.status).toBe(400);
      return (await res.json()).issues.audience as string;
    };
    expect(await issue({ audience: [] })).toBe("Choose at least one invitation");
    const missing = { ...eventBody() } as Record<string, unknown>;
    delete missing.audience;
    const res = await create(req("POST", "/x", { cookie: admin, body: missing }));
    expect(res.status).toBe(400);
    expect((await res.json()).issues.audience).toBeTruthy();
    expect(await issue({ audience: ["family"] })).toBe("Unknown invitation “family”. Use one of: marriage, reception, resort-events, social-mixer, mehendi");
    // A leftover retired "all" is read as every invitation.
    const everyone = await (await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Everyone", audience: ["all"] }) }))).json();
    expect(everyone.event.audience).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(everyone.event.id))).status).toBe(204);
    const { event } = await (await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Valid", audience: ["Mehendi", "mehendi"] }) }))).json();
    expect(event.audience).toEqual(["mehendi"]);
    const p = await patch(req("PATCH", "/x", { cookie: admin, body: { audience: [] } }), ctx(event.id));
    expect(p.status).toBe(400);
    expect((await p.json()).issues.audience).toBe("Choose at least one invitation");
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(event.id))).status).toBe(204);
  });

  it("guest listing is published-only, invitation-filtered and sorted", async () => {
    await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Secret", published: false, startsAt: "2026-12-08T01:00:00Z", endsAt: null }) }));
    await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Mehendi Only", audience: ["mehendi"], startsAt: "2026-12-08T02:00:00Z", endsAt: null }) }));
    await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Early", startsAt: "2026-12-07T02:00:00Z", endsAt: null }) }));

    const g = (await (await guestEvents(req("GET", "/api/events", { cookie: guest }))).json()).events;
    const titles = g.map((e: { title: string }) => e.title);
    expect(titles).not.toContain("Secret");
    expect(titles).not.toContain("Mehendi Only");
    expect(titles[0]).toBe("Early");

    const a = (await (await guestEvents(req("GET", "/api/events", { cookie: admin }))).json()).events;
    expect(a.map((e: { title: string }) => e.title)).toContain("Mehendi Only");
    expect(a.map((e: { title: string }) => e.title)).not.toContain("Secret");

    const all = (await (await listAdmin(req("GET", "/x", { cookie: admin }))).json()).events;
    expect(all.map((e: { title: string }) => e.title)).toContain("Secret");
    const starts = all.map((e: { startsAt: string }) => e.startsAt);
    expect([...starts].sort()).toEqual(starts);

    // a Mehendi invitee sees it (legacy field name `tags` still accepted), and so does the seeded Guest (every invitation)
    const fam = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "F", lastName: "Fam", phone: "555-4321", tags: ["mehendi"] } }));
    expect(fam.status).toBe(201);
    const famCookie = await loginAs("Fam", "4321");
    const f = (await (await guestEvents(req("GET", "/api/events", { cookie: famCookie }))).json()).events;
    expect(f.map((e: { title: string }) => e.title)).toEqual(["Mehendi Only"]); // NOT the "marriage" events
    const everything = (await (await guestEvents(req("GET", "/api/events", { cookie: await loginAs("Guest") }))).json()).events;
    expect(everything.map((e: { title: string }) => e.title)).toContain("Mehendi Only");
  });

  it("PATCH updates, resets reminderSentAt on time/reminder change, and 404s", async () => {
    const { event } = await (await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Patch Me" }) }))).json();
    // simulate a sent reminder
    const { getDb } = await import("@/server/db");
    const { events } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    await db.update(events).set({ reminderSentAt: new Date() }).where(eq(events.id, event.id));

    let res = await patch(req("PATCH", "/x", { cookie: admin, body: { venueName: "Hall" } }), ctx(event.id));
    let updated = (await res.json()).event;
    expect(updated.venueName).toBe("Hall");
    expect(updated.reminderSentAt).not.toBeNull();

    res = await patch(req("PATCH", "/x", { cookie: admin, body: { startsAt: "2026-12-09T14:00:00.000Z" } }), ctx(event.id));
    updated = (await res.json()).event;
    expect(updated.startsAt).toBe("2026-12-09T14:00:00.000Z");
    expect(updated.reminderSentAt).toBeNull();

    await db.update(events).set({ reminderSentAt: new Date() }).where(eq(events.id, event.id));
    updated = (await (await patch(req("PATCH", "/x", { cookie: admin, body: { reminderMinutesBefore: 10 } }), ctx(event.id))).json()).event;
    expect(updated.reminderSentAt).toBeNull();

    const one = await getOne(req("GET", "/x", { cookie: admin }), ctx(event.id));
    expect((await one.json()).event.reminderMinutesBefore).toBe(10);

    expect((await patch(req("PATCH", "/x", { cookie: admin, body: { title: "x" } }), ctx("00000000-0000-4000-8000-000000000000"))).status).toBe(404);
    expect((await patch(req("PATCH", "/x", { cookie: admin, body: { title: "x" } }), ctx("not-a-uuid"))).status).toBe(404);
    expect((await patch(req("PATCH", "/x", { cookie: admin, body: { endsAt: "2020-01-01T00:00:00Z" } }), ctx(event.id))).status).toBe(400);
  });

  it("notify:true pushes an event-update to the audience and records it", async () => {
    await subscribe(req("POST", "/x", { cookie: guest, body: { subscription: { endpoint: "https://push.example/g1", keys: { p256dh: "p", auth: "a" } } } }));
    sender.mockClear();
    const res = await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Surprise", notify: true }) }));
    const { event } = await res.json();
    expect(sender).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((sender.mock.calls[0] as unknown[])[1] as string);
    expect(payload).toMatchObject({ title: "New: Surprise", url: `/#event-${event.slug}` });

    sender.mockClear();
    await patch(req("PATCH", "/x", { cookie: admin, body: { audience: ["mehendi"], notify: true } }), ctx(event.id));
    expect(sender).not.toHaveBeenCalled(); // the wedding guest isn't invited to the Mehendi

    const inbox = (await (await guestNotifications(req("GET", "/x", { cookie: guest }))).json()).notifications;
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ kind: "event-update", eventId: event.id, recipients: 1 });
    const adminInbox = (await (await guestNotifications(req("GET", "/x", { cookie: admin }))).json()).notifications;
    expect(adminInbox).toHaveLength(2);
    expect(adminInbox[0].title).toBe("Updated: Surprise");
  });

  it("DELETE removes the event", async () => {
    const { event } = await (await create(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Gone" }) }))).json();
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(event.id))).status).toBe(204);
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(event.id))).status).toBe(404);
    expect((await getOne(req("GET", "/x", { cookie: admin }), ctx(event.id))).status).toBe(404);
  });
});
