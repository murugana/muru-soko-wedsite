import crypto from "node:crypto";
import { expect, isWebKit, loginViaApi, test, uid } from "./support/fixtures";
import { decryptPush, startPushService } from "./support/push-service";
import { E2E_ENV } from "./support/env";

/**
 * Headless Chromium has no push service (FCM), so a real pushManager.subscribe() can't complete here.
 * We replace PushManager.subscribe/getSubscription with a stand-in that records the applicationServerKey and
 * returns a well-formed subscription (real P-256 keys; endpoint on a closed local port, so sends fail fast).
 * Server-side delivery is proven separately against a local mock push service (see support/push-service.ts).
 */
async function stubPushManager(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __pushKey?: string };
    let current: unknown = null;
    const b64 = (buf: ArrayBuffer | Uint8Array) =>
      btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    PushManager.prototype.getSubscription = async function () {
      return current as PushSubscription | null;
    };
    PushManager.prototype.subscribe = async function (opts?: PushSubscriptionOptionsInit) {
      w.__pushKey = b64(opts?.applicationServerKey as Uint8Array);
      // A real P-256 key pair so the server can encrypt to it.
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const p256dh = b64(await crypto.subtle.exportKey("raw", pair.publicKey));
      const auth = b64(crypto.getRandomValues(new Uint8Array(16)));
      const endpoint = `https://localhost:9/e2e-push/${crypto.randomUUID()}`;
      const json = { endpoint, expirationTime: null, keys: { p256dh, auth } };
      current = { endpoint, toJSON: () => json, unsubscribe: async () => true };
      return current as PushSubscription;
    };
  });
}

