/**
 * Notification history: GET /api/me/notifications (a guest pages back through everything they can see) and
 * GET /api/admin/notifications (every stored notification, by kind, or exactly what one guest can see).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { desc, sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { notificationVisibleTo, recordNotification } from "@/server/notifications";
import { GET as myNotifications } from "@/app/api/me/notifications/route";
import { GET as adminNotifications } from "@/app/api/admin/notifications/route";
import { GET as me } from "@/app/api/me/route";
import { PUT as putArrival } from "@/app/api/me/arrival/route";
import { POST as notify } from "@/app/api/admin/notify/route";
import { POST as remind } from "@/app/api/admin/notify/arrival-reminder/route";
import { POST as createEvent } from "@/app/api/admin/events/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { POST as createToken } from "@/app/api/admin/tokens/route";
import { encodeCursor } from "@/lib/notification-feed";
import type { AdminNotificationPage, GuestProfile, NotificationPage } from "@/lib/types";
import { eventBody, loginAs, req } from "./_helpers";

type Page = NotificationPage | AdminNotificationPage;

async function getPage(route: (r: Request) => Promise<Response>, path: string, auth: { cookie?: string; headers?: Record<string, string> }) {
  const res = await route(req("GET", path, auth));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Page;
}

/** Follow nextCursor to the end; returns every page. */
async function allPages(route: (r: Request) => Promise<Response>, base: string, auth: { cookie?: string; headers?: Record<string, string> }) {
  const pages: Page[] = [];
  let cursor: string | null = null;
  do {
    const sep = base.includes("?") ? "&" : "?";
    const page: Page = await getPage(route, cursor ? `${base}${sep}before=${cursor}` : base, auth);
    pages.push(page);
    cursor = page.nextCursor;
    expect(pages.length).toBeLessThan(50);
  } while (cursor);
  return pages;
}
const ids = (pages: Page[]) => pages.flatMap((p) => p.notifications.map((n) => n.id));

/** Every row, newest first by the exact (microsecond) sent_at, then id — ordered by Postgres itself. */
async function allRowsNewestFirst() {
  const db = await getDb();
  return db.select().from(notifications).orderBy(desc(notifications.sentAt), desc(notifications.id));
}

/** What the inbox rule says this guest can see, newest first — straight from the table. */
async function expectedFor(guest: GuestProfile) {
  return (await allRowsNewestFirst())
    .filter((r) => notificationVisibleTo({ kind: r.kind, audience: r.audience, recipientGuestIds: r.recipientGuestIds }, guest))
    .map((r) => r.id);
}

