import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/server/db";
import { pushSubscriptions } from "@/server/db/schema";
import { setPushSender } from "@/server/push";
import { DELETE as unsubscribe, POST as subscribe } from "@/app/api/push/subscribe/route";
import { GET as vapidKey } from "@/app/api/push/vapid-public-key/route";
import { POST as notify } from "@/app/api/admin/notify/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { GET as guestsList } from "@/app/api/admin/guests/route";
import { loginAs, req } from "./_helpers";

const sub = (n: number) => ({ subscription: { endpoint: `https://fcm.example/${n}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });

describe("push + notify API", () => {
  let admin: string;
  let guest: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });
  afterAll(() => setPushSender(null));

  it("exposes the VAPID public key (or null)", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    expect(await (await vapidKey()).json()).toEqual({ key: null });
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "BPUB");
    expect(await (await vapidKey()).json()).toEqual({ key: "BPUB" });
    vi.unstubAllEnvs();
  });

  it("subscribe requires login and validates", async () => {
    expect((await subscribe(req("POST", "/x", { body: sub(1) }))).status).toBe(401);
    expect((await subscribe(req("POST", "/x", { cookie: guest, body: { subscription: { endpoint: "nope" } } }))).status).toBe(400);
  });

  it("subscribes (idempotently) and unsubscribes", async () => {
    expect((await subscribe(req("POST", "/x", { cookie: guest, body: sub(1), headers: { "user-agent": "iPhone" } }))).status).toBe(201);
    expect((await subscribe(req("POST", "/x", { cookie: guest, body: sub(1) }))).status).toBe(201);
    expect((await subscribe(req("POST", "/x", { cookie: guest, body: sub(2) }))).status).toBe(201);
    const db = await getDb();
    expect(await db.select().from(pushSubscriptions)).toHaveLength(2);
    const { guests } = await (await guestsList(req("GET", "/x", { cookie: admin }))).json();
    expect(guests.find((g: { lastName: string }) => g.lastName === "Guest").pushSubscriptions).toBe(2);

    expect((await unsubscribe(req("DELETE", "/x", { cookie: guest, body: { endpoint: "https://fcm.example/2" } }))).status).toBe(204);
    expect(await db.select().from(pushSubscriptions)).toHaveLength(1);
  });

  it("notify: 401/403/400", async () => {
    expect((await notify(req("POST", "/x", { body: { title: "a", body: "b" } }))).status).toBe(401);
    expect((await notify(req("POST", "/x", { cookie: guest, body: { title: "a", body: "b" } }))).status).toBe(403);
    expect((await notify(req("POST", "/x", { cookie: admin, body: { title: "", body: "" } }))).status).toBe(400);
  });

  it("without VAPID keys: records the broadcast with 0 recipients", async () => {
    setPushSender(null);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Bus", body: "Leaves at 6", audience: ["all"] } }));
    expect(res.status).toBe(200);
    expect((await res.json()).notification).toMatchObject({ kind: "broadcast", recipients: 0, url: null });
    vi.unstubAllEnvs();
  });

  it("broadcast pushes to the chosen invitation (+ admins), removes expired subscriptions, and appears in the inbox", async () => {
    setPushSender(sender);
    await subscribe(req("POST", "/x", { cookie: admin, body: sub(3) }));
    // The admin's first device gets their backlog ("Bus"), once (push-backlog.test.ts); not part of this broadcast.
    expect(sender.mock.calls.map(([, p]) => JSON.parse(p).title)).toEqual(["Bus"]);
    sender.mockClear();
    sender.mockImplementation(async (t) => {
      if (t.endpoint.endsWith("/3")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return {};
    });
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Rain plan", body: "Moved indoors", url: "/schedule", audience: ["all"] } }));
    const { notification } = await res.json();
    expect(notification).toMatchObject({ title: "Rain plan", body: "Moved indoors", url: "/schedule", kind: "broadcast", recipients: 1, eventId: null });
    expect(sender).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sender.mock.calls[0][1])).toMatchObject({ title: "Rain plan", body: "Moved indoors", url: "/schedule" });
    const db = await getDb();
    expect((await db.select().from(pushSubscriptions)).map((s) => s.endpoint)).toEqual(["https://fcm.example/1"]);

    const list = (await (await inbox(req("GET", "/x", { cookie: guest }))).json()).notifications;
    expect(list[0].title).toBe("Rain plan");
    expect(list).toHaveLength(2);
  });
});
