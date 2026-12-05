/**
 * Invitations against the seeded events (content/seed/events.json): the Mehendi (invitation "mehendi", Dec 8,
 * off-property), the mixer/games ("resort-events", mixer also "social-mixer"), the wedding + lunch ("marriage") and the
 * reception ("reception"). Everything that depends on which events a guest is invited to — the header date
 * range cookie, /api/events, .ics downloads, reminders, event-update pushes and the inbox — follows the guest's
 * invitations; a guest with none is invited to the reception only; "all" sees everything. Admins see everything.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) }),
}));

import { getDb, resetDbForTests } from "@/server/db";
import { seedEventsIfEmpty } from "@/server/db/seed-data";
import { setPushSender } from "@/server/push";
import { runDueReminders } from "@/server/reminders";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as eventsRoute } from "@/app/api/events/route";
import { GET as notificationsRoute } from "@/app/api/notifications/route";
import { PATCH as patchEvent } from "@/app/api/admin/events/[id]/route";
import { POST as upsertGuests } from "@/app/api/admin/guests/upsert/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { GET as calendar } from "@/app/calendar/[slug]/route";
import type { WeddingEvent } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const sender = vi.fn(async (..._args: unknown[]) => ({}));
const slugCtx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const useSession = (cookie: string) => {
  jar.clear();
  jar.set("ms_session", cookie.replace(/^ms_session=/, ""));
};
const pushedTo = () => sender.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint).sort();

async function loginCookies(lastName: string, last4 = "0000") {
  const res = await loginRoute(req("POST", "/api/auth/login", { body: { lastName, phoneLast4: last4 } }));
  expect(res.status).toBe(200);
  return res.headers.getSetCookie();
}
const datesCookie = (cookies: string[]) => {
  const c = cookies.find((x) => x.startsWith("ms_dates="));
  return c ? decodeURIComponent(c.split(";")[0].slice("ms_dates=".length)) : undefined;
};

describe("invitations against the seeded events", () => {
  let admin: string;
  let invited: string;
  let uninvited: string;
  let nobody: string;

  beforeAll(async () => {
    await resetDbForTests();
    await seedEventsIfEmpty(await getDb());
    setPushSender(sender);
    admin = await loginAs("Admin");
    const guests = [
      { firstName: "Mira", lastName: "Invited", phone: "+15550004321", invitations: ["marriage", "reception", "Mehendi"] },
      { firstName: "Ulla", lastName: "Uninvited", phone: "+15550008765", invitations: ["marriage", "reception", "resort-events"] },
      { firstName: "Nora", lastName: "Nobody", phone: "+15550001357", invitations: [] },
      { firstName: "Max", lastName: "Mixer", phone: "+15550002468", invitations: ["social-mixer"] },
      { firstName: "Mo", lastName: "Mehonly", phone: "+15550003579", invitations: ["mehendi"] },
      { firstName: "Rae", lastName: "Reconly", phone: "+15550009753", invitations: ["reception"] },
    ];
    const imported = await upsertGuests(req("POST", "/api/admin/guests/upsert", { cookie: admin, body: { guests } }));
    expect(imported.status).toBe(200);
    invited = await loginAs("Invited", "4321");
    uninvited = await loginAs("Uninvited", "8765");
    nobody = await loginAs("Nobody", "1357");
    for (const [cookie, n] of [[invited, 1], [uninvited, 2], [admin, 3]] as const) {
      const body = { subscription: { endpoint: `https://push.example/${n}`, keys: { p256dh: "p", auth: "a" } } };
      expect((await subscribe(req("POST", "/api/push/subscribe", { cookie, body }))).status).toBe(201);
    }
    const body = { subscription: { endpoint: "https://push.example/4", keys: { p256dh: "p", auth: "a" } } };
    expect((await subscribe(req("POST", "/api/push/subscribe", { cookie: nobody, body }))).status).toBe(201);
  });
  afterAll(() => setPushSender(null));

  it("login stores the guest's own date range in the UI-only ms_dates cookie (not HttpOnly)", async () => {
    const inv = await loginCookies("Invited", "4321");
    expect(datesCookie(inv)).toBe("December 8 – 10, 2026");
    expect(inv.find((c) => c.startsWith("ms_dates="))).not.toContain("HttpOnly");
    expect(datesCookie(await loginCookies("Uninvited", "8765"))).toBe("December 9 – 10, 2026"); // site.json wording
    expect(datesCookie(await loginCookies("Nobody", "1357"))).toBe("December 9 – 10, 2026");
    expect(datesCookie(await loginCookies("Mehonly", "3579"))).toBe("December 8 – 10, 2026");
    expect(datesCookie(await loginCookies("Mixer", "2468"))).toBe("December 9 – 10, 2026"); // the Dec 8 mixer doesn't widen it
    expect(datesCookie(await loginCookies("Guest"))).toBe("December 8 – 10, 2026"); // test account: "all"
    expect(datesCookie(await loginCookies("Admin"))).toBe("December 8 – 10, 2026");
  });

  it("login stores where the guest stays in the UI-only ms_stay cookie (for the static /transport page)", async () => {
    const stay = (cookies: string[]) => cookies.find((c) => c.startsWith("ms_stay="));
    // Seeded Guest stays at the resort, but the seeded Reception is off-property → "resort-away".
    const guest = stay(await loginCookies("Guest"));
    expect(guest).toMatch(/^ms_stay=resort-away;/);
    expect(guest).not.toContain("HttpOnly");
    // Not staying at the resort → no hint (a leftover one is cleared).
    expect(stay(await loginCookies("Uninvited", "8765"))).toMatch(/^ms_stay=;.*Max-Age=0/);
  });

  it("logout clears the dates and stay cookies", async () => {
    const res = await logoutRoute(req("POST", "/api/auth/logout", { cookie: invited }));
    expect(res.headers.getSetCookie().find((c) => c.startsWith("ms_dates="))).toMatch(/^ms_dates=;.*Max-Age=0/);
    expect(res.headers.getSetCookie().find((c) => c.startsWith("ms_stay="))).toMatch(/^ms_stay=;.*Max-Age=0/);
  });

  it("/api/events: each guest sees exactly the events of their invitations", async () => {
    const slugs = async (cookie: string) =>
      ((await (await eventsRoute(req("GET", "/api/events", { cookie }))).json()).events as WeddingEvent[]).map((e) => e.slug);
    expect(await slugs(invited)).toContain("mehendi");
    expect(await slugs(admin)).toContain("mehendi");
    const other = await slugs(uninvited);
    expect(other).not.toContain("mehendi");
    expect(other).toEqual(["beach-games", "welcome-mixer", "muhurtham", "wedding-lunch", "reception"]);
    expect(await slugs(invited)).toEqual(["mehendi", "muhurtham", "wedding-lunch", "reception"]);
    expect(await slugs(nobody)).toEqual(["reception"]); // no invitation set → reception only
    expect(await slugs(await loginAs("Reconly", "9753"))).toEqual(["reception"]);
    expect(await slugs(await loginAs("Mixer", "2468"))).toEqual(["welcome-mixer"]);
    expect(await slugs(await loginAs("Mehonly", "3579"))).toEqual(["mehendi"]); // NOT implicitly everything
    expect(await slugs(await loginAs("Guest"))).toEqual(["mehendi", "beach-games", "welcome-mixer", "muhurtham", "wedding-lunch", "reception"]);
  });

  it(".ics: invitees can download the Mehendi; others get 404 and it is not in their 'all' calendar", async () => {
    useSession(invited);
    const own = await calendar(new Request("http://x/calendar/mehendi"), slugCtx("mehendi"));
    expect(own.status).toBe(200);
    const ics = await own.text();
    expect(ics).toContain("SUMMARY:Mehendi");
    expect(ics).toContain("DTSTART:20261208T103000Z"); // 4:00 PM IST
    expect(await (await calendar(new Request("http://x/calendar/all"), slugCtx("all"))).text()).toContain("SUMMARY:Mehendi");

    useSession(uninvited);
    expect((await calendar(new Request("http://x/calendar/mehendi"), slugCtx("mehendi"))).status).toBe(404);
    const all = await (await calendar(new Request("http://x/calendar/all"), slugCtx("all"))).text();
    expect(all).not.toContain("Mehendi");
    expect(all.match(/BEGIN:VEVENT/g)).toHaveLength(5);
  });

  it("the reception reminder goes to everyone who can see it, incl. guests with no invitation", async () => {
    sender.mockClear();
    const result = await runDueReminders(new Date("2026-12-10T18:15:00+05:30")); // 45 min before, reminder is 60
    expect(result.events).toEqual(["reception"]);
    expect(pushedTo()).toEqual(["https://push.example/1", "https://push.example/2", "https://push.example/3", "https://push.example/4"]);
    // …and lands in their inboxes.
    const inbox = async (cookie: string) => (await (await notificationsRoute(req("GET", "/x", { cookie }))).json()).notifications as { title: string }[];
    expect((await inbox(nobody)).map((n) => n.title)).toContain("Reminder: Reception");
    expect((await inbox(await loginAs("Mixer", "2468"))).map((n) => n.title)).not.toContain("Reminder: Reception");
  });

  it("the Mehendi reminder goes only to invitees (and admins)", async () => {
    sender.mockClear();
    const result = await runDueReminders(new Date("2026-12-08T15:15:00+05:30")); // 45 min before, reminder is 60
    expect(result.events).toEqual(["mehendi"]);
    expect(pushedTo()).toEqual(["https://push.example/1", "https://push.example/3"]);
    expect(JSON.parse(sender.mock.calls[0][1] as string)).toMatchObject({ title: "Reminder: Mehendi", url: "/#event-mehendi" });
  });

  it("an event-update push about the Mehendi reaches only invitees (and admins)", async () => {
    sender.mockClear();
    const list = (await (await eventsRoute(req("GET", "/api/events", { cookie: admin }))).json()).events as WeddingEvent[];
    const mehendi = list.find((e) => e.slug === "mehendi")!;
    const res = await patchEvent(
      req("PATCH", `/api/admin/events/${mehendi.id}`, { cookie: admin, body: { dressCode: "Bright colours", notify: true } }),
      ctx(mehendi.id),
    );
    expect(res.status).toBe(200);
    expect(pushedTo()).toEqual(["https://push.example/1", "https://push.example/3"]);
  });
});