describe("notification history", () => {
  let admin: string;
  let mia: string; // mehendi
  let nora: string; // no invitation set
  let pat: string; // marriage, has a flight → never gets the arrival reminder
  let miaG: GuestProfile;
  let noraG: GuestProfile;
  let patG: GuestProfile;
  let adminG: GuestProfile;
  let secret: string;
  let reminderId: string;
  let noraOnlyId: string;
  let arrivalUpdateId: string;

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Mia", lastName: "Mehndi", phone: "+91 90000 11111", invitations: ["mehendi"] },
            { firstName: "Nora", lastName: "Noinvite", phone: "+91 90000 22222" },
            { firstName: "Pat", lastName: "Wedding", phone: "+91 90000 33333", invitations: ["marriage"], arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    mia = await loginAs("Mehndi", "1111");
    nora = await loginAs("Noinvite", "2222");
    pat = await loginAs("Wedding", "3333");
    const profile = async (cookie: string) => ((await (await me(req("GET", "/x", { cookie }))).json()) as { guest: GuestProfile }).guest;
    [miaG, noraG, patG, adminG] = await Promise.all([profile(mia), profile(nora), profile(pat), profile(admin)]);
    secret = ((await (await createToken(req("POST", "/x", { cookie: admin, body: { name: "history" } }))).json()) as { secret: string }).secret;

    const send = async (title: string, audience: string[]) => {
      const r = await notify(req("POST", "/x", { cookie: admin, body: { title, body: "b", audience } }));
      expect(r.status, await r.clone().text()).toBe(200);
    };
    // 35 to the Mehendi (more than a page), 3 to "No invitation set", 2 to the wedding.
    for (let i = 1; i <= 35; i++) await send(`Mehendi note ${i}`, ["mehendi"]);
    for (let i = 1; i <= 3; i++) await send(`Unset note ${i}`, ["none"]);
    for (let i = 1; i <= 2; i++) await send(`Wedding note ${i}`, ["marriage"]);
    // An event update for the Mehendi only.
    const ev = await createEvent(req("POST", "/x", { cookie: admin, body: { ...eventBody({ title: "Henna night", audience: ["mehendi"] }), notify: true } }));
    expect(ev.status).toBe(201);
    // Arrival reminder → every guest of a party without an answer (Mia, Nora, the seeded Admin + Guest; not Pat).
    const rr = await remind(req("POST", "/x", { cookie: admin, body: { title: "When do you land?" } }));
    expect(rr.status, await rr.clone().text()).toBe(200);
    reminderId = ((await rr.json()) as { notification: { id: string } }).notification.id;
    // A notification addressed to Nora alone.
    noraOnlyId = (await recordNotification({ title: "Just for Nora", body: "b", url: null, kind: "arrival-reminder", recipientGuestIds: [noraG.id], recipients: 0 })).id;
    // Several rows with the very same sent_at (ties must not be skipped or repeated across a page boundary).
    const same = new Date("2026-12-01T12:00:00.000Z");
    for (let i = 0; i < 6; i++) await recordNotification({ title: `Tie ${i}`, body: "b", url: null, kind: "broadcast", audience: ["mehendi"], recipients: 0, sentAt: same });
    // Rows written by direct SQL keep microseconds that a JS Date can't hold; the cursor must still be exact.
    const db0 = await getDb();
    for (const us of ["000100", "000200", "000300"])
      await db0.execute(sql.raw(`insert into notifications (title, body, kind, audience, sent_at) values ('Micro ${us}', 'b', 'broadcast', '{mehendi}', '2026-12-01 12:00:00.${us}+00')`));
    // Pat saves a new flight → an "arrival-update" addressed to the admins.
    const pr = await putArrival(req("PUT", "/x", { cookie: pat, body: { flightNumber: "EK 546", arrivalAt: "2026-12-07T22:05:00Z" } }));
    expect(pr.status).toBe(200);
    const db = await getDb();
    arrivalUpdateId = (await db.select().from(notifications)).find((r) => r.kind === "arrival-update")!.id;
  }, 120_000);

  describe("GET /api/me/notifications", () => {
    it("401 without a session; a bearer token is not a guest session", async () => {
      expect((await myNotifications(req("GET", "/x"))).status).toBe(401);
      expect((await myNotifications(req("GET", "/x", { headers: { authorization: `Bearer ${secret}` } }))).status).toBe(401);
    });

    it("400 for a bad cursor / limit", async () => {
      const res = await myNotifications(req("GET", "/x?before=nope&limit=0", { cookie: mia }));
      expect(res.status).toBe(400);
      expect((await res.json()).issues).toMatchObject({ before: expect.any(String), limit: expect.any(String) });
    });

    it("pages of 30, newest first, through everything the guest can see — complete, no repeats", async () => {
      const pages = await allPages(myNotifications, "/x", { cookie: mia });
      expect(pages[0].notifications).toHaveLength(30);
      expect(pages.at(-1)!.nextCursor).toBeNull();
      const got = ids(pages);
      expect(new Set(got).size).toBe(got.length);
      expect(got).toEqual(await expectedFor(miaG));
      // 35 Mehendi + 6 ties + 3 micro + event update + arrival reminder; none of the "none" / wedding ones.
      expect(got).toHaveLength(46);
      const titles = pages.flatMap((p) => p.notifications.map((n) => n.title));
      expect(titles).toContain("Mehendi note 1");
      expect(titles).toContain("New: Henna night");
      expect(titles).not.toContain("Unset note 1");
      expect(titles).not.toContain("Wedding note 1");
      // Guests never get recipient lists.
      expect(JSON.stringify(pages)).not.toContain("recipientGuestIds");
    });

    it("small pages across the same-instant ties are still complete and in order", async () => {
      const pages = await allPages(myNotifications, "/x?limit=4", { cookie: mia });
      expect(pages.length).toBe(12);
      expect(ids(pages)).toEqual(await expectedFor(miaG));
    });

    it("targeted notifications: only their recipients see them", async () => {
      const miaIds = ids(await allPages(myNotifications, "/x", { cookie: mia }));
      const noraIds = ids(await allPages(myNotifications, "/x", { cookie: nora }));
      const patIds = ids(await allPages(myNotifications, "/x", { cookie: pat }));
      expect(miaIds).toContain(reminderId);
      expect(noraIds).toContain(reminderId);
      expect(patIds).not.toContain(reminderId); // Pat has a flight
      expect(noraIds).toContain(noraOnlyId);
      expect(miaIds).not.toContain(noraOnlyId);
      expect(patIds).not.toContain(noraOnlyId);
      expect(patIds).not.toContain(arrivalUpdateId); // admins only, even for the guest who saved
      expect(noraIds).toEqual(await expectedFor(noraG));
      expect(patIds).toEqual(await expectedFor(patG));
    });

    it("stays stable when new notifications arrive between pages (and the first page shows them right away)", async () => {
      const first = await getPage(myNotifications, "/x", { cookie: mia });
      await recordNotification({ title: "Brand new", body: "b", url: null, kind: "broadcast", audience: ["mehendi"], recipients: 0 });
      const rest = await allPages(myNotifications, `/x?before=${first.nextCursor}`, { cookie: mia });
      const got = [...first.notifications.map((n) => n.id), ...ids(rest)];
      const expected = await expectedFor(miaG);
      expect(got).toEqual(expected.slice(1)); // everything except the new one, nothing repeated or skipped
      const fresh = await getPage(myNotifications, "/x", { cookie: mia }); // cache invalidated by the notifications stamp
      expect(fresh.notifications[0].title).toBe("Brand new");
    });

    it("a cursor pointing past the oldest row returns an empty last page", async () => {
      const cursor = encodeCursor({ sentAt: "2000-01-01T00:00:00Z", id: "00000000-0000-4000-8000-000000000000" });
      const page = await getPage(myNotifications, `/x?before=${cursor}`, { cookie: mia });
      expect(page).toEqual({ notifications: [], nextCursor: null });
    });
  });

  describe("GET /api/admin/notifications", () => {
    it("401 without login, 403 for guests, 401 for a bad token; an API token works", async () => {
      expect((await adminNotifications(req("GET", "/x"))).status).toBe(401);
      expect((await adminNotifications(req("GET", "/x", { cookie: mia }))).status).toBe(403);
      expect((await adminNotifications(req("GET", "/x", { headers: { authorization: "Bearer mst_nope" } }))).status).toBe(401);
      const viaToken = await getPage(adminNotifications, "/x", { headers: { authorization: `Bearer ${secret}` } });
      expect(viaToken.notifications).toHaveLength(30);
    });

    it("400 for a bad guestId / kind; 404 for an unknown guest", async () => {
      const bad = await adminNotifications(req("GET", "/x?guestId=42&kind=spam", { cookie: admin }));
      expect(bad.status).toBe(400);
      expect((await bad.json()).issues).toMatchObject({ guestId: expect.any(String), kind: expect.any(String) });
      expect((await adminNotifications(req("GET", "/x?guestId=00000000-0000-4000-8000-000000000000", { cookie: admin }))).status).toBe(404);
    });

    it("all: every stored notification, newest first, with targeted recipients named", async () => {
      const pages = (await allPages(adminNotifications, "/x", { cookie: admin })) as AdminNotificationPage[];
      expect(ids(pages)).toEqual((await allRowsNewestFirst()).map((r) => r.id));
      const all = pages.flatMap((p) => p.notifications);
      const reminder = all.find((n) => n.id === reminderId)!;
      expect(reminder.recipientNames).toEqual(expect.arrayContaining(["Mia Mehndi", "Nora Noinvite"]));
      expect(reminder.recipientNames).not.toContain("Pat Wedding");
      expect(all.find((n) => n.id === noraOnlyId)).toMatchObject({ recipientGuestIds: [noraG.id], recipientNames: ["Nora Noinvite"] });
      expect(all.find((n) => n.id === arrivalUpdateId)!.recipientGuestIds).toContain(adminG.id);
      expect(all.find((n) => n.title === "Unset note 1")).toMatchObject({ audience: ["none"], recipientGuestIds: [] });
      expect(pages.every((p) => p.guest === null)).toBe(true);
    });

    it("kind filter: only that kind (and paging within it)", async () => {
      const pages = (await allPages(adminNotifications, "/x?kind=arrival-reminder&limit=1", { cookie: admin })) as AdminNotificationPage[];
      const kinds = pages.flatMap((p) => p.notifications.map((n) => n.kind));
      expect(kinds).toEqual(["arrival-reminder", "arrival-reminder"]);
      const updates = await getPage(adminNotifications, "/x?kind=arrival-update", { cookie: admin });
      expect(updates.notifications.map((n) => n.id)).toEqual([arrivalUpdateId]);
    });

    it("by guest: exactly that guest's inbox (same rule, same order), incl. the arrival reminder addressed to them", async () => {
      for (const [g, cookie] of [
        [miaG, mia],
        [noraG, nora],
        [patG, pat],
        [adminG, admin],
      ] as const) {
        const byGuest = (await allPages(adminNotifications, `/x?guestId=${g.id}`, { cookie: admin })) as AdminNotificationPage[];
        const inbox = await allPages(myNotifications, "/x", { cookie });
        expect(ids(byGuest), g.firstName).toEqual(ids(inbox));
        expect(byGuest[0].guest).toMatchObject({ id: g.id, firstName: g.firstName });
      }
      const nora1 = ids(await allPages(adminNotifications, `/x?guestId=${noraG.id}`, { cookie: admin }));
      expect(nora1).toContain(reminderId);
      expect(nora1).toContain(noraOnlyId);
    });

    it("by guest + kind", async () => {
      const page = await getPage(adminNotifications, `/x?guestId=${miaG.id}&kind=event-update`, { cookie: admin });
      expect(page.notifications.map((n) => n.title)).toEqual(["New: Henna night"]);
      const none = await getPage(adminNotifications, `/x?guestId=${patG.id}&kind=arrival-reminder`, { cookie: admin });
      expect(none.notifications).toEqual([]);
    });

    it("the admin's own inbox ('My notifications') has the arrival update but not reminders addressed to others", async () => {
      const mine = ids(await allPages(myNotifications, "/x", { cookie: admin }));
      expect(mine).toContain(arrivalUpdateId);
      expect(mine).not.toContain(noraOnlyId);
      expect(mine).toEqual(await expectedFor(adminG));
    });
  });
});
