import { beforeAll, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as me } from "@/app/api/me/route";
import { GET as events } from "@/app/api/events/route";
import { GET as notifications } from "@/app/api/notifications/route";
import { PATCH as patchGuest } from "@/app/api/admin/guests/[id]/route";
import { ctx, loginAs, req } from "./_helpers";

describe("auth API", () => {
  beforeAll(async () => {
    await resetDbForTests();
  });

  it("logs in the seeded test accounts and sets a session cookie", async () => {
    const res = await login(req("POST", "/api/auth/login", { body: { lastName: "  admin ", phoneLast4: "0000" } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.guest).toMatchObject({ lastName: "Admin", role: "admin" });
    expect(body.guest.phone).toBeUndefined();
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^ms_session=[^;]+;/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=34560000");

    const meRes = await me(req("GET", "/api/me", { cookie: cookie.split(";")[0] }));
    expect(meRes.status).toBe(200);
    expect((await meRes.json()).guest).toMatchObject({ lastName: "Admin", role: "admin" });
  });

  it("also sets a readable (non-HttpOnly) role hint cookie for the static menu", async () => {
    for (const [name, role] of [["Admin", "admin"], ["Guest", "guest"]] as const) {
      const res = await login(req("POST", "/api/auth/login", { body: { lastName: name, phoneLast4: "0000" } }));
      const cookies = res.headers.getSetCookie();
      expect(cookies).toHaveLength(6); // session, role, view-as cleared, dates and stay hints (see invite-only-events.test.ts), hunt menu hint
      const roleCookie = cookies.find((c) => c.startsWith("ms_role="))!;
      expect(roleCookie).toMatch(new RegExp(`^ms_role=${role};`));
      expect(roleCookie).not.toContain("HttpOnly");
    }
  });

  it("logs in Guest/0000 as a guest", async () => {
    const cookie = await loginAs("GUEST");
    const body = await (await me(req("GET", "/api/me", { cookie }))).json();
    expect(body.guest.role).toBe("guest");
    expect(body.guest.accommodation).toHaveProperty("stayingOnProperty");
  });

  it("400 on invalid input with field issues", async () => {
    const res = await login(req("POST", "/api/auth/login", { body: { lastName: "", phoneLast4: "12" } }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeTruthy();
    expect(Object.keys(body.issues)).toEqual(expect.arrayContaining(["lastName", "phoneLast4"]));
    expect((await login(req("POST", "/api/auth/login", { body: "{not json" }))).status).toBe(400);
  });

  it("401 with an identical message for wrong name or wrong digits", async () => {
    const a = await login(req("POST", "/api/auth/login", { body: { lastName: "Nobody", phoneLast4: "0000" } }));
    const b = await login(req("POST", "/api/auth/login", { body: { lastName: "Admin", phoneLast4: "1234" } }));
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());
  });

  it("429 after 10 failures for one last name from one IP; other names on that IP still log in", async () => {
    const ip = "203.0.113.7";
    for (let i = 0; i < 10; i++) {
      const r = await login(req("POST", "/api/auth/login", { ip, body: { lastName: "Admin", phoneLast4: "1111" } }));
      expect(r.status).toBe(401);
    }
    const blocked = await login(req("POST", "/api/auth/login", { ip, body: { lastName: "Admin", phoneLast4: "0000" } }));
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toBeTruthy();
    expect((await login(req("POST", "/api/auth/login", { ip, body: { lastName: "Guest", phoneLast4: "0000" } }))).status).toBe(200);
  });

  it("429 for everyone on an IP after 50 failures across names", async () => {
    const ip = "203.0.113.8";
    for (let i = 0; i < 50; i++) {
      const r = await login(req("POST", "/api/auth/login", { ip, body: { lastName: `Wrong${i}`, phoneLast4: "1111" } }));
      expect(r.status).toBe(401);
    }
    expect((await login(req("POST", "/api/auth/login", { ip, body: { lastName: "Guest", phoneLast4: "0000" } }))).status).toBe(429);
  });

  it("401 for guest endpoints without or with a bad cookie", async () => {
    for (const handler of [me, events, notifications]) {
      expect((await handler(req("GET", "/api/x"))).status).toBe(401);
      expect((await handler(req("GET", "/api/x", { cookie: "ms_session=garbage" }))).status).toBe(401);
    }
  });

  it("logout returns 204 and clears the cookie", async () => {
    const res = await logout(req("POST", "/api/auth/logout"));
    expect(res.status).toBe(204);
    const cookies = res.headers.getSetCookie();
    expect(cookies.find((c) => c.startsWith("ms_session="))).toMatch(/ms_session=;.*Max-Age=0/);
    expect(cookies.find((c) => c.startsWith("ms_role="))).toMatch(/ms_role=;.*Max-Age=0/);
  });

  it("changing a guest's phone invalidates their sessions (token version)", async () => {
    const admin = await loginAs("Admin");
    const guestCookie = await loginAs("Guest");
    const guest = (await (await me(req("GET", "/api/me", { cookie: guestCookie }))).json()).guest;
    const res = await patchGuest(req("PATCH", "/x", { cookie: admin, body: { phone: "+1 206 555 0001" } }), ctx(guest.id));
    expect(res.status).toBe(200);
    expect((await me(req("GET", "/api/me", { cookie: guestCookie }))).status).toBe(401);
    // and the new digits work
    await loginAs("Guest", "0001");
  });

  it("role changes take effect on the next request without re-login", async () => {
    const admin = await loginAs("Admin");
    const guestCookie = await loginAs("Guest", "0001");
    const guest = (await (await me(req("GET", "/api/me", { cookie: guestCookie }))).json()).guest;
    await patchGuest(req("PATCH", "/x", { cookie: admin, body: { role: "admin", invitations: ["all"] } }), ctx(guest.id));
    const after = (await (await me(req("GET", "/api/me", { cookie: guestCookie }))).json()).guest;
    expect(after.role).toBe("admin");
    // The retired "all" is accepted as shorthand and stored as every invitation.
    expect(after.invitations).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
  });
});
