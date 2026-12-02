import { E2E_EVENT_INVITATION, expect, loginViaApi, test, uid } from "./support/fixtures";
import { E2E_ENV } from "./support/env";

const auth = (secret: string) => ({ Authorization: `Bearer ${secret}` });

test.describe("cron reminders", () => {
  test("401 without / with a wrong bearer token", async ({ request }) => {
    expect((await request.get("/api/cron/reminders")).status()).toBe(401);
    expect((await request.get("/api/cron/reminders", { headers: auth("wrong") })).status()).toBe(401);
    expect((await request.get("/api/cron/reminders", { headers: { Authorization: E2E_ENV.CRON_SECRET } })).status()).toBe(401);
  });

  test("a due reminder is sent once and lands in the inbox of guests invited to the event", async ({ page, request, makeGuest, createEvent }) => {
    const g = await makeGuest({ invitations: [E2E_EVENT_INVITATION] });
    // Starts in 20 minutes with a 30-minute reminder → due right now (real server clock).
    const startsAt = new Date(Date.now() + 20 * 60_000).toISOString();
    const ev = await createEvent({ title: `Haldi ${uid()}`, startsAt, reminderMinutesBefore: 30, venueName: "Garden" }) // for E2E_EVENT_INVITATION;
    // A far-future reminder for the same audience must NOT be sent.
    const later = await createEvent({ title: `Later ${uid()}`, startsAt: new Date(Date.now() + 5 * 3600_000).toISOString(), reminderMinutesBefore: 30 });

    const first = await request.get("/api/cron/reminders", { headers: auth(E2E_ENV.CRON_SECRET) });
    expect(first.status()).toBe(200);
    const body = (await first.json()) as { sent: number; events: string[] };
    expect(body.sent).toBe(body.events.length);
    expect(body.events).not.toContain(later.slug);
    // Other workers may hit the endpoint concurrently; if one of them claimed our event first it is not in
    // *this* response, but it must have been sent exactly once (checked via the inbox below).
    if (!body.events.includes(ev.slug)) test.info().annotations.push({ type: "note", description: "claimed by a concurrent cron call" });

    const second = (await (await request.get("/api/cron/reminders", { headers: auth(E2E_ENV.CRON_SECRET) })).json()) as { events: string[] };
    expect(second.events).not.toContain(ev.slug);

    await loginViaApi(page, g.lastName, g.last4);
    const inbox = ((await (await page.request.get("/api/notifications")).json()).notifications as { title: string; kind: string; url: string; body: string }[]).filter(
      (n) => n.title === `Reminder: ${ev.title}`,
    );
    expect(inbox).toHaveLength(1);
    expect(inbox[0].kind).toBe("reminder");
    expect(inbox[0].url).toBe(`/#event-${ev.slug}`);
    expect(inbox[0].body).toMatch(/Starts in (19|20) min .* IST\) · Garden/);

    await page.goto("/notifications");
    const item = page.getByRole("region", { name: "Inbox" }).locator("li", { hasText: `Reminder: ${ev.title}` });
    await expect(item).toBeVisible();
    await expect(item).toContainText("Reminder");

    // The seeded Guest (not invited to social-mixer events) does not get it.
    await page.context().clearCookies();
    await loginViaApi(page, "Guest");
    const guestInbox = (await (await page.request.get("/api/notifications")).json()).notifications as { title: string }[];
    expect(guestInbox.map((n) => n.title)).not.toContain(`Reminder: ${ev.title}`);
  });
});
