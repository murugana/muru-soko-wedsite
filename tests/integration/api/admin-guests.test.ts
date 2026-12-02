import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resetDbForTests } from "@/server/db";
import { GET as list, POST as create } from "@/app/api/admin/guests/route";
import { DELETE as del, PATCH as patch } from "@/app/api/admin/guests/[id]/route";
import { POST as importCsv } from "@/app/api/admin/guests/import/route";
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
    expect((await importCsv(req("POST", "/x", { cookie: guest, body: { csv: "a" } }))).status).toBe(403);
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
          tags: ["Family"],
          accommodation: { hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true, roomNumber: "300", checkIn: "2026-12-08" },
        },
      }),
    );
    expect(res.status).toBe(201);
    const { guest: g } = await res.json();
    expect(g).toMatchObject({ role: "guest", tags: ["family"], accommodation: { roomNumber: "300", checkOut: null } });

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

  it("imports CSV (sample format) with upsert on last name + phone", async () => {
    const sample = fs.readFileSync(path.resolve("content/seed/guests.sample.csv"), "utf8");
    const r1 = await (await importCsv(req("POST", "/x", { cookie: admin, body: { csv: sample } }))).json();
    expect(r1).toEqual({ created: 1, updated: 2, errors: [] });

    const csv2 =
      "firstName,lastName,phone,role,tags,hotelName,stayingOnProperty,roomNumber,roommates,checkIn,checkOut,accommodationNotes\n" +
      'Offsite,Visitor,+1 000 000 1111,,"friends, college",Other Hotel,no,77,"Jo, Sam",2026-12-08,2026-12-12,"Pickup at 9, lobby"\n' +
      "New,Person,98765 43210,guest,,\"Fortune Beach Resort, ECR Chennai\",yes,12,,,,\n" +
      "Bad,Row,12,,,,,,,,,\n";
    const r2 = await (await importCsv(req("POST", "/x", { cookie: admin, body: { csv: csv2 } }))).json();
    expect(r2.created).toBe(1);
    expect(r2.updated).toBe(1);
    expect(r2.errors).toHaveLength(1);
    expect(r2.errors[0]).toMatch(/Row 4/);

    const { guests } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    const visitor = guests.find((g: { lastName: string }) => g.lastName === "Visitor");
    expect(visitor).toMatchObject({
      tags: ["friends", "college"],
      accommodation: { hotelName: "Other Hotel", roommates: "Jo, Sam", notes: "Pickup at 9, lobby", stayingOnProperty: false },
    });
    // the admin test account kept its role
    expect(guests.find((g: { lastName: string }) => g.lastName === "Admin").role).toBe("admin");
    expect((await importCsv(req("POST", "/x", { cookie: admin, body: { csv: "" } }))).status).toBe(400);
  });
});
