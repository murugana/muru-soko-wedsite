/**
 * "arrival-update": a guest saving their arrival answer (PUT /api/me/arrival) notifies every admin — push + an inbox
 * entry addressed only to the admins at send time. No-op saves and admin edits (upsert procedure) notify nobody; a
 * failing push never fails the guest's save.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { listNotifications } from "@/server/services";
import { GET as getArrival, PUT as putArrival } from "@/app/api/me/arrival/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { ArrivalResponse, BroadcastNotification } from "@/lib/types";
import { loginAs, req } from "./_helpers";

// Lets a test make the push layer itself throw (not just a failing delivery, which push.ts already swallows).
const pushState = vi.hoisted(() => ({ fail: false }));
vi.mock("@/server/push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/push")>();
  return {
    ...actual,
    sendToGuests: async (...args: Parameters<typeof actual.sendToGuests>) => {
      if (pushState.fail) throw new Error("push service down");
      return actual.sendToGuests(...args);
    },
  };
});

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });
const put = (cookie: string, body: unknown) => putArrival(req("PUT", "/x", { cookie, body }));
const inboxOf = async (cookie: string) => (await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as BroadcastNotification[];

async function arrivalUpdates() {
  const db = await getDb();
  return db.select().from(notifications).where(eq(notifications.kind, "arrival-update"));
}

describe("arrival-update notifications to admins", () => {
  let admin: string;
  let admin2: string;
  let priya: string; // The Sharma family, party of 4
  let solo: string; // no party
  let other: string; // a plain guest who never sees these
  let adminIds: string[];
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();
  const payloads = () => sender.mock.calls.map((c) => JSON.parse(c[1]) as Record<string, string>);

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Asha", lastName: "Boss", phone: "+91 90000 77777", role: "admin" },
            { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family", partyAdults: 4 },
            { firstName: "Solo", lastName: "Traveller", phone: "+91 90000 55555" },
            { firstName: "Olga", lastName: "Other", phone: "+91 90000 66666" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    admin2 = await loginAs("Boss", "7777");
    priya = await loginAs("Sharma", "1111");
    solo = await loginAs("Traveller", "5555");
    other = await loginAs("Other", "6666");
    for (const [cookie, name] of [
      [admin, "admin"],
      [admin2, "admin2"],
      [priya, "priya"],
      [solo, "solo"],
      [other, "other"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    const db = await getDb();
    adminIds = (await db.select({ id: guests.id }).from(guests).where(eq(guests.role, "admin"))).map((r) => r.id).sort();
    expect(adminIds).toHaveLength(2);
    setPushSender(sender);
  });
  beforeEach(() => {
    sender.mockClear();
    pushState.fail = false;
  });
  afterAll(() => setPushSender(null));

  it("first flight: exactly one notification, addressed to every admin, pushed only to admins", async () => {
    const res = await put(priya, { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect(res.status).toBe(200);
    const rows = await arrivalUpdates();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "Arrival: Priya Sharma (The Sharma family, party of 4)",
      body: "EK 544, Tue 8 Dec 3:35 AM IST",
      url: "/admin#guests",
      recipients: 2,
      audience: [],
    });
    expect([...rows[0].recipientGuestIds].sort()).toEqual(adminIds);
    expect(pushedTo()).toEqual(["admin", "admin2"]);
    expect(payloads()[0]).toMatchObject({ title: "Arrival: Priya Sharma (The Sharma family, party of 4)", url: "/admin#guests", tag: expect.stringMatching(/^arrival-update-/) });
  });

  it("a save that changes nothing notifies nobody", async () => {
    expect((await put(priya, { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00Z" })).status).toBe(200);
    expect(await arrivalUpdates()).toHaveLength(1);
    expect(sender).not.toHaveBeenCalled();
  });

  it("is in every admin's inbox and the Notify history, never in a guest's inbox (incl. the guest who saved)", async () => {
    const title = "Arrival: Priya Sharma (The Sharma family, party of 4)";
    for (const cookie of [admin, admin2]) expect((await inboxOf(cookie)).map((n) => n.title)).toContain(title);
    expect((await inboxOf(admin)).find((n) => n.title === title)?.kind).toBe("arrival-update");
    for (const cookie of [priya, solo, other]) expect((await inboxOf(cookie)).map((n) => n.title)).not.toContain(title);
    expect((await listNotifications(50)).map((n) => n.title)).toContain(title);
  });

  it("a changed flight says what it was", async () => {
    expect((await put(priya, { flightNumber: "EK 546", arrivalAt: "2026-12-08T10:00:00.000Z" })).status).toBe(200);
    const rows = await arrivalUpdates();
    expect(rows).toHaveLength(2);
    const latest = rows.sort((a, b) => +b.sentAt - +a.sentAt)[0];
    expect(latest.body).toBe("Changed to EK 546, Tue 8 Dec 3:30 PM IST (was EK 544, Tue 8 Dec 3:35 AM IST)");
    expect(pushedTo()).toEqual(["admin", "admin2"]);
  });

  it("'own way' and undoing it both notify (undo = cleared); a repeated undo doesn't", async () => {
    await put(solo, { selfArranged: true });
    let rows = (await arrivalUpdates()).sort((a, b) => +b.sentAt - +a.sentAt);
    expect(rows[0]).toMatchObject({ title: "Arrival: Solo Traveller", body: "Will make their own way to the venue" });
    await put(solo, { selfArranged: true }); // no change
    await put(solo, { selfArranged: false });
    rows = (await arrivalUpdates()).sort((a, b) => +b.sentAt - +a.sentAt);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ title: "Arrival: Solo Traveller", body: "Cleared their arrival details" });
    await put(solo, { selfArranged: false }); // nothing to undo
    expect(await arrivalUpdates()).toHaveLength(4);
    // Own way → flight says it was "making their own way".
    await put(solo, { selfArranged: true });
    await put(solo, { flightNumber: "6E 123", arrivalAt: "2026-12-08T01:00:00.000Z" });
    rows = (await arrivalUpdates()).sort((a, b) => +b.sentAt - +a.sentAt);
    expect(rows[0].body).toBe("Changed to 6E 123, Tue 8 Dec 6:30 AM IST (was making their own way)");
  });

  it("admin edits through the upsert procedure don't send an arrival update", async () => {
    const before = (await arrivalUpdates()).length;
    sender.mockClear();
    const res = await upsert(
      req("POST", "/x", { cookie: admin, body: { guests: [{ lastName: "Sharma", phone: "1111", arrivalFlight: "QR 528", arrivalAt: "2026-12-08 01:40" }] } }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await (await getArrival(req("GET", "/x", { cookie: priya }))).json() as ArrivalResponse).arrival?.flightNumber).toBe("QR 528");
    expect(await arrivalUpdates()).toHaveLength(before);
    // (Admins and managers get the general "guest-change" notice for admin edits instead — guest-change-notify.test.ts.)
    expect(payloads().filter((p) => p.tag.startsWith("arrival-update"))).toEqual([]);
  });

  it("a push failure never fails the guest's save (the inbox entry is still recorded)", async () => {
    const before = (await arrivalUpdates()).length;
    pushState.fail = true;
    const res = await put(other, { flightNumber: "BA 35", arrivalAt: "2026-12-07T23:00:00.000Z" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as ArrivalResponse).arrival?.flightNumber).toBe("BA 35");
    const rows = (await arrivalUpdates()).sort((a, b) => +b.sentAt - +a.sentAt);
    expect(rows).toHaveLength(before + 1);
    expect(rows[0]).toMatchObject({ title: "Arrival: Olga Other", recipients: 0 });

    // A delivery error from the push service is swallowed too.
    pushState.fail = false;
    sender.mockRejectedValueOnce(Object.assign(new Error("boom"), { statusCode: 500 }));
    expect((await put(other, { selfArranged: true })).status).toBe(200);
    expect(await arrivalUpdates()).toHaveLength(before + 2);
  });

  it("is addressed to the admins at send time: a guest promoted later doesn't see earlier ones", async () => {
    const db = await getDb();
    await db.update(guests).set({ role: "admin" }).where(eq(guests.lastName, "Other"));
    clearDataCache();
    const promoted = await loginAs("Other", "6666");
    const titles = (await inboxOf(promoted)).filter((n) => n.kind === "arrival-update").map((n) => n.title);
    expect(titles).not.toContain("Arrival: Priya Sharma (The Sharma family, party of 4)");
    // Newer ones reach them.
    await put(priya, { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect((await inboxOf(promoted)).map((n) => n.title)).toContain("Arrival: Priya Sharma (The Sharma family, party of 4)");
  });
});
