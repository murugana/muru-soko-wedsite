/** Adults / kids in a party through the guest upsert procedure (and the single-guest routes): set, clear, validate. */
import { beforeAll, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { readVersions } from "@/server/cache";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as list, POST as create } from "@/app/api/admin/guests/route";
import { PATCH as patch } from "@/app/api/admin/guests/[id]/route";
import { GET as me } from "@/app/api/me/route";
import type { GuestRecord, GuestUpsertResponse } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

describe("party adults / kids (guest upsert procedure)", () => {
  let admin: string;
  const call = async (body: unknown) => {
    const res = await upsert(req("POST", "/api/admin/guests/upsert", { cookie: admin, body }));
    return { status: res.status, body: (await res.json()) as GuestUpsertResponse };
  };
  const all = async (): Promise<GuestRecord[]> => (await (await list(req("GET", "/x", { cookie: admin }))).json()).guests;
  const find = async (lastName: string) => (await all()).find((g) => g.lastName === lastName)!;
  const counts = (g: GuestRecord) => ({ partySize: g.partySize, partyAdults: g.partyAdults, partyKids: g.partyKids });
  const snapshot = async () => ({ guests: await (await getDb()).select().from(guests).orderBy(asc(guests.id)), versions: await readVersions() });

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
  });

  it("seeded guests have their party's adults / kids; the size is their sum", async () => {
    expect(counts(await find("Admin"))).toEqual({ partySize: 2, partyAdults: 2, partyKids: 0 });
  });

  it("dry run reports adults and kids, and writes nothing", async () => {
    const before = await snapshot();
    const { status, body } = await call({ dryRun: true, guests: [{ firstName: "Meera", lastName: "Kids", phone: "+91 90000 10001", partyAdults: 2, partyKids: 2 }] });
    expect(status).toBe(200);
    expect(body.results[0]).toMatchObject({ action: "create", changes: { partyAdults: { from: null, to: 2 }, partyKids: { from: null, to: 2 } } });
    expect(await snapshot()).toEqual(before);
  });

  it("sets adults + kids (kids default 0) and shows them to the guest", async () => {
    expect((await call({ guests: [{ firstName: "Meera", lastName: "Kids", phone: "+91 90000 10001", partyName: "The Kids family", partyAdults: 2, partyKids: 2 }] })).status).toBe(200);
    expect(counts(await find("Kids"))).toEqual({ partySize: 4, partyAdults: 2, partyKids: 2 });
    const profile = await (await me(req("GET", "/api/me", { cookie: await loginAs("Kids", "0001") }))).json();
    expect(profile.guest ?? profile).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });

    await call({ guests: [{ firstName: "Solo", lastName: "Adults", phone: "+91 90000 10002", partyAdults: 3 }] });
    expect(counts(await find("Adults"))).toEqual({ partySize: 3, partyAdults: 3, partyKids: 0 });
  });

  it("an omitted side keeps its stored value", async () => {
    const { body } = await call({ dryRun: true, guests: [{ lastName: "Kids", phone: "0001", partyKids: 3 }] });
    expect(body.results[0]).toMatchObject({ action: "update", changes: { partyKids: { from: 2, to: 3 } } });
    expect(body.results[0].changes).not.toHaveProperty("partyAdults");
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyKids: 3 }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: 5, partyAdults: 2, partyKids: 3 });
    // Same values again → unchanged.
    expect((await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: 2, partyKids: 3 }] })).body.results[0].action).toBe("unchanged");
  });

  it("invalid counts are errors; nothing is saved; partySize is no longer a parameter", async () => {
    const before = await snapshot();
    const { status, body } = await call({
      guests: [
        { firstName: "Ok", lastName: "Fine", phone: "+91 90000 10003", partyAdults: 2 },
        { lastName: "Kids", phone: "0001", partySize: 5 },
      ],
    });
    expect(status).toBe(400);
    expect(body.results[1]).toMatchObject({ action: "error", errors: { partySize: expect.stringMatching(/Unknown field/) } });
    expect(await snapshot()).toEqual(before);
    // Kids alone for a guest whose adults are unknown, and an empty party.
    const r = await call({ dryRun: true, guests: [{ firstName: "No", lastName: "Counts", phone: "+91 90000 10009", partyKids: 1 }, { lastName: "Kids", phone: "0001", partyAdults: 0, partyKids: 0 }] });
    expect(r.body.results[0].errors).toHaveProperty("partyAdults");
    expect(r.body.results[1].errors?.partyAdults).toMatch(/at least 1/);
    // Type / range errors come from the schema.
    const bad = await call({ dryRun: true, guests: [{ lastName: "Kids", phone: "0001", partyAdults: -1, partyKids: "two" }] });
    expect(bad.body.results[0].errors).toEqual({ partyAdults: "Number of adults can't be negative", partyKids: "Number of kids (partyKids) must be a whole number" });
  });

  it("null clears both", async () => {
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: 4, partyKids: 2 }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: 6, partyAdults: 4, partyKids: 2 });
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: null, partyKids: null }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: null, partyAdults: null, partyKids: null });
  });

  it("writes bump the guests data version (cached lists refresh)", async () => {
    const before = (await readVersions()).guests;
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: 1, partyKids: 1 }] });
    expect((await readVersions()).guests).toBeGreaterThan(before);
    expect(counts(await find("Kids"))).toEqual({ partySize: 2, partyAdults: 1, partyKids: 1 });
  });

  it("single-guest routes take partyAdults / partyKids too", async () => {
    const res = await create(req("POST", "/x", { cookie: admin, body: { firstName: "Ana", lastName: "Single", phone: "+91 90000 10004", partyAdults: 1, partyKids: 2 } }));
    expect(res.status).toBe(201);
    const { guest } = await res.json();
    expect(counts(guest)).toEqual({ partySize: 3, partyAdults: 1, partyKids: 2 });
    const upd = await patch(req("PATCH", "/x", { cookie: admin, body: { partyKids: 0 } }), ctx(guest.id));
    expect(counts((await upd.json()).guest)).toEqual({ partySize: 1, partyAdults: 1, partyKids: 0 });
    const bad = await patch(req("PATCH", "/x", { cookie: admin, body: { partyAdults: 0, partyKids: 0 } }), ctx(guest.id));
    expect(bad.status).toBe(400);
  });
});
