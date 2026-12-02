import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/server/db";
import { setPushSender } from "@/server/push";
import { clearDataCache } from "@/server/cache";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as notify } from "@/app/api/admin/notify/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { POST as createGuest } from "@/app/api/admin/guests/route";
import { PATCH as patchGuest } from "@/app/api/admin/guests/[id]/route";
import { ctx, loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });

/**
 * Admin → Notify sends to a chosen set of invitations, matched EXACTLY on guests' own keys (no implicit `all` or
 * reception), with `none` for guests without an invitation. There is no "everyone": an empty audience is a 400.
 */
describe("notify by invitation (exact match)", () => {
  let admin: string;
  let seededGuest: string; // test account: "all"
  let mehendi: string; // mehendi + marriage
  let wedding: string; // marriage only
  let plain: string; // no invitation
  let plainId: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const endpoints = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();
  const titles = async (cookie: string) =>
    ((await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as { title: string }[]).map((n) => n.title);

  async function addGuest(lastName: string, phone: string, invitations: string[]) {
    const res = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "T", lastName, phone, invitations } }));
    expect(res.status).toBe(201);
    return (await res.json()).guest.id as string;
  }

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    seededGuest = await loginAs("Guest");
    await addGuest("Mehta", "+91 90000 11111", ["Mehendi", "marriage"]);
    await addGuest("Wedd", "+91 90000 22222", ["marriage"]);
    plainId = await addGuest("Plain", "+91 90000 33333", []);
    mehendi = await loginAs("Mehta", "1111");
    wedding = await loginAs("Wedd", "2222");
    plain = await loginAs("Plain", "3333");
    for (const [cookie, name] of [
      [admin, "admin"],
      [seededGuest, "guest"],
      [mehendi, "mehendi"],
      [wedding, "wedding"],
      [plain, "plain"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("reaches only guests holding the invitation (+ admins) — not guests invited to `all`", async () => {
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Mehendi at 4", body: "On the lawn", audience: ["MEHENDI"] } }));
    expect(res.status).toBe(200);
    const { notification } = await res.json();
    expect(notification).toMatchObject({ kind: "broadcast", title: "Mehendi at 4", recipients: 2, audience: ["mehendi"] });
    expect(endpoints()).toEqual(["admin", "mehendi"]);

    expect(await titles(mehendi)).toContain("Mehendi at 4");
    expect(await titles(admin)).toContain("Mehendi at 4");
    for (const c of [wedding, plain, seededGuest]) expect(await titles(c)).not.toContain("Mehendi at 4");
  });

  it("several invitations reach the union, each guest once", async () => {
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Wedding photo", body: "Bring everyone", audience: ["marriage", "mehendi"] } }));
    expect((await res.json()).notification.recipients).toBe(3);
    expect(endpoints()).toEqual(["admin", "mehendi", "wedding"]);
    expect(await titles(wedding)).toContain("Wedding photo");
    expect(await titles(plain)).not.toContain("Wedding photo");
    expect(await titles(seededGuest)).not.toContain("Wedding photo");
  });

  it("“none” reaches guests with no invitation set; `all` reaches only guests holding `all`", async () => {
    await notify(req("POST", "/x", { cookie: admin, body: { title: "Reception only", body: "Hi", audience: ["none"] } }));
    expect(endpoints()).toEqual(["admin", "plain"]);
    expect(await titles(plain)).toContain("Reception only");
    expect(await titles(wedding)).not.toContain("Reception only");
    sender.mockClear();
    // `reception` is an exact key: the plain guest (no invitation) is NOT in it.
    await notify(req("POST", "/x", { cookie: admin, body: { title: "Reception key", body: "Hi", audience: ["reception"] } }));
    expect(endpoints()).toEqual(["admin"]);
    sender.mockClear();
    await notify(req("POST", "/x", { cookie: admin, body: { title: "Everything", body: "Hi", audience: ["all"] } }));
    expect(endpoints()).toEqual(["admin", "guest"]);
    expect(await titles(seededGuest)).toContain("Everything");
  });

  it("there is no implicit everyone: no audience or [] is a 400 with a clear message, and nothing is sent", async () => {
    for (const body of [{ title: "x", body: "y" }, { title: "x", body: "y", audience: [] }]) {
      const res = await notify(req("POST", "/x", { cookie: admin, body }));
      expect(res.status).toBe(400);
      const json = (await res.json()) as { issues?: Record<string, string> };
      expect(json.issues?.audience).toMatch(/at least one invitation/);
    }
    expect(sender).not.toHaveBeenCalled();
  });

  it("the inbox follows the guest's current invitations", async () => {
    expect(await titles(plain)).not.toContain("Mehendi at 4");
    const res = await patchGuest(req("PATCH", "/x", { cookie: admin, body: { invitations: ["mehendi"] } }), ctx(plainId));
    expect(res.status).toBe(200);
    plain = await loginAs("Plain", "3333");
    expect(await titles(plain)).toContain("Mehendi at 4");
    expect(await titles(plain)).not.toContain("Reception only"); // no longer "no invitation set"
  });

  it("rejects unknown shapes and keys that are not invitations", async () => {
    const bad = async (audience: unknown) => {
      const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "x", body: "y", audience } }));
      expect(res.status, JSON.stringify(audience)).toBe(400);
      return (await res.json()) as { error: string; issues?: Record<string, string> };
    };
    expect((await bad("mehendi")).issues?.audience).toMatch(/list of invitation keys/);
    expect((await bad({ tag: "mehendi" })).issues?.audience).toMatch(/list of invitation keys/);
    expect(Object.keys((await bad([1])).issues ?? {})).toEqual(["audience.0"]);
    expect((await bad([" "])).issues?.["audience.0"]).toBeTruthy();
    expect((await bad(["x".repeat(51)])).issues?.["audience.0"]).toBeTruthy();
    expect((await bad(Array.from({ length: 51 }, (_, i) => `t${i}`))).issues?.audience).toBeTruthy();
    const unknown = await bad(["mehendi", "family"]);
    expect(unknown.issues?.audience).toBe("Unknown invitation “family”. Use one of: all, marriage, reception, resort-events, social-mixer, mehendi, none");
    expect(sender).not.toHaveBeenCalled();
    // Nothing was recorded for the rejected sends.
    expect(await titles(admin)).not.toContain("x");
  });

  it("guests can't send", async () => {
    expect((await notify(req("POST", "/x", { cookie: mehendi, body: { title: "x", body: "y", audience: ["mehendi"] } }))).status).toBe(403);
  });
});
