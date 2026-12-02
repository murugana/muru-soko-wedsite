/** The upsert procedure's arrival parameters and party-name spelling (dry run + apply). */
import { beforeAll, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { readVersions } from "@/server/cache";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as list } from "@/app/api/admin/guests/route";
import { GET as getArrival } from "@/app/api/me/arrival/route";
import { parseGuestTsv } from "@/lib/guest-tsv";
import type { ArrivalResponse, GuestRecord, GuestUpsertResponse } from "@/lib/types";
import { loginAs, req } from "./_helpers";

describe("guest upsert: arrival parameters + party spelling", () => {
  let admin: string;
  const call = async (body: unknown) => {
    const res = await upsert(req("POST", "/x", { cookie: admin, body }));
    return { status: res.status, body: (await res.json()) as GuestUpsertResponse };
  };
  const all = async (): Promise<GuestRecord[]> => (await (await list(req("GET", "/x", { cookie: admin }))).json()).guests;
  const find = async (first: string) => (await all()).find((g) => g.firstName === first)!;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
  });

  it("dry run reports arrival changes in UTC and writes nothing; apply saves them", async () => {
    const body = {
      guests: [
        { firstName: "Asha", lastName: "Raman", phone: "+91 90000 11111", arrivalFlight: "ek 544", arrivalAt: "2026-12-08 03:35" },
        { firstName: "Bala", lastName: "Raman", phone: "+91 90000 22222", arrivalSelfArranged: true },
      ],
    };
    const db = await getDb();
    const before = { rows: await db.select().from(guests).orderBy(asc(guests.id)), versions: await readVersions() };
    const dry = await call({ ...body, dryRun: true });
    expect(dry.status).toBe(200);
    expect(dry.body.results[0].changes).toMatchObject({
      arrivalFlight: { from: null, to: "EK 544" },
      arrivalAt: { from: null, to: "2026-12-07T22:05:00.000Z" },
    });
    expect(dry.body.results[0].changes).not.toHaveProperty("arrivalSelfArranged");
    expect(dry.body.results[1].changes).toMatchObject({ arrivalSelfArranged: { from: null, to: true } });
    expect({ rows: await db.select().from(guests).orderBy(asc(guests.id)), versions: await readVersions() }).toEqual(before);

    expect((await call(body)).status).toBe(200);
    expect(await find("Asha")).toMatchObject({ arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" }, arrivalSelfArranged: false });
    expect((await find("Asha")).arrival!.updatedAt).toBeTruthy();
    expect(await find("Bala")).toMatchObject({ arrival: null, arrivalSelfArranged: true });
    // The guest sees it on /travel.
    const bala = await loginAs("Raman", "2222");
    expect(((await (await getArrival(req("GET", "/x", { cookie: bala }))).json()) as ArrivalResponse).selfArranged).toBe(true);
  });

  it("switching between a flight and 'own way' clears the other; unchanged values are unchanged", async () => {
    const r1 = await call({ guests: [{ lastName: "Raman", phone: "+91 90000 11111", arrivalSelfArranged: true }] });
    expect(r1.body.results[0].changes).toEqual({
      arrivalFlight: { from: "EK 544", to: null },
      arrivalAt: { from: "2026-12-07T22:05:00.000Z", to: null },
      arrivalSelfArranged: { from: false, to: true },
    });
    const r2 = await call({ guests: [{ lastName: "Raman", phone: "+91 90000 22222", arrivalFlight: "QR 528", arrivalAt: "2026-12-07T20:10:00Z" }] });
    expect(r2.body.results[0].changes).toMatchObject({ arrivalSelfArranged: { from: true, to: false }, arrivalFlight: { to: "QR 528" } });
    const same = await call({ guests: [{ lastName: "Raman", phone: "+91 90000 22222", arrivalFlight: "qr 528", arrivalAt: "2026-12-08 01:40" }] });
    expect(same.body.results[0].action).toBe("unchanged");
    const cleared = await call({ guests: [{ lastName: "Raman", phone: "+91 90000 22222", arrivalFlight: null }] });
    expect(cleared.body.results[0].changes).toMatchObject({ arrivalFlight: { to: null }, arrivalAt: { to: null } });
    expect(await find("Bala")).toMatchObject({ arrival: null, arrivalSelfArranged: false });
  });

  it("rejects inconsistent arrival rows (all-or-nothing)", async () => {
    const r = await call({
      guests: [
        { firstName: "Chitra", lastName: "Nair", phone: "+91 90000 33333", arrivalFlight: "EK 544" },
        { firstName: "Dev", lastName: "Nair", phone: "+91 90000 44444", arrivalSelfArranged: true, arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" },
        { firstName: "Esha", lastName: "Nair", phone: "+91 90000 55555", arrivalAt: "next tuesday" },
      ],
    });
    expect(r.status).toBe(400);
    expect(r.body.results.map((x) => Object.keys(x.errors ?? {}))).toEqual([["arrivalAt"], ["arrivalSelfArranged"], ["arrivalAt"]]);
    expect((await all()).some((g) => g.lastName === "Nair")).toBe(false);
  });

  it("party names join an existing party's spelling and report existing / new", async () => {
    await call({ guests: [{ firstName: "Ravi", lastName: "Sharma", phone: "+91 90000 61111", partyName: "The Sharma family" }] });
    const dry = await call({
      dryRun: true,
      guests: [
        { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 62222", partyName: "the  SHARMA family" },
        { firstName: "Tara", lastName: "Shrma", phone: "+91 90000 63333", partyName: "The Shrma family" },
        { lastName: "Sharma", phone: "+91 90000 61111", partyName: "The Sharma family" },
      ],
    });
    expect(dry.body.results[0]).toMatchObject({ party: { name: "The Sharma family", status: "existing", members: 1 }, changes: { partyName: { to: "The Sharma family" } } });
    expect(dry.body.results[1]).toMatchObject({ party: { name: "The Shrma family", status: "new", members: 0 } });
    expect(dry.body.results[2]).toMatchObject({ action: "unchanged", party: { name: "The Sharma family", status: "new", members: 0 } });

    await call({ guests: [{ firstName: "Priya", lastName: "Sharma", phone: "+91 90000 62222", partyName: "the  SHARMA family" }] });
    expect((await find("Priya")).partyName).toBe("The Sharma family");

    // Renaming every member in one request keeps the new spelling.
    const renamed = await call({
      guests: [
        { lastName: "Sharma", phone: "+91 90000 61111", partyName: "The SHARMA Family" },
        { lastName: "Sharma", phone: "+91 90000 62222", partyName: "the sharma family" },
      ],
    });
    expect(renamed.body.results.map((x) => x.party?.name)).toEqual(["The SHARMA Family", "The SHARMA Family"]);
    expect((await find("Ravi")).partyName).toBe("The SHARMA Family");
    expect((await find("Priya")).partyName).toBe("The SHARMA Family");
  });

  it("the spreadsheet columns arrive as the same parameters", async () => {
    const parsed = parseGuestTsv(
      ["firstName\tlastName\tphone\tarrivalFlight\tarrivalAt\tarrivalSelfArranged", "Gita\tPillai\t+91 90000 71111\tAI 174\t2026-12-08 23:50\t", "Hari\tPillai\t+91 90000 72222\t\t\tyes"].join("\n"),
    );
    expect(parsed.error).toBeNull();
    const r = await call({ guests: parsed.guests });
    expect(r.status).toBe(200);
    expect(await find("Gita")).toMatchObject({ arrival: { flightNumber: "AI 174", arrivalAt: "2026-12-08T18:20:00.000Z" } });
    expect(await find("Hari")).toMatchObject({ arrivalSelfArranged: true });
  });
});
