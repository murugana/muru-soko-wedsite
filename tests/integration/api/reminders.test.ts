import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { events, guests, notifications } from "@/server/db/schema";
import { setPushSender } from "@/server/push";
import { runDueReminders } from "@/server/reminders";
import { GET as cron } from "@/app/api/cron/reminders/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { loginAs, req } from "./_helpers";

const sender = vi.fn(async () => ({}));

async function addEvent(slug: string, startsAt: Date, extra: Partial<typeof events.$inferInsert> = {}) {
  const db = await getDb();
  const [row] = await db
    .insert(events)
    .values({ slug, title: slug, category: "wedding", venueName: "Mandapam", startsAt, reminderMinutesBefore: 60, audience: ["marriage"], ...extra })
    .returning();
  return row;
}

describe("reminders cron", () => {
  beforeAll(() => setPushSender(sender));
  afterAll(() => setPushSender(null));
  beforeEach(async () => {
    await resetDbForTests();
    sender.mockClear();
  });

  it("requires the CRON_SECRET bearer token", async () => {
    expect((await cron(req("GET", "/api/cron/reminders"))).status).toBe(401);
    expect((await cron(req("GET", "/x", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const ok = await cron(req("GET", "/x", { headers: { authorization: "Bearer test-cron" } }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ sent: 0, events: [] });
  });

  it("503 when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cron(req("GET", "/x", { headers: { authorization: "Bearer " } }))).status).toBe(503);
    vi.unstubAllEnvs();
  });

  it("sends due reminders once, to guests who can see the event, and records them", async () => {
    // A wedding guest (invitation "marriage"); the seeded Guest/Admin have no devices.
    await (await getDb())
      .insert(guests)
      .values({ firstName: "W", lastName: "Wed", lastNameNormalized: "wed", phone: "5551111", phoneLast4: "1111", invitations: ["marriage"] });
    const guest = await loginAs("Wed", "1111");
    await subscribe(req("POST", "/x", { cookie: guest, body: { subscription: { endpoint: "https://p.example/1", keys: { p256dh: "p", auth: "a" } } } }));
    const now = new Date();
    const due = await addEvent("due-now", new Date(now.getTime() + 30 * 60_000));
    await addEvent("not-yet", new Date(now.getTime() + 3 * 3600_000));
    await addEvent("stale", new Date(now.getTime() - 30 * 60_000));
    await addEvent("unpublished", new Date(now.getTime() + 10 * 60_000), { published: false });
    await addEvent("no-reminder", new Date(now.getTime() + 10 * 60_000), { reminderMinutesBefore: null });
    await addEvent("vip-only", new Date(now.getTime() + 10 * 60_000), { audience: ["mehendi"] });

    const res = await cron(req("GET", "/x", { headers: { authorization: "Bearer test-cron" } }));
    const body = await res.json();
    expect(body.sent).toBe(2);
    expect(body.events.sort()).toEqual(["due-now", "vip-only"]);
    // the wedding guest isn't invited to the Mehendi-only event: only the due-now push
    expect(sender).toHaveBeenCalledTimes(1);
    expect(JSON.parse((sender.mock.calls[0] as unknown[])[1] as string)).toMatchObject({ title: "Reminder: due-now", url: "/#event-due-now" });

    const db = await getDb();
    const [row] = await db.select().from(events).where(eq(events.id, due.id));
    expect(row.reminderSentAt).not.toBeNull();
    const recorded = await db.select().from(notifications);
    expect(recorded.map((n) => n.kind)).toEqual(["reminder", "reminder"]);
    expect(recorded.find((n) => n.eventId === due.id)!.recipients).toBe(1);

    // second run: nothing
    expect(await (await cron(req("GET", "/x", { headers: { authorization: "Bearer test-cron" } }))).json()).toEqual({ sent: 0, events: [] });
  });

  it("is idempotent under concurrent runs", async () => {
    const now = new Date();
    for (let i = 0; i < 5; i++) await addEvent(`e${i}`, new Date(now.getTime() + 20 * 60_000));
    const results = await Promise.all([runDueReminders(now), runDueReminders(now), runDueReminders(now)]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(5);
    const db = await getDb();
    expect(await db.select().from(notifications)).toHaveLength(5);
  });
});
