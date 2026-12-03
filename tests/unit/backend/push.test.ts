import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({ default: { sendNotification }, sendNotification }));

import { getDb, resetDbForTests } from "@/server/db";
import { guests, pushSubscriptions } from "@/server/db/schema";
import {
  guestIdsForEvent,
  guestIdsForInvitations,
  mapWithConcurrency,
  saveSubscription,
  sendToGuests,
  setPushSender,
} from "@/server/push";

async function addGuest(lastName: string, invitations: string[] = [], role: "guest" | "admin" = "guest") {
  const db = await getDb();
  const [g] = await db
    .insert(guests)
    .values({ firstName: "T", lastName, lastNameNormalized: lastName.toLowerCase(), phone: "5551234", phoneLast4: "1234", role, invitations })
    .returning();
  return g;
}

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } });

describe("push sender (mocked web-push)", () => {
  beforeEach(async () => {
    await resetDbForTests();
    sendNotification.mockReset();
    setPushSender(null);
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
    vi.stubEnv("VAPID_SUBJECT", "mailto:test@example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("delivers to all subscriptions and removes 404/410 ones", async () => {
    const g = await addGuest("Alpha");
    for (const n of [1, 2, 3, 4]) await saveSubscription(g.id, sub(n), "ua");
    sendNotification.mockImplementation(async (target: { endpoint: string }) => {
      if (target.endpoint.endsWith("/2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (target.endpoint.endsWith("/3")) throw Object.assign(new Error("not found"), { statusCode: 404 });
      if (target.endpoint.endsWith("/4")) throw Object.assign(new Error("server"), { statusCode: 500 });
      return { statusCode: 201 };
    });
    const result = await sendToGuests("all", { title: "Hi", body: "There" });
    expect(result).toMatchObject({ attempted: 4, sent: 1, failed: 3, removed: 2, guests: 1, skipped: false });
    const [, payload, options] = sendNotification.mock.calls[0];
    expect(JSON.parse(payload)).toEqual({ title: "Hi", body: "There" });
    expect(options.vapidDetails).toMatchObject({ publicKey: "pub", privateKey: "priv" });
    const db = await getDb();
    const left = (await db.select().from(pushSubscriptions)).map((s) => s.endpoint).sort();
    expect(left).toEqual(["https://push.example/1", "https://push.example/4"]);
  });

  it("is a no-op without VAPID keys", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const g = await addGuest("Beta");
    await saveSubscription(g.id, sub(1), null);
    const result = await sendToGuests("all", { title: "Hi", body: "x" });
    expect(result.skipped).toBe(true);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("targets only the given guests", async () => {
    const a = await addGuest("Gamma");
    const b = await addGuest("Delta");
    await saveSubscription(a.id, sub(1), null);
    await saveSubscription(b.id, sub(2), null);
    const sender = vi.fn(async () => ({}));
    setPushSender(sender);
    const r = await sendToGuests([b.id], { title: "x", body: "y" });
    expect(r.sent).toBe(1);
    expect(sender).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://push.example/2" }), expect.any(String));
    expect((await sendToGuests([], { title: "x", body: "y" })).attempted).toBe(0);
  });

  it("re-subscribing the same endpoint moves it to the new guest", async () => {
    const a = await addGuest("Eps");
    const b = await addGuest("Zeta");
    await saveSubscription(a.id, sub(1), null);
    await saveSubscription(b.id, sub(1), null);
    const db = await getDb();
    const rows = await db.select().from(pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0].guestId).toBe(b.id);
  });

  it("event pushes reach whoever can see the event: matching effective invitations, admins", async () => {
    const meh = await addGuest("Meh", ["mehendi"]);
    const both = await addGuest("Both", ["mehendi", "marriage"]);
    const none = await addGuest("None", []);
    const all = await addGuest("All", ["all"]); // a leftover retired "all" = every invitation
    await addGuest("Mixer", ["social-mixer"]);
    const db = await getDb();
    const rows = await db.select().from(guests);
    const admins = rows.filter((g) => g.role === "admin").map((g) => g.id);
    const testGuest = rows.find((g) => g.lastName === "Guest")!; // seeded test account: every invitation
    expect(new Set(await guestIdsForEvent(["mehendi"]))).toEqual(new Set([meh.id, both.id, all.id, testGuest.id, ...admins]));
    // No invitation → reception only.
    expect(new Set(await guestIdsForEvent(["reception"]))).toEqual(new Set([none.id, all.id, testGuest.id, ...admins]));
  });

  it("notification pushes reach guests holding a chosen key exactly (`none` = no invitation) + admins", async () => {
    const meh = await addGuest("Meh", ["mehendi"]);
    const wed = await addGuest("Wed", ["marriage"]);
    const none = await addGuest("None", []);
    const db = await getDb();
    const rows = await db.select().from(guests);
    const admins = rows.filter((g) => g.role === "admin").map((g) => g.id);
    // Everyone else holding "mehendi" (the seeded test Guest holds every invitation).
    const others = rows.filter((g) => g.role !== "admin" && g.id !== meh.id && g.invitations.includes("mehendi")).map((g) => g.id);
    expect(new Set(await guestIdsForInvitations(["mehendi"]))).toEqual(new Set([meh.id, ...others, ...admins]));
    expect(await guestIdsForInvitations(["mehendi"])).not.toContain(wed.id);
    expect(new Set(await guestIdsForInvitations(["none"]))).toEqual(new Set([none.id, ...admins]));
  });
});

describe("mapWithConcurrency", () => {
  it("never exceeds the limit and keeps order", async () => {
    let inFlight = 0;
    let max = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return n * 2;
    });
    expect(max).toBeLessThanOrEqual(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
});
