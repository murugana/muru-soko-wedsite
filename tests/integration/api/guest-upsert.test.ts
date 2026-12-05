/** POST /api/admin/guests/upsert — the one guest procedure (dry run, create/update/unchanged, all-or-nothing). */
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, hotels } from "@/server/db/schema";
import { readVersions } from "@/server/cache";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as list } from "@/app/api/admin/guests/route";
import { GET as me } from "@/app/api/me/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { parseGuestTsv } from "@/lib/guest-tsv";
import type { GuestRecord, GuestUpsertResponse } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const HOTEL = "Fortune Beach Resort, ECR Chennai";

describe("guest upsert procedure", () => {
  let admin: string;
  let guest: string;
  const call = async (body: unknown, cookie = admin) => {
    const res = await upsert(req("POST", "/api/admin/guests/upsert", { cookie, body }));
    return { status: res.status, body: (await res.json()) as GuestUpsertResponse & { issues?: Record<string, string> } };
  };
  const snapshot = async () => {
    const db = await getDb();
    return {
      guests: await db.select().from(guests).orderBy(asc(guests.id)),
      hotels: await db.select().from(hotels).orderBy(asc(hotels.name)),
      versions: await readVersions(),
    };
  };
  const all = async (): Promise<GuestRecord[]> => (await (await list(req("GET", "/x", { cookie: admin }))).json()).guests;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });

  it("is admin only and validates the body", async () => {
    expect((await upsert(req("POST", "/x", { body: { guests: [] } }))).status).toBe(401);
    expect((await call({ guests: [{ firstName: "A", lastName: "B", phone: "1234" }] }, guest)).status).toBe(403);
    expect((await call({ guests: [] })).status).toBe(400);
    expect((await call({ guests: "nope" })).body.issues).toHaveProperty("guests");
    expect((await call({ guests: [{}], extra: 1 })).status).toBe(400);
    expect((await call({ guests: Array.from({ length: 501 }, () => ({})) })).body.issues?.guests).toMatch(/500/);
  });

  it("dry run reports the plan and writes nothing (no guests, hotels or data_versions changes)", async () => {
    const before = await snapshot();
    const { status, body } = await call({
      dryRun: true,
      guests: [
        { firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", invitations: ["Mehendi", "marriage"], hotelName: "Brand New Lodge, ECR", notes: "Late checkout" },
        { lastName: "guest", phone: "0000", notes: "Sea view", hotelName: HOTEL.toUpperCase() },
        { lastName: "Admin", phone: "+10000000000" },
      ],
    });
    expect(status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.summary).toEqual({ created: 1, updated: 1, unchanged: 1, errors: 0 });
    const [created, updated, unchanged] = body.results;
    expect(created).toMatchObject({
      index: 0,
      action: "create",
      login: { lastName: "Raman", phoneLast4: "2345" },
      hotel: { name: "Brand New Lodge, ECR", status: "new" },
      changes: { firstName: { from: null, to: "Asha" }, invitations: { from: null, to: ["mehendi", "marriage"] }, notes: { from: null, to: "Late checkout" } },
    });
    expect(created.guestId).toBeUndefined();
    expect(updated).toMatchObject({ action: "update", login: { lastName: "Guest", phoneLast4: "0000" }, hotel: { name: HOTEL, status: "existing" } });
    expect(updated.changes).toEqual({ notes: { from: "Test account", to: "Sea view" } }); // the hotel (other case) is already theirs
    expect(unchanged).toMatchObject({ action: "unchanged", login: { lastName: "Admin", phoneLast4: "0000" } });
    expect(unchanged.changes).toBeUndefined();
    expect(await snapshot()).toEqual(before);
  });

  it("applies the same plan for real; a hotel name with a comma round-trips exactly", async () => {
    const { status, body } = await call({
      guests: [{ firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", invitations: ["Mehendi"], hotelName: "Brand New Lodge, ECR", notes: "Late checkout" }],
    });
    expect(status).toBe(200);
    expect(body.results[0]).toMatchObject({ action: "create", hotel: { status: "new" } });
    expect(body.results[0].guestId).toMatch(/^[0-9a-f-]{36}$/);
    const cookie = await loginAs("raman", "2345");
    const profile = (await (await me(req("GET", "/x", { cookie }))).json()).guest;
    expect(profile.accommodation).toMatchObject({ hotelName: "Brand New Lodge, ECR", notes: "Late checkout", stayingOnProperty: false });
    expect((await snapshot()).hotels.map((h) => h.name)).toContain("Brand New Lodge, ECR");
    // Same again → unchanged, nothing written.
    const before = await snapshot();
    const again = await call({ guests: [{ lastName: "Raman", phone: "2345", hotelName: "brand new lodge, ecr", invitations: ["mehendi"] }] });
    expect(again.body.results[0].action).toBe("unchanged");
    expect((await snapshot()).versions).toEqual(before.versions);
  });

  it("rejects invitation keys that are not on the list (per-field error, nothing saved); `tags` is an alias", async () => {
    const before = await snapshot();
    const { status, body } = await call({
      guests: [
        { firstName: "Ok", lastName: "Fine", phone: "+1 555 0101", invitations: ["marriage"] },
        { firstName: "Bad", lastName: "Key", phone: "+1 555 0202", invitations: ["mehendi", "Family"] },
      ],
    });
    expect(status).toBe(400);
    expect(body.results[0].action).toBe("create");
    expect(body.results[1]).toMatchObject({
      action: "error",
      errors: { invitations: "Unknown invitation “family”. Use one of: marriage, reception, resort-events, social-mixer, mehendi" },
    });
    expect(await snapshot()).toEqual(before);
    const legacy = await call({ dryRun: true, guests: [{ firstName: "Old", lastName: "Sheet", phone: "+1 555 0303", tags: ["Reception"] }] });
    expect(legacy.status).toBe(200);
    expect(legacy.body.results[0].changes?.invitations).toEqual({ from: null, to: ["reception"] });
    const both = await call({ dryRun: true, guests: [{ lastName: "Old", phone: "0303", tags: ["all"], invitations: ["all"] }] });
    expect(both.body.results[0].errors?.tags).toBe("Send invitations (tags is its old name), not both");
  });

  it("partial update changes only the fields present; null clears", async () => {
    const { body } = await call({ guests: [{ lastName: "Raman", phone: "12345", needsExtraBed: true, partyAdults: 3, notes: null, invitations: null }] });
    expect(body.results[0].action).toBe("update");
    expect(body.results[0].changes).toEqual({
      invitations: { from: ["mehendi"], to: [] },
      notes: { from: "Late checkout", to: null },
      needsExtraBed: { from: false, to: true },
      partyAdults: { from: null, to: 3 },
      partyKids: { from: null, to: 0 },
    });
    const g = (await all()).find((x) => x.lastName === "Raman")!;
    expect(g).toMatchObject({ firstName: "Asha", invitations: [], partyAdults: 3, partySize: 3, needsExtraBed: true, accommodation: { hotelName: "Brand New Lodge, ECR", notes: null } });
  });

  it("rows colliding on one login key → error on the later row; any error saves nothing (400)", async () => {
    const before = await snapshot();
    const { status, body } = await call({
      guests: [
        { firstName: "Ben", lastName: "Lee", phone: "+1 206 555 0100" },
        { firstName: "Bea", lastName: "lee", phone: "0100", notes: "3" },
        { firstName: "Ok", lastName: "Fine", phone: "+1 206 555 0199" },
      ],
    });
    expect(status).toBe(400);
    expect(body.error).toMatch(/Nothing was saved/);
    expect(body.results.map((r) => r.action)).toEqual(["create", "error", "create"]);
    expect(body.results[1].errors).toEqual({ lastName: "Same last name and phone ending as row 1" });
    expect(body.summary).toEqual({ created: 2, updated: 0, unchanged: 0, errors: 1 });
    expect(await snapshot()).toEqual(before);
    // The same batch as a dry run: 200 with the per-row errors.
    expect((await call({ dryRun: true, guests: [{ firstName: "Ben", lastName: "Lee", phone: "0100" }, { lastName: "Lee", phone: "100" }] })).body.results[1].errors).toEqual({
      phone: "Phone must contain at least 4 digits",
    });
  });

  it("reports per-field errors: unknown fields, types, missing names", async () => {
    const { body } = await call({
      dryRun: true,
      guests: [
        { firstName: "A", lastName: "B", phone: "1234", hotel: "X", stayingOnProperty: "maybe", checkIn: "12/08/2026", role: "boss" },
        { firstName: "No", phone: "5555" },
        { lastName: "Newperson", phone: "5556" },
        { id: "00000000-0000-4000-8000-000000000000", notes: "1" },
      ],
    });
    expect(body.results[0].errors).toMatchObject({
      hotel: expect.stringMatching(/Unknown field "hotel"/),
      stayingOnProperty: expect.stringMatching(/true or false/),
      checkIn: expect.stringMatching(/2026-12-08/),
      role: expect.stringMatching(/guest.*admin/),
    });
    expect(body.results[1].errors).toEqual({ lastName: "Last name is required" });
    expect(body.results[2].errors).toEqual({ firstName: "First name is required for a new guest" });
    expect(body.results[3].errors).toEqual({ id: "No guest with this id" });
  });

  it("changing last name / phone (by id) bumps token_version and signs the guest out", async () => {
    await call({ guests: [{ firstName: "Tok", lastName: "Version", phone: "+1 206 555 7171" }] });
    const cookie = await loginAs("Version", "7171");
    const g = (await all()).find((x) => x.lastName === "Version")!;
    const db = await getDb();
    const tv = async () => (await db.select().from(guests)).find((r) => r.id === g.id)!.tokenVersion;
    const v0 = await tv();

    // Phone in another format, same ending: not a login change.
    await call({ guests: [{ id: g.id, phone: "+12065557171" }] });
    expect(await tv()).toBe(v0);
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(200);

    const { body } = await call({ guests: [{ id: g.id, lastName: "Versioned", phone: "+1 206 555 7272" }] });
    expect(body.results[0]).toMatchObject({ action: "update", login: { lastName: "Versioned", phoneLast4: "7272" } });
    expect(await tv()).toBe(v0 + 1);
    expect((await me(req("GET", "/x", { cookie }))).status).toBe(401);
    await loginAs("Versioned", "7272");

    // Taking another guest's login is a conflict.
    expect((await call({ guests: [{ id: g.id, lastName: "Guest", phone: "0000" }] })).body.results[0].errors).toEqual({
      phone: "Another guest has the same last name and phone ending",
    });
  });

  it("an admin can't remove their own admin role", async () => {
    const { status, body } = await call({ guests: [{ lastName: "Admin", phone: "0000", role: "guest" }] });
    expect(status).toBe(400);
    expect(body.results[0].errors).toEqual({ role: "You can't remove your own admin role" });
  });

  it("the documented sample (content/seed/guests.sample.tsv), parsed as the admin page does, upserts cleanly", async () => {
    const parsed = parseGuestTsv(fs.readFileSync(path.resolve("content/seed/guests.sample.tsv"), "utf8"));
    expect(parsed.error).toBeNull();
    const { status, body } = await call({ guests: parsed.guests });
    expect(status).toBe(200);
    expect(body.results.map((r) => r.action)).toEqual(["update", "update", "create", "create"]);
    const visitor = (await all()).find((x) => x.lastName === "Visitor")!;
    expect(visitor).toMatchObject({
      invitations: ["mehendi", "marriage"],
      partySize: 3,
      needsExtraBed: true,
      accommodation: { hotelName: "Placeholder Nearby Hotel", stayingOnProperty: false, notes: "Shuttle pickups from your hotel lobby, 9 AM" },
    });
    expect((await all()).find((x) => x.lastName === "Admin")!.role).toBe("admin");
  });

  it("kid: yes marks a child (shown in the admin list); null / no clears it; a new guest is not a kid by default", async () => {
    const created = await call({ guests: [{ firstName: "Indira", lastName: "Kidtest", phone: "+91 90000 47711", kid: true }, { firstName: "Adult", lastName: "Kidtest", phone: "+91 90000 47712" }] });
    expect(created.status).toBe(200);
    const kidtest = async () => Object.fromEntries((await all()).filter((g) => g.lastName === "Kidtest").map((g) => [g.firstName, g.kid]));
    expect(await kidtest()).toEqual({ Indira: true, Adult: false });
    const id = created.body.results[0].guestId!;
    const cleared = await call({ guests: [{ id, kid: null }] });
    expect(cleared.body.results[0]).toMatchObject({ action: "update", changes: { kid: { from: true, to: false } } });
    expect(await kidtest()).toEqual({ Indira: false, Adult: false });
    expect((await call({ guests: [{ id, kid: "maybe" }] })).body.results[0].errors).toHaveProperty("kid");
  });

  it("phone null = a guest who won't log in: listed (No login), matched on last + first name when re-sent, can't sign in", async () => {
    const party = { partyName: "Nologin family", hotelName: HOTEL };
    const rows = [
      { firstName: "Indira", lastName: "Nologin", phone: null, kid: true, ...party },
      { firstName: "Eshaan", lastName: "Nologin", phone: null, kid: true, ...party },
    ];
    const first = await call({ guests: rows });
    expect(first.status).toBe(200);
    expect(first.body.results.map((r) => [r.action, r.login])).toEqual([
      ["create", null],
      ["create", null],
    ]);
    const saved = (await all()).filter((g) => g.lastName === "Nologin");
    expect(saved.map((g) => [g.firstName, g.phone, g.kid]).sort()).toEqual([
      ["Eshaan", null, true],
      ["Indira", null, true],
    ]);
    // Re-sending the same rows finds the same guests (no duplicates).
    expect((await call({ guests: rows })).body.results.map((r) => r.action)).toEqual(["unchanged", "unchanged"]);
    // The same name twice in one request is a conflict; a phone is still required unless null is said explicitly.
    expect((await call({ guests: [rows[0], rows[0]] })).body.results[1].errors).toHaveProperty("lastName");
    expect((await call({ guests: [{ firstName: "X", lastName: "Nologin" }] })).body.results[0].errors?.phone).toMatch(/won't log in/);
    // Nobody can sign in without a phone.
    const res = await loginRoute(req("POST", "/api/auth/login", { body: { lastName: "Nologin", phoneLast4: "0000" } }));
    expect(res.status).toBe(401);
    // Giving one a phone later (by id) gives them a login.
    const indira = saved.find((g) => g.firstName === "Indira")!;
    const upd = await call({ guests: [{ id: indira.id, phone: "+91 90000 55123" }] });
    expect(upd.body.results[0]).toMatchObject({ action: "update", login: { lastName: "Nologin", phoneLast4: "5123" } });
    expect((await loginRoute(req("POST", "/api/auth/login", { body: { lastName: "Nologin", phoneLast4: "5123" } }))).status).toBe(200);
  });

  it("room needs: floor and separate beds are saved; rooms with = several guests by name or id, stored as ids", async () => {
    const party = { partyName: "Needs Test", partyAdults: 2 };
    // Sahana names Madhuri (added in the same request, after her) and Anu (comma-separated string form).
    const made = await call({
      guests: [
        { firstName: "Sahana", lastName: "Needtest", phone: "+91 90000 71001", floorNeed: "First", separateBeds: true, roomsWith: "  madhuri   needpair , Anu Needthree", ...party },
        { firstName: "Madhuri", lastName: "Needpair", phone: "+91 90000 71002", ...party },
        { firstName: "Anu", lastName: "Needthree", phone: "+91 90000 71003" },
      ],
    });
    expect(made.body.results.map((r) => r.errors ?? null)).toEqual([null, null, null]);
    expect(made.body.results[0].changes?.roomsWith).toEqual({ from: [], to: ["Madhuri Needpair", "Anu Needthree"] });
    expect(made.status).toBe(200);
    const list = await all();
    const [sahana, madhuri, anu] = ["Needtest", "Needpair", "Needthree"].map((l) => list.find((g) => g.lastName === l)!);
    expect(sahana).toMatchObject({ floorNeed: "first", separateBeds: true, roomsWith: [madhuri.id, anu.id] });
    // By id works too; re-sending the same is unchanged.
    expect((await call({ guests: [{ id: sahana.id, roomsWith: [madhuri.id, "Anu Needthree"] }] })).body.results[0].action).toBe("unchanged");
    // Unknown name, unknown id, themselves, a bad floor → errors; nothing saved.
    const before = await snapshot();
    expect((await call({ guests: [{ id: sahana.id, roomsWith: ["Madhuri Needpair", "Nobody Here"] }] })).body.results[0].errors?.roomsWith).toMatch(/No guest called "Nobody Here"/);
    expect((await call({ guests: [{ id: sahana.id, roomsWith: ["00000000-0000-4000-8000-000000000000"] }] })).body.results[0].errors?.roomsWith).toMatch(/No guest with id/);
    expect((await call({ guests: [{ id: sahana.id, roomsWith: ["Sahana Needtest"] }] })).body.results[0].errors?.roomsWith).toMatch(/can't share a room with themselves/);
    expect((await call({ guests: [{ id: sahana.id, floorNeed: "third" }] })).status).toBe(400);
    expect(await snapshot()).toEqual(before);
    // Renaming a guest keeps the link (it's an id); null clears.
    await call({ guests: [{ id: anu.id, firstName: "Anusha" }] });
    expect((await call({ dryRun: true, guests: [{ id: sahana.id, roomsWith: ["Madhuri Needpair"] }] })).body.results[0].changes?.roomsWith).toEqual({
      from: ["Madhuri Needpair", "Anusha Needthree"],
      to: ["Madhuri Needpair"],
    });
    await call({ guests: [{ id: sahana.id, floorNeed: null, separateBeds: null, roomsWith: null }] });
    expect((await all()).find((g) => g.id === sahana.id)).toMatchObject({ floorNeed: null, separateBeds: false, roomsWith: [] });
  });
});
