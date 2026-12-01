import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/server/db";
import { setPushSender } from "@/server/push";
import { TEST_AUDIENCE_TAG } from "@/server/admin-tools";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as testPush } from "@/app/api/admin/test/push/route";
import { POST as runReminders } from "@/app/api/admin/test/reminders/route";
import { POST as testEvent } from "@/app/api/admin/test/event/route";
import { POST as testReminder } from "@/app/api/admin/events/[id]/test-reminder/route";
import { POST as createEvent } from "@/app/api/admin/events/route";
import { GET as guestEvents } from "@/app/api/events/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { ctx, eventBody, loginAs, req } from "./_helpers";

const sub = (n: number) => ({ subscription: { endpoint: `https://fcm.example/t${n}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });

describe("admin test tools API", () => {
  let admin: string;
  let guest: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const sentTo = () => sender.mock.calls.map((c) => c[0].endpoint);

  beforeAll(async () => {
    await resetDbForTests();
    setPushSender(sender);
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("all routes are admin-only (401 / 403)", async () => {
    const calls = [
      () => testPush(req("POST", "/x")),
      () => runReminders(req("POST", "/x")),
      () => testEvent(req("POST", "/x", { body: { startsInMinutes: 10, reminderMinutesBefore: 5 } })),
      () => testReminder(req("POST", "/x"), ctx("00000000-0000-0000-0000-000000000000")),
    ];
    for (const call of calls) expect((await call()).status).toBe(401);
    expect((await testPush(req("POST", "/x", { cookie: guest }))).status).toBe(403);
    expect((await runReminders(req("POST", "/x", { cookie: guest }))).status).toBe(403);
    expect(
      (await testEvent(req("POST", "/x", { cookie: guest, body: { startsInMinutes: 10, reminderMinutesBefore: 5 } }))).status,
    ).toBe(403);
  });

  it("test push with no registered devices says so", async () => {
    const { result } = await (await testPush(req("POST", "/x", { cookie: admin }))).json();
    expect(result).toMatchObject({ devices: 0, delivered: 0 });
    expect(sender).not.toHaveBeenCalled();
  });

  it("test push goes to the admin's devices only, never to guests, and isn't put in any inbox", async () => {
    await subscribe(req("POST", "/x", { cookie: admin, body: sub(1) }));
    await subscribe(req("POST", "/x", { cookie: guest, body: sub(2) }));
    const { result } = await (await testPush(req("POST", "/x", { cookie: admin }))).json();
    expect(result).toMatchObject({ devices: 1, delivered: 1, failed: 0, pushDisabled: false });
    expect(sentTo()).toEqual(["https://fcm.example/t1"]);
    expect(JSON.parse(sender.mock.calls[0][1])).toMatchObject({ title: "Test notification", url: "/admin#test" });
    const { notifications } = await (await inbox(req("GET", "/x", { cookie: admin }))).json();
    expect(notifications).toHaveLength(0);
  });

  it("test reminder previews an event's reminder on the admin's devices without marking it sent", async () => {
    const created = await createEvent(req("POST", "/x", { cookie: admin, body: eventBody({ title: "Sangeet", reminderMinutesBefore: 60 }) }));
    const { event } = await created.json();
    sender.mockClear();
    const res = await testReminder(req("POST", "/x", { cookie: admin }), ctx(event.id));
    expect(res.status).toBe(200);
    expect(sentTo()).toEqual(["https://fcm.example/t1"]);
    const payload = JSON.parse(sender.mock.calls[0][1]);
    expect(payload.title).toBe("Reminder: Sangeet");
    expect(payload.body).toMatch(/^\[Test\] /);
    // Not marked sent: the real reminder will still go out later.
    const { events } = await (await guestEvents(req("GET", "/x", { cookie: admin }))).json();
    expect(events.find((e: { id: string }) => e.id === event.id).reminderSentAt).toBeNull();
    expect((await testReminder(req("POST", "/x", { cookie: admin }), ctx("not-a-uuid"))).status).toBe(404);
  });

  it("test event validates its input", async () => {
    const bad = await testEvent(req("POST", "/x", { cookie: admin, body: { startsInMinutes: 5, reminderMinutesBefore: 10 } }));
    expect(bad.status).toBe(400);
    expect((await testEvent(req("POST", "/x", { cookie: admin, body: { startsInMinutes: 0, reminderMinutesBefore: 0 } }))).status).toBe(400);
  });

  it("test event is admin-only; its reminder fires via the reminder check and reaches only admins", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t0 = new Date("2026-12-05T10:00:00.000Z");
      vi.setSystemTime(t0);
      const res = await testEvent(req("POST", "/x", { cookie: admin, body: { startsInMinutes: 10, reminderMinutesBefore: 5 } }));
      expect(res.status).toBe(201);
      const { event } = await res.json();
      expect(event.audience).toEqual([TEST_AUDIENCE_TAG]);
      expect(event.published).toBe(true);
      expect(new Date(event.startsAt).getTime() - t0.getTime()).toBe(10 * 60_000);

      // Guests can't see it.
      const guestView = await (await guestEvents(req("GET", "/x", { cookie: guest }))).json();
      expect(guestView.events.some((e: { id: string }) => e.id === event.id)).toBe(false);

      // Not due yet (reminder is at +5 min).
      sender.mockClear();
      vi.setSystemTime(new Date(t0.getTime() + 4 * 60_000));
      expect(await (await runReminders(req("POST", "/x", { cookie: admin }))).json()).toEqual({ sent: 0, events: [] });

      // Due: sent to admins only, once.
      vi.setSystemTime(new Date(t0.getTime() + 5 * 60_000));
      const ran = await (await runReminders(req("POST", "/x", { cookie: admin }))).json();
      expect(ran.events).toContain(event.slug);
      expect(sentTo()).toEqual(["https://fcm.example/t1"]);
      expect(await (await runReminders(req("POST", "/x", { cookie: admin }))).json()).toEqual({ sent: 0, events: [] });

      // Recorded for admins, hidden from guests' inbox.
      const adminInbox = await (await inbox(req("GET", "/x", { cookie: admin }))).json();
      expect(adminInbox.notifications.some((n: { kind: string; eventId: string }) => n.kind === "reminder" && n.eventId === event.id)).toBe(true);
      const guestInbox = await (await inbox(req("GET", "/x", { cookie: guest }))).json();
      expect(guestInbox.notifications.some((n: { eventId: string }) => n.eventId === event.id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
