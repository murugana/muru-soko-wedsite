import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { ensureTestAccounts } from "@/server/db/seed-data";
import { GET as getArrival, PUT as putArrival } from "@/app/api/me/arrival/route";
import { GET as me } from "@/app/api/me/route";
import { GET as list, POST as create } from "@/app/api/admin/guests/route";
import { PATCH as patch } from "@/app/api/admin/guests/[id]/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { getPartyArrival } from "@/server/arrival";
import { getGuestFromCookieValue } from "@/server/auth";
import type { ArrivalResponse, GuestRecord } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

async function addGuest(admin: string, body: Record<string, unknown>): Promise<GuestRecord> {
  const res = await create(req("POST", "/x", { cookie: admin, body }));
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()).guest;
}

const arrivalOf = async (cookie: string): Promise<ArrivalResponse> => (await getArrival(req("GET", "/x", { cookie }))).json();
const sessionOf = (cookie: string) => getGuestFromCookieValue(cookie.split("=")[1]);

describe("party fields + /api/me/arrival", () => {
  let admin: string;
  let guest: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });

  it("seeds the test accounts with their parties", async () => {
    const { guests: all } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(all.find((g: GuestRecord) => g.lastName === "Admin")).toMatchObject({ partyName: "Admin", partySize: 2, arrival: null });
    expect(all.find((g: GuestRecord) => g.lastName === "Guest")).toMatchObject({ partyName: "Guest", partySize: 1 });
  });

  it("ensureTestAccounts fills an empty party but never overwrites an admin edit", async () => {
    const db = await getDb();
    await db.update(guests).set({ partyName: null, partySize: null }).where(eq(guests.lastName, "Admin"));
    await db.update(guests).set({ partyName: "Renamed party", partySize: 4 }).where(eq(guests.lastName, "Guest"));
    await ensureTestAccounts(db);
    const rows = await db.select({ lastName: guests.lastName, partyName: guests.partyName, partySize: guests.partySize }).from(guests);
    expect(rows).toEqual(
      expect.arrayContaining([
        { lastName: "Admin", partyName: "Admin", partySize: 2 },
        { lastName: "Guest", partyName: "Renamed party", partySize: 4 },
      ]),
    );
    await db.update(guests).set({ partyName: "Guest", partySize: 1 }).where(eq(guests.lastName, "Guest"));
  });

  it("test accounts hold every invitation: filled in where empty, admin edits kept; the e2e seed can set the Guest's", async () => {
    const db = await getDb();
    const invitations = async () =>
      Object.fromEntries((await db.select({ lastName: guests.lastName, invitations: guests.invitations }).from(guests)).map((r) => [r.lastName, r.invitations]));
    expect(await invitations()).toMatchObject({ Admin: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"], Guest: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] });
    await db.update(guests).set({ invitations: [] }).where(eq(guests.lastName, "Admin"));
    await db.update(guests).set({ invitations: ["mehendi"] }).where(eq(guests.lastName, "Guest"));
    await ensureTestAccounts(db);
    expect(await invitations()).toMatchObject({ Admin: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"], Guest: ["mehendi"] });
    await ensureTestAccounts(db, { guestInvitations: ["marriage", "resort-events"] });
    expect(await invitations()).toMatchObject({ Admin: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"], Guest: ["marriage", "resort-events"] });
    await db.update(guests).set({ invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] }).where(eq(guests.lastName, "Guest"));
  });

  it("requires a login", async () => {
    expect((await getArrival(req("GET", "/x"))).status).toBe(401);
    expect((await putArrival(req("PUT", "/x", { body: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00Z" } }))).status).toBe(401);
  });

  it("validates input", async () => {
    const bad = await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: "EK 544" } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues).toEqual({ arrivalAt: "Please enter your arrival date and time" });
    const bad2 = await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: "!!", arrivalAt: "nope" } }));
    expect(Object.keys((await bad2.json()).issues).sort()).toEqual(["arrivalAt", "flightNumber"]);
    expect((await putArrival(req("PUT", "/x", { cookie: guest, body: "{" }))).status).toBe(400);
  });

  it("saves, returns, and clears the guest's own arrival; the session profile follows", async () => {
    expect(await arrivalOf(guest)).toEqual({ arrival: null, selfArranged: false, party: { partyName: "Guest", filled: false, filledBy: null } });
    const res = await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: "ek 544", arrivalAt: "2026-12-08T03:35:00+05:30" } }));
    expect(res.status).toBe(200);
    const data: ArrivalResponse = await res.json();
    expect(data.arrival).toMatchObject({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect(data.arrival!.updatedAt).toBeTruthy();
    expect(data.party).toMatchObject({ partyName: "Guest", filled: true, filledBy: { firstName: "Test", lastName: "Guest" } });
    expect(await arrivalOf(guest)).toEqual(data);
    expect((await (await me(req("GET", "/x", { cookie: guest }))).json()).guest.arrival).toMatchObject({ flightNumber: "EK 544" });

    const cleared = await (await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: null, arrivalAt: null } }))).json();
    expect(cleared).toEqual({ arrival: null, selfArranged: false, party: { partyName: "Guest", filled: false, filledBy: null } });
  });

  it("treats the party as done once any member (same name, any case) has entered arrival details", async () => {
    await addGuest(admin, { firstName: "Ravi", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family", partySize: 3 });
    await addGuest(admin, { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 22222", partyName: "the  SHARMA family" });
    await addGuest(admin, { firstName: "Solo", lastName: "Traveller", phone: "+91 90000 33333" });
    const ravi = await loginAs("Sharma", "1111");
    const priya = await loginAs("Sharma", "2222");
    const solo = await loginAs("Traveller", "3333");

    const priyaProfile = (await sessionOf(priya))!;
    expect(priyaProfile.partyName).toBe("The Sharma family"); // joins the existing party's spelling
    expect((await getPartyArrival(priyaProfile)).filled).toBe(false); // cached now

    await putArrival(req("PUT", "/x", { cookie: ravi, body: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00Z" } }));

    // The cached status is refreshed by the guests data_versions stamp.
    const after = await getPartyArrival((await sessionOf(priya))!);
    expect(after).toMatchObject({ filled: true, filledBy: { firstName: "Ravi", lastName: "Sharma", arrival: { flightNumber: "QR 528" } } });
    expect((await arrivalOf(priya)).arrival).toBeNull();

    // Guests without a party name are a party of one; other parties are unaffected.
    expect((await arrivalOf(solo)).party).toEqual({ partyName: null, filled: false, filledBy: null });
    expect((await arrivalOf(guest)).party.filled).toBe(false);
    expect((await getPartyArrival((await sessionOf(admin))!)).filled).toBe(false);
  });

  it("admin create / update / list carry party name, size and extra bed", async () => {
    const g = await addGuest(admin, {
      firstName: "Meera",
      lastName: "Iyer",
      phone: "+91 90000 44444",
      partyName: "  The Iyers ",
      partySize: 2,
      accommodation: { extraBed: true },
    });
    expect(g).toMatchObject({ partyName: "The Iyers", partySize: 2, accommodation: { extraBed: true }, arrival: null });

    const upd = await (await patch(req("PATCH", "/x", { cookie: admin, body: { partySize: 4 } }), ctx(g.id))).json();
    expect(upd.guest).toMatchObject({ partyName: "The Iyers", partySize: 4, accommodation: { extraBed: true } });
    const cleared = await (await patch(req("PATCH", "/x", { cookie: admin, body: { partyName: null, accommodation: { extraBed: false } } }), ctx(g.id))).json();
    expect(cleared.guest).toMatchObject({ partyName: null, partySize: 4, accommodation: { extraBed: false } });

    const bad = await patch(req("PATCH", "/x", { cookie: admin, body: { partySize: 0 } }), ctx(g.id));
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues).toHaveProperty("partySize");

    const { guests: all } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(all.find((x: GuestRecord) => x.firstName === "Ravi").arrival).toMatchObject({ flightNumber: "QR 528" });
  });

  it("the upsert procedure sets the party fields, and leaves them unchanged when omitted", async () => {
    const run = async (body: unknown) => (await upsert(req("POST", "/x", { cookie: admin, body }))).json();
    const first = await run({
      guests: [
        { firstName: "Kavya", lastName: "Nair", phone: "+91 90000 55555", partyName: "  The  Nairs ", partySize: 5, extraBed: true, stayingOnProperty: false },
        { firstName: "Arun", lastName: "Nair", phone: "+91 90000 66666", partyName: "The Nairs" },
      ],
    });
    expect(first.summary).toEqual({ created: 2, updated: 0, unchanged: 0, errors: 0 });

    const second = await run({ guests: [{ lastName: "Nair", phone: "+91 90000 55555", invitations: ["mehendi"], roomNumber: "12", notes: "Updated without party fields" }] });
    expect(second.results[0]).toMatchObject({ action: "update" });
    expect(Object.keys(second.results[0].changes).sort()).toEqual(["invitations", "notes", "roomNumber"]);

    const { guests: all } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(all.find((x: GuestRecord) => x.firstName === "Kavya")).toMatchObject({
      invitations: ["mehendi"],
      partyName: "The Nairs",
      partySize: 5,
      accommodation: { extraBed: true, roomNumber: "12", notes: "Updated without party fields" },
    });
    expect(all.find((x: GuestRecord) => x.firstName === "Arun")).toMatchObject({ partyName: "The Nairs", partySize: null, accommodation: { extraBed: false } });

    const bad = await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ firstName: "Bad", lastName: "Size", phone: "+91 90000 77777", partySize: "many" }] } }));
    expect(bad.status).toBe(400);
    const r = await bad.json();
    expect(r.summary.created).toBe(0);
    expect(r.results[0].errors).toHaveProperty("partySize");
  });
});
