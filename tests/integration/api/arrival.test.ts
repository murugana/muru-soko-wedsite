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
    await db.update(guests).set({ partyName: null, partyAdults: null, partyKids: null }).where(eq(guests.lastName, "Admin"));
    await db.update(guests).set({ partyName: "Renamed party", partyAdults: 4, partyKids: 0 }).where(eq(guests.lastName, "Guest"));
    await ensureTestAccounts(db);
    const rows = await db.select({ lastName: guests.lastName, partyName: guests.partyName, partyAdults: guests.partyAdults }).from(guests);
    expect(rows).toEqual(
      expect.arrayContaining([
        { lastName: "Admin", partyName: "Admin", partyAdults: 2 },
        { lastName: "Guest", partyName: "Renamed party", partyAdults: 4 },
      ]),
    );
    await db.update(guests).set({ partyName: "Guest", partyAdults: 1 }).where(eq(guests.lastName, "Guest"));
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
    expect(await arrivalOf(guest)).toMatchObject({ arrival: null, selfArranged: false, party: { partyName: "Guest", filled: false, filledBy: null } });
    expect((await arrivalOf(guest)).members).toEqual([
      expect.objectContaining({ firstName: "Test", lastName: "Guest", you: true, kid: false, arrival: null, selfArranged: false, by: null }),
    ]);
    const res = await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: "ek 544", arrivalAt: "2026-12-08T03:35:00+05:30" } }));
    expect(res.status).toBe(200);
    const data: ArrivalResponse = await res.json();
    expect(data.arrival).toMatchObject({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect(data.arrival!.updatedAt).toBeTruthy();
    expect(data.party).toMatchObject({ partyName: "Guest", filled: true, filledBy: { firstName: "Test", lastName: "Guest" } });
    expect(await arrivalOf(guest)).toEqual(data);
    expect((await (await me(req("GET", "/x", { cookie: guest }))).json()).guest.arrival).toMatchObject({ flightNumber: "EK 544" });

    const cleared = await (await putArrival(req("PUT", "/x", { cookie: guest, body: { flightNumber: null, arrivalAt: null } }))).json();
    expect(cleared).toMatchObject({ arrival: null, selfArranged: false, party: { partyName: "Guest", filled: false, filledBy: null } });
  });

  it("answers are per person: a member answers for the people they pick (applyTo), recorded as given by them", async () => {
    await addGuest(admin, { firstName: "Ravi", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family", partyAdults: 3 });
    await addGuest(admin, { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 22222", partyName: "the  SHARMA family" });
    await addGuest(admin, { firstName: "Kiran", lastName: "Sharma", phone: null, partyName: "The Sharma family", kid: true });
    await addGuest(admin, { firstName: "Solo", lastName: "Traveller", phone: "+91 90000 33333" });
    const ravi = await loginAs("Sharma", "1111");
    const priya = await loginAs("Sharma", "2222");
    const solo = await loginAs("Traveller", "3333");

    const priyaProfile = (await sessionOf(priya))!;
    expect(priyaProfile.partyName).toBe("The Sharma family"); // joins the existing party's spelling
    expect((await getPartyArrival(priyaProfile)).filled).toBe(false); // cached now

    // Ravi's own answer doesn't cover Priya.
    await putArrival(req("PUT", "/x", { cookie: ravi, body: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00Z" } }));
    expect((await getPartyArrival((await sessionOf(priya))!)).filled).toBe(false);
    const forRavi = await arrivalOf(ravi);
    expect(forRavi.members.map((m) => [m.firstName, m.you, m.kid, m.arrival?.flightNumber ?? null, m.by])).toEqual([
      ["Ravi", true, false, "QR 528", "you"],
      ["Kiran", false, true, null, null],
      ["Priya", false, false, null, null],
    ]);

    // Ravi answers for Priya and Kiran too.
    const ids = forRavi.members.map((m) => m.guestId);
    const saved = await putArrival(req("PUT", "/x", { cookie: ravi, body: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00Z", applyTo: ids } }));
    expect(saved.status).toBe(200);
    // The cached status is refreshed by the guests data_versions stamp.
    const after = await getPartyArrival((await sessionOf(priya))!);
    expect(after).toMatchObject({ filled: true, filledBy: { firstName: "Ravi", lastName: "Sharma", arrival: { flightNumber: "QR 528" } } });
    expect((await arrivalOf(priya)).arrival).toMatchObject({ flightNumber: "QR 528" });
    expect((await arrivalOf(priya)).members.find((m) => m.you)).toMatchObject({ by: "Ravi Sharma" });
    expect((await (await me(req("GET", "/x", { cookie: priya }))).json()).guest.arrival).toMatchObject({ flightNumber: "QR 528" });

    // Priya overrides hers: her own answer now; Ravi's and Kiran's stay.
    await putArrival(req("PUT", "/x", { cookie: priya, body: { selfArranged: true } }));
    const forPriya = await arrivalOf(priya);
    expect(forPriya.members.map((m) => [m.firstName, m.arrival?.flightNumber ?? (m.selfArranged ? "own way" : null), m.by])).toEqual([
      ["Priya", "own way", "you"],
      ["Kiran", "QR 528", "Ravi Sharma"],
      ["Ravi", "QR 528", null], // his own
    ]);

    // "unanswered" = the saver plus members without an answer; someone outside the party is refused.
    const outside = await putArrival(req("PUT", "/x", { cookie: ravi, body: { selfArranged: true, applyTo: [(await sessionOf(solo))!.id] } }));
    expect(outside.status).toBe(400);
    expect((await outside.json()).error).toMatch(/people in your party/);

    // Guests without a party name only answer for themselves; other parties are unaffected.
    expect((await arrivalOf(solo)).party).toEqual({ partyName: null, filled: false, filledBy: null });
    expect((await arrivalOf(guest)).party.filled).toBe(false);
    expect((await getPartyArrival((await sessionOf(admin))!)).filled).toBe(false);
  });

  it("the banner's \"unanswered\" answers for the saver and every member without an answer", async () => {
    await addGuest(admin, { firstName: "Anu", lastName: "Menon", phone: "+91 90000 88888", partyName: "The Menons" });
    await addGuest(admin, { firstName: "Vik", lastName: "Menon", phone: "+91 90000 99999", partyName: "The Menons" });
    const anu = await loginAs("Menon", "8888");
    const vik = await loginAs("Menon", "9999");
    await putArrival(req("PUT", "/x", { cookie: vik, body: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00Z" } }));
    const res = await (await putArrival(req("PUT", "/x", { cookie: anu, body: { selfArranged: true, applyTo: "unanswered" } }))).json();
    expect(res.members.map((m: { firstName: string; selfArranged: boolean; arrival: unknown }) => [m.firstName, m.selfArranged, !!m.arrival])).toEqual([
      ["Anu", true, false],
      ["Vik", false, true], // already answered: left alone
    ]);
  });

  it("admin create / update / list carry party name and counts", async () => {
    const g = await addGuest(admin, {
      firstName: "Meera",
      lastName: "Iyer",
      phone: "+91 90000 44444",
      partyName: "  The Iyers ",
      partyAdults: 2,
    });
    expect(g).toMatchObject({ partyName: "The Iyers", partySize: 2, partyAdults: 2, partyKids: 0, arrival: null });

    const upd = await (await patch(req("PATCH", "/x", { cookie: admin, body: { partyAdults: 4 } }), ctx(g.id))).json();
    expect(upd.guest).toMatchObject({ partyName: "The Iyers", partySize: 4 });
    const cleared = await (await patch(req("PATCH", "/x", { cookie: admin, body: { partyName: null } }), ctx(g.id))).json();
    expect(cleared.guest).toMatchObject({ partyName: null, partySize: 4 });

    const bad = await patch(req("PATCH", "/x", { cookie: admin, body: { partyAdults: -1 } }), ctx(g.id));
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues).toHaveProperty("partyAdults");

    const { guests: all } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(all.find((x: GuestRecord) => x.firstName === "Ravi").arrival).toMatchObject({ flightNumber: "QR 528" });
  });

  it("the upsert procedure sets the party fields, and leaves them unchanged when omitted", async () => {
    const run = async (body: unknown) => (await upsert(req("POST", "/x", { cookie: admin, body }))).json();
    const first = await run({
      guests: [
        { firstName: "Kavya", lastName: "Nair", phone: "+91 90000 55555", partyName: "  The  Nairs ", partyAdults: 5, needsExtraBed: true, stayingOnProperty: false },
        { firstName: "Arun", lastName: "Nair", phone: "+91 90000 66666", partyName: "The Nairs" },
      ],
    });
    expect(first.summary).toEqual({ created: 2, updated: 0, unchanged: 0, errors: 0 });

    const second = await run({ guests: [{ lastName: "Nair", phone: "+91 90000 55555", invitations: ["mehendi"], notes: "Updated without party fields" }] });
    expect(second.results[0]).toMatchObject({ action: "update" });
    expect(Object.keys(second.results[0].changes).sort()).toEqual(["invitations", "notes"]);

    const { guests: all } = await (await list(req("GET", "/x", { cookie: admin }))).json();
    expect(all.find((x: GuestRecord) => x.firstName === "Kavya")).toMatchObject({
      invitations: ["mehendi"],
      partyName: "The Nairs",
      partySize: 5,
      needsExtraBed: true,
      accommodation: { notes: "Updated without party fields" },
    });
    // A party fact: Arun joined the party and holds its counts.
    expect(all.find((x: GuestRecord) => x.firstName === "Arun")).toMatchObject({ partyName: "The Nairs", partySize: 5, needsExtraBed: false });

    const bad = await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ firstName: "Bad", lastName: "Size", phone: "+91 90000 77777", partyAdults: "many" }] } }));
    expect(bad.status).toBe(400);
    const r = await bad.json();
    expect(r.summary.created).toBe(0);
    expect(r.results[0].errors).toHaveProperty("partyAdults");
  });
});