test.describe("push notifications", () => {
  test("service worker registers and controls the page", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    const sw = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { scope: reg.scope, script: reg.active?.scriptURL };
    });
    expect(sw.script).toMatch(/\/sw\.js$/);
    expect(new URL(sw.scope).pathname).toBe("/");
    const res = await page.request.get("/sw.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("javascript");
  });

  test("iPhone outside the Home Screen gets the Add-to-Home-Screen hint", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "iphone", "iOS-only UI");
    await loginViaApi(page, "Guest");
    await page.goto("/");
    const card = page.getByTestId("enable-notifications");
    await expect(card).toHaveAttribute("data-state", "ios-needs-install");
    await expect(card).toContainText("Add to Home Screen");
    await expect(card.getByRole("button", { name: "Enable notifications" })).toHaveCount(0);
  });

  test("enable flow: permission → VAPID key → subscribe → POST /api/push/subscribe", async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name === "iphone", "iOS Safari needs the installed app (covered by the hint test)");
    await context.grantPermissions(["notifications"], { origin: baseURL });
    await stubPushManager(page);
    await loginViaApi(page, "Guest");
    await page.goto("/notifications");
    const card = page.getByTestId("enable-notifications");
    await expect(card).toHaveAttribute("data-state", "default");

    const subscribeReq = page.waitForResponse((r) => r.url().endsWith("/api/push/subscribe") && r.request().method() === "POST");
    await card.getByRole("button", { name: "Enable notifications" }).click();
    const res = await subscribeReq;
    expect(res.status()).toBe(201);
    const sent = res.request().postDataJSON() as { subscription: { endpoint: string; keys: { p256dh: string; auth: string } } };
    expect(sent.subscription.endpoint).toContain("/e2e-push/");
    expect(sent.subscription.keys.p256dh.length).toBeGreaterThan(80);
    await expect(card).toHaveAttribute("data-state", "enabled");
    await expect(card).toContainText("Notifications are on for this device");
    // The client used the server's VAPID public key.
    expect(await page.evaluate(() => (window as unknown as { __pushKey?: string }).__pushKey)).toBe(E2E_ENV.NEXT_PUBLIC_VAPID_PUBLIC_KEY);
  });

  test("blocked permission shows the blocked state", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "iphone", "not applicable to iOS non-standalone");
    await page.addInitScript(() => {
      Object.defineProperty(Notification, "permission", { get: () => "denied" });
    });
    await loginViaApi(page, "Guest");
    await page.goto("/notifications");
    await expect(page.getByTestId("enable-notifications")).toHaveAttribute("data-state", "blocked");
  });

  test("subscribe API validates input and requires login", async ({ page, request }) => {
    expect((await request.post("/api/push/subscribe", { data: {} })).status()).toBe(401);
    await loginViaApi(page, "Guest");
    expect((await page.request.post("/api/push/subscribe", { data: { subscription: { endpoint: "nope" } } })).status()).toBe(400);
    const endpoint = `https://localhost:9/e2e-push/api-${Date.now()}-${Math.random()}`;
    const ok = await page.request.post("/api/push/subscribe", { data: { subscription: { endpoint, keys: { p256dh: "x".repeat(87), auth: "y".repeat(22) } } } });
    expect(ok.status()).toBe(201);
    expect((await page.request.delete("/api/push/subscribe", { data: { endpoint } })).status()).toBe(204);
    const key = await (await page.request.get("/api/push/vapid-public-key")).json();
    expect(key.key).toBe(E2E_ENV.NEXT_PUBLIC_VAPID_PUBLIC_KEY);
  });

  test("sw.js shows a notification for a push message", async ({ page, context, baseURL }) => {
    test.skip(isWebKit(context), "uses the Chromium DevTools protocol to deliver the push");
    await context.grantPermissions(["notifications"], { origin: baseURL });
    await loginViaApi(page, "Guest");
    await page.goto("/");
    const registrationId = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return true;
    });
    expect(registrationId).toBe(true);

    const cdp = await context.newCDPSession(page);
    // Listen before enabling: the registration / version events can arrive while ServiceWorker.enable is still in flight.
    type Version = { registrationId: string; runningStatus: string; status: string };
    const versions: Version[] = [];
    let onVersion = () => {};
    cdp.on("ServiceWorker.workerVersionUpdated", (e: { versions: Version[] }) => {
      versions.push(...e.versions);
      onVersion();
    });
    const registered = new Promise<string>((resolve) => {
      cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] }) => {
        const r = e.registrations.find((x) => x.scopeURL.startsWith(baseURL!) && !x.isDeleted);
        if (r) resolve(r.registrationId);
      });
    });
    await cdp.send("ServiceWorker.enable");
    const regId = await registered;
    // DevTools drops a push delivered before it reports the worker as activated and running (seen ~1 in 40 runs), so
    // wait for that first.
    await new Promise<void>((resolve) => {
      onVersion = () => {
        if (versions.some((v) => v.registrationId === regId && v.status === "activated" && v.runningStatus === "running")) resolve();
      };
      onVersion();
    });
    const payload = { title: "Reminder: Muhurtham", body: "Starts in 30 min", url: "/#event-muhurtham", tag: "reminder-x" };
    const shown = () =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        const ns = await reg.getNotifications();
        return ns.map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon, data: n.data }));
      });
    // DevTools' push delivery (not the app) occasionally drops a message even then (~1 in 200 runs, Chromium), so a
    // delivery that shows nothing within 5 s is sent again (same tag: never two notifications). What sw.js shows is
    // checked below exactly as before.
    for (let attempt = 0; attempt < 3; attempt++) {
      await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(baseURL!).origin, registrationId: regId, data: JSON.stringify(payload) });
      const ok = await expect
        .poll(async () => (await shown()).length, { timeout: 5_000 })
        .toBeGreaterThan(0)
        .then(() => true, () => false);
      if (ok) break;
    }

    await expect
      .poll(shown)
      .toEqual([
        expect.objectContaining({
          title: payload.title,
          body: payload.body,
          tag: payload.tag,
          icon: expect.stringContaining("/icons/icon-192.png"),
          data: { url: payload.url },
        }),
      ]);
  });

  test("server delivers an encrypted, VAPID-signed push; expired (410) subscriptions are removed", async ({ page, admin, makeGuest }) => {
    const svc = await startPushService();
    try {
      const g = await makeGuest();
      await loginViaApi(page, g.lastName, g.last4);
      // A subscription exactly like a browser would create (P-256 key + 16-byte auth secret).
      const ecdh = crypto.createECDH("prime256v1");
      ecdh.generateKeys();
      const auth = crypto.randomBytes(16).toString("base64url");
      const endpoint = `${svc.origin}/push/${uid()}`;
      const sub = await page.request.post("/api/push/subscribe", {
        data: { subscription: { endpoint, expirationTime: null, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth } } },
      });
      expect(sub.status()).toBe(201);

      const title = `Rain plan ${uid()}`;
      const res = await admin.post("/api/admin/notify", { data: { title, body: "Reception moves indoors.", url: "/#event-reception", audience: ["none"] } }); // the guest has no invitation
      expect(res.status()).toBe(200);
      expect((await res.json()).notification.recipients).toBeGreaterThanOrEqual(1);

      const jwk = { kty: "EC", crv: "P-256", d: ecdh.getPrivateKey().toString("base64url") };
      // Other tests broadcast concurrently, so identify our pushes by their decrypted title.
      const mine = () =>
        svc.received
          .filter((r) => endpoint.endsWith(r.path))
          .map((r) => ({ ...r, payload: JSON.parse(decryptPush(r.body, jwk, auth)) as Record<string, string> }));
      await expect.poll(() => mine().filter((m) => m.payload.title === title).length).toBe(1);
      const push = mine().find((m) => m.payload.title === title)!;
      expect(push.headers["content-encoding"]).toBe("aes128gcm");
      expect(push.headers["ttl"]).toBe(String(12 * 3600));
      expect(push.headers["urgency"]).toBe("high");
      expect(String(push.headers["authorization"])).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${E2E_ENV.NEXT_PUBLIC_VAPID_PUBLIC_KEY}$`));
      expect(push.payload).toEqual({ title, body: "Reception moves indoors.", url: "/#event-reception", tag: expect.stringMatching(/^broadcast-/) });

      // The push service now says the subscription is gone → the server deletes it and stops sending.
      svc.respondWith = 410;
      await admin.post("/api/admin/notify", { data: { title: `${title} (2)`, body: "Second", audience: ["none"] } });
      const guests = (await (await admin.get("/api/admin/guests")).json()).guests as { lastName: string; pushSubscriptions: number }[];
      expect(guests.find((x) => x.lastName === g.lastName)?.pushSubscriptions).toBe(0);
      const before = svc.received.length;
      await admin.post("/api/admin/notify", { data: { title: `${title} (3)`, body: "Third", audience: ["none"] } });
      expect(mine().some((m) => m.payload.title === `${title} (3)`)).toBe(false);
      expect(svc.received.slice(before).filter((r) => endpoint.endsWith(r.path))).toHaveLength(0);
    } finally {
      await svc.close();
    }
  });
});
