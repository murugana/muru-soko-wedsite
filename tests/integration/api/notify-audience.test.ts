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

describe("notify with an audience (guest tags)", () => {
  let admin: string;
  let seededGuest: string;
  let mehendi: string; // tagged mehendi + family
  let family: string; // tagged family only
  let plain: string; // no tags
  let plainId: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const endpoints = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();
  const titles = async (cookie: string) =>
    ((await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as { title: string }[]).map((n) => n.title);

  async function addGuest(lastName: string, phone: string, tags: string[]) {
    const res = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "T", lastName, phone, tags } }));
    expect(res.status).toBe(201);
    return (await res.json()).guest.id as string;
  }

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    seededGuest = await loginAs("Guest");
    await addGuest("Mehta", "+91 90000 11111", ["Mehendi", "family"]);
    await addGuest("Fam", "+91 90000 22222", ["family"]);
    plainId = await addGuest("Plain", "+91 90000 33333", []);
    mehendi = await loginAs("Mehta", "1111");
    family = await loginAs("Fam", "2222");
    plain = await loginAs("Plain", "3333");
    for (const [cookie, name] of [
      [admin, "admin"],
      [seededGuest, "guest"],
      [mehendi, "mehendi"],
      [family, "family"],
      [plain, "plain"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("reaches only the tagged guests' devices (+ admins) and inboxes", async () => {
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Mehendi at 4", body: "On the lawn", audience: ["MEHENDI"] } }));
    expect(res.status).toBe(200);
    const { notification } = await res.json();
    expect(notification).toMatchObject({ kind: "broadcast", title: "Mehendi at 4", recipients: 2 });
    expect(endpoints()).toEqual(["admin", "mehendi"]);

    expect(await titles(mehendi)).toContain("Mehendi at 4");
    expect(await titles(admin)).toContain("Mehendi at 4");
    for (const c of [family, plain, seededGuest]) expect(await titles(c)).not.toContain("Mehendi at 4");
  });

  it("several tags reach the union, each guest once", async () => {
    const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "Family photo", body: "Bring everyone", audience: ["family", "mehendi"] } }));
    expect((await res.json()).notification.recipients).toBe(3);
    expect(endpoints()).toEqual(["admin", "family", "mehendi"]);
    expect(await titles(family)).toContain("Family photo");
    expect(await titles(mehendi)).toContain("Family photo");
    expect(await titles(plain)).not.toContain("Family photo");
  });

  it("no audience (or []) = everyone", async () => {
    await notify(req("POST", "/x", { cookie: admin, body: { title: "All hands", body: "Hi", audience: [] } }));
    expect(endpoints()).toEqual(["admin", "family", "guest", "mehendi", "plain"]);
    for (const c of [mehendi, family, plain, seededGuest]) expect(await titles(c)).toContain("All hands");
  });

  it("a guest tagged later sees earlier tagged notifications (inbox filters by current tags)", async () => {
    expect(await titles(plain)).not.toContain("Mehendi at 4");
    const send = () => notify(req("POST", "/x", { cookie: admin, body: { title: "VIP", body: "Lounge", audience: ["vip"] } }));
    expect((await send()).status).toBe(400); // no guest has "vip" yet (the cached tag list is checked)
    const res = await patchGuest(req("PATCH", "/x", { cookie: admin, body: { tags: ["mehendi", "vip"] } }), ctx(plainId));
    expect(res.status).toBe(200);
    plain = await loginAs("Plain", "3333");
    expect(await titles(plain)).toContain("Mehendi at 4");
    // The new tag is usable right away: the guests table changed, so the cached tag list reloads.
    expect((await send()).status).toBe(200);
    expect(endpoints()).toEqual(["admin", "plain"]);
  });

  it("rejects unknown shapes and tags no guest has", async () => {
    const bad = async (audience: unknown) => {
      const res = await notify(req("POST", "/x", { cookie: admin, body: { title: "x", body: "y", audience } }));
      expect(res.status, JSON.stringify(audience)).toBe(400);
      return (await res.json()) as { error: string; issues?: Record<string, string> };
    };
    expect((await bad("mehendi")).issues?.audience).toMatch(/list of guest tags/);
    expect((await bad({ tag: "mehendi" })).issues?.audience).toMatch(/list of guest tags/);
    expect(Object.keys((await bad([1])).issues ?? {})).toEqual(["audience.0"]);
    expect((await bad([" "])).issues?.["audience.0"]).toBeTruthy();
    expect((await bad(["x".repeat(51)])).issues?.["audience.0"]).toBeTruthy();
    expect((await bad(Array.from({ length: 51 }, (_, i) => `t${i}`))).issues?.audience).toBeTruthy();
    const unknown = await bad(["mehendi", "nobody-has-this"]);
    expect(unknown.issues?.audience).toMatch(/No guest has the tag “nobody-has-this”/);
    expect(sender).not.toHaveBeenCalled();
    // Nothing was recorded for the rejected sends.
    expect(await titles(admin)).not.toContain("x");
  });

  it("guests can't send", async () => {
    expect((await notify(req("POST", "/x", { cookie: mehendi, body: { title: "x", body: "y", audience: ["mehendi"] } }))).status).toBe(403);
  });
});
