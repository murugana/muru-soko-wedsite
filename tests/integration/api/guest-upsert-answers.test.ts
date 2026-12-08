/**
 * The upsert procedure's profile-answer parameters (answered on /party, editable in the admin guest table):
 * `attending` (event slugs or ids → stored as ids, reported as slugs; [] = none, null = not answered),
 * `needsTransport` and `noHotel` (clears the hotel; a hotel / the resort clears it; both together is an error).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { events, guests } from "@/server/db/schema";
import { seedEventsIfEmpty } from "@/server/db/seed-data";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { GuestUpsertResponse } from "@/lib/types";
import { loginAs, req } from "./_helpers";

describe("upsert: attending / needsTransport / noHotel", () => {
  let admin: string;
  const slugId: Record<string, string> = {};
  const call = async (guestsBody: unknown[], dryRun = false) => {
    const res = await upsert(req("POST", "/x", { cookie: admin, body: { guests: guestsBody, dryRun } }));
    return { status: res.status, body: (await res.json()) as GuestUpsertResponse };
  };
  const row = async (lastName: string) => (await (await getDb()).select().from(guests).where(eq(guests.lastName, lastName)))[0];

  beforeAll(async () => {
    await resetDbForTests();
    await seedEventsIfEmpty(await getDb());
    admin = await loginAs("Admin");
    for (const e of await (await getDb()).select({ id: events.id, slug: events.slug }).from(events)) slugId[e.slug] = e.id;
  });

  it("stores slugs as ids (any case, ids accepted too) and reports changes as slugs", async () => {
    const r = await call([{ firstName: "Ana", lastName: "Answers", phone: "+91 90000 50000", attending: "Reception; muhurtham", needsTransport: true }]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await row("Answers")).toMatchObject({ attendingEventIds: [slugId.reception, slugId.muhurtham], needsTransport: true, noHotel: false });
    const u = await call([{ lastName: "Answers", phone: "+91 90000 50000", attending: [slugId["wedding-lunch"]] }]);
    expect(u.body.results[0].action).toBe("update");
    expect(u.body.results[0].changes?.attending).toEqual({ from: ["reception", "muhurtham"], to: ["wedding-lunch"] });
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", attending: [] }])).status).toBe(200);
    expect((await row("Answers")).attendingEventIds).toEqual([]);
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", attending: null, needsTransport: null }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ attendingEventIds: null, needsTransport: null });
  });

  it("an unknown event fails the row and saves nothing", async () => {
    const r = await call([{ lastName: "Answers", phone: "+91 90000 50000", attending: ["no-such-event"] }]);
    expect(r.status).toBe(400);
    expect(Object.values(r.body.results[0].errors ?? {}).join(" ")).toMatch(/There is no event/);
  });

  it("noHotel clears the hotel; choosing a hotel clears noHotel; both at once is an error", async () => {
    await call([{ lastName: "Answers", phone: "+91 90000 50000", hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true }]);
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", noHotel: true }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ noHotel: true, hotelName: null, stayingOnProperty: false });
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ noHotel: false, stayingOnProperty: true });
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", noHotel: true, hotelName: "Seaside Inn" }])).status).toBe(400);
  });

  it("needsReturnTransport is its own answer (set, cleared, reported as a change)", async () => {
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", needsTransport: false, needsReturnTransport: true }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ needsTransport: false, needsReturnTransport: true });
    const u = await call([{ lastName: "Answers", phone: "+91 90000 50000", needsReturnTransport: null }]);
    expect(u.body.results[0].changes?.needsReturnTransport).toEqual({ from: true, to: null });
  });

  it("leaveAt / return flight: IST wall clock → UTC, flight number + time go together, clearing one clears both", async () => {
    const r = await call([{ lastName: "Answers", phone: "+91 90000 50000", leaveAt: "2026-12-11 07:00", departureFlight: " ek  545 ", departureAt: "2026-12-11T10:15" }]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const saved = await row("Answers");
    expect(saved.leaveAt?.toISOString()).toBe("2026-12-11T01:30:00.000Z");
    expect(saved.departureFlight).toBe("EK 545");
    expect(saved.departureAt?.toISOString()).toBe("2026-12-11T04:45:00.000Z");
    expect(saved.departureUpdatedAt).not.toBeNull();
    // A flight number without a time (and none saved) is an error.
    expect((await call([{ firstName: "Bo", lastName: "Flightless", phone: "+91 90000 50001", departureFlight: "AI 101" }])).status).toBe(400);
    // Changing just the time keeps the saved number.
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", departureAt: "2026-12-11 11:00" }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ departureFlight: "EK 545" });
    // Clearing the number clears the time too; the leave-by time stays.
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", departureFlight: null }])).status).toBe(200);
    expect(await row("Answers")).toMatchObject({ departureFlight: null, departureAt: null });
    expect((await row("Answers")).leaveAt).not.toBeNull();
    // A date outside the wedding window is a typo.
    expect((await call([{ lastName: "Answers", phone: "+91 90000 50000", leaveAt: "2062-12-11 07:00" }])).status).toBe(400);
  });
});
