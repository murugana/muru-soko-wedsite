import { beforeAll, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db";
import { GET as list, POST as create } from "@/app/api/admin/guests/route";
import { DELETE as del, PATCH as patch } from "@/app/api/admin/guests/[id]/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as me } from "@/app/api/me/route";
import { ctx, loginAs, req } from "./_helpers";

describe("admin guests API", () => {
  let admin: string;
  let guest: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });

  it("401/403", async () => {
    expect((await list(req("GET", "/x"))).status).toBe(401);
    expect((await list(req("GET", "/x", { cookie: guest }))).status).toBe(403);
    expect((await upsert(req("POST", "/x", { cookie: guest, body: { guests: [] } }))).status).toBe(403);
    expect((await upsert(req("POST", "/x", { body: { guests: [] } }))).status).toBe(401);
  });

  it("lists the seeded test accounts with phones", async () => {
    const { guests } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(guests).toHaveLength(2);
    expect(guests[0]).toHaveProperty("phone");
    expect(guests[0]).toHaveProperty("pushSubscriptions", 0);
    expect(guests.find((g: { lastName: string }) => g.lastName === "Admin").lastLoginAt).not.toBeNull();
  });

  it("creates, rejects duplicates, updates and deletes", async () => {
    const res = await create(
      req("POST", "/x", {
        cookie: admin,
        body: {
          firstName: "Amanda",
          lastName: "Soko-Smith",
          phone: "+1 (206) 555-7777",
          invitations: ["Mehendi"],
          accommodation: { hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true, roomNumber: "300", checkIn: "2026-12-08" },
        },
      }),
    );
    expect(res.status).toBe(201);
    const { guest: g } = await res.json();
    expect(g).toMatchObject({ role: "guest", invitations: ["mehendi"], accommodation: { roomNumber: "300", checkOut: null } });

    const dup = await create(req("POST", "/x", { cookie: admin, body: { firstName: "X", lastName: "sokosmith", phone: "7777" } }));
    expect(dup.status).toBe(409);

    const bad = await create(req("POST", "/x", { cookie: admin, body: { firstName: "", lastName: "Q", phone: "12" } }));
    expect(bad.status).toBe(400);
    expect(Object.keys((await bad.json()).issues)).toEqual(expect.arrayContaining(["firstName", "phone"]));

    const cookie = await loginAs("soko smith", "7777");
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(200);

    const upd = await patch(req("PATCH", "/x", { cookie: admin, body: { accommodation: { roomNumber: "301" } } }), ctx(g.id));
    expect((await upd.json()).guest.accommodation).toMatchObject({ roomNumber: "301", hotelName: "Fortune Beach Resort, ECR Chennai" });

    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(g.id))).status).toBe(204);
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(401);
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(g.id))).status).toBe(404);
  });

  it("prevents an admin from deleting or demoting themselves", async () => {
    const self = (await (await me(req("GET", "/x", { cookie: admin }))).json()).guest;
    expect((await del(req("DELETE", "/x", { cookie: admin }), ctx(self.id))).status).toBe(400);
    expect((await patch(req("PATCH", "/x", { cookie: admin, body: { role: "guest" } }), ctx(self.id))).status).toBe(400);
  });

  it("PATCH changes only the fields sent; a login change signs the guest out; a taken login is 409", async () => {
    const res = await create(req("POST", "/x", { cookie: admin, body: { firstName: "Lena", lastName: "Patch", phone: "+1 206 555 4141", invitations: ["marriage"], accommodation: { roomNumber: "9" } } }));
    const { guest: g } = await res.json();
    const cookie = await loginAs("Patch", "4141");
    const upd = await (await patch(req("PATCH", "/x", { cookie: admin, body: { accommodation: { roommates: "Ola" } } }), ctx(g.id))).json();
    expect(upd.guest).toMatchObject({ invitations: ["marriage"], accommodation: { roomNumber: "9", roommates: "Ola" } });
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(200); // not a login change

    const moved = await patch(req("PATCH", "/x", { cookie: admin, body: { lastName: "Patched" } }), ctx(g.id));
    expect((await moved.json()).guest.lastName).toBe("Patched");
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(401);
    await loginAs("Patched", "4141");

    const taken = await patch(req("PATCH", "/x", { cookie: admin, body: { lastName: "Guest", phone: "+1 000 000 0000" } }), ctx(g.id));
    expect(taken.status).toBe(409);
    expect((await patch(req("PATCH", "/x", { cookie: admin, body: { firstName: "X" } }), ctx("00000000-0000-4000-8000-000000000000"))).status).toBe(404);
  });
});
