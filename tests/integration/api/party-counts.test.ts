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

  it("existing guests keep their party size with an unknown split", async () => {
    expect(counts(await find("Admin"))).toEqual({ partySize: 2, partyAdults: null, partyKids: null });
  });

  it("dry run reports adults, kids and the computed total, and writes nothing", async () => {
    const before = await snapshot();
    const { status, body } = await call({ dryRun: true, guests: [{ firstName: "Meera", lastName: "Kids", phone: "+91 90000 10001", partyAdults: 2, partyKids: 2 }] });
    expect(status).toBe(200);
    expect(body.results[0]).toMatchObject({
      action: "create",
      changes: { partySize: { from: null, to: 4 }, partyAdults: { from: null, to: 2 }, partyKids: { from: null, to: 2 } },
    });
    expect(await snapshot()).toEqual(before);
  });

  it("sets partySize = adults + kids (kids default 0) and shows them to the guest", async () => {
    expect((await call({ guests: [{ firstName: "Meera", lastName: "Kids", phone: "+91 90000 10001", partyName: "The Kids family", partyAdults: 2, partyKids: 2 }] })).status).toBe(200);
    expect(counts(await find("Kids"))).toEqual({ partySize: 4, partyAdults: 2, partyKids: 2 });
    const profile = await (await me(req("GET", "/api/me", { cookie: await loginAs("Kids", "0001") }))).json();
    expect(profile.guest ?? profile).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });

    await call({ guests: [{ firstName: "Solo", lastName: "Adults", phone: "+91 90000 10002", partyAdults: 3 }] });
    expect(counts(await find("Adults"))).toEqual({ partySize: 3, partyAdults: 3, partyKids: 0 });
  });

  it("an omitted side keeps its stored value; the diff shows the new total", async () => {
    const { body } = await call({ dryRun: true, guests: [{ lastName: "Kids", phone: "0001", partyKids: 3 }] });
    expect(body.results[0]).toMatchObject({ action: "update", changes: { partyKids: { from: 2, to: 3 }, partySize: { from: 4, to: 5 } } });
    expect(body.results[0].changes).not.toHaveProperty("partyAdults");
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyKids: 3 }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: 5, partyAdults: 2, partyKids: 3 });
    // Same values again → unchanged.
    expect((await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: 2, partyKids: 3, partySize: 5 }] })).body.results[0].action).toBe("unchanged");
  });

  it("partySize that doesn't equal adults + kids is an error on partySize; nothing is saved", async () => {
    const before = await snapshot();
    const { status, body } = await call({
      guests: [
        { firstName: "Ok", lastName: "Fine", phone: "+91 90000 10003", partySize: 2 },
        { lastName: "Kids", phone: "0001", partyAdults: 2, partyKids: 2, partySize: 5 },
      ],
    });
    expect(status).toBe(400);
    expect(body.results[1]).toMatchObject({ action: "error", errors: { partySize: "Party size must equal adults + kids" } });
    expect(await snapshot()).toEqual(before);
    // Kids alone for a guest whose adults are unknown, and an empty party.
    const r = await call({ dryRun: true, guests: [{ lastName: "Admin", phone: "0000", partyKids: 1 }, { lastName: "Kids", phone: "0001", partyAdults: 0, partyKids: 0 }] });
    expect(r.body.results[0].errors).toHaveProperty("partyAdults");
    expect(r.body.results[1].errors?.partyAdults).toMatch(/at least 1/);
    // Type / range errors come from the schema.
    const bad = await call({ dryRun: true, guests: [{ lastName: "Kids", phone: "0001", partyAdults: -1, partyKids: "two" }] });
    expect(bad.body.results[0].errors).toEqual({ partyAdults: "Number of adults can't be negative", partyKids: "Number of kids (partyKids) must be a whole number" });
  });

  it("partySize alone keeps a matching split and clears one that no longer adds up", async () => {
    expect((await call({ guests: [{ lastName: "Kids", phone: "0001", partySize: 5 }] })).body.results[0].action).toBe("unchanged");
    const { body } = await call({ guests: [{ lastName: "Kids", phone: "0001", partySize: 6 }] });
    expect(body.results[0].changes).toEqual({
      partySize: { from: 5, to: 6 },
      partyAdults: { from: 2, to: null },
      partyKids: { from: 3, to: null },
    });
    expect(counts(await find("Kids"))).toEqual({ partySize: 6, partyAdults: null, partyKids: null });
  });

  it("null clears the split and keeps the total; partySize null clears everything", async () => {
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: 4, partyKids: 2 }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: 6, partyAdults: 4, partyKids: 2 });
    await call({ guests: [{ lastName: "Kids", phone: "0001", partyAdults: null, partyKids: null }] });
    expect(counts(await find("Kids"))).toEqual({ partySize: 6, partyAdults: null, partyKids: null });
    await call({ guests: [{ lastName: "Adults", phone: "0002", partySize: null }] });
    expect(counts(await find("Adults"))).toEqual({ partySize: null, partyAdults: null, partyKids: null });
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
    const bad = await patch(req("PATCH", "/x", { cookie: admin, body: { partyAdults: 2, partySize: 3 } }), ctx(guest.id));
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues).toEqual({ partySize: "Party size must equal adults + kids" });
  });
});
