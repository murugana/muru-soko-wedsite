/**
 * /api/me/party ("Your party"): anyone in a party can see and answer for every member (staying at / events / transport),
 * add people (no phone = no login), and correct or remove members who can't log in. Every write goes through the
 * upsert procedure: admins + managers get "guest-change", the other member gets "party-update". View-as is read-only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { seedEventsIfEmpty } from "@/server/db/seed-data";
import { setPushSender } from "@/server/push";
import { GET as getParty, POST as addMember } from "@/app/api/me/party/route";
import { DELETE as removeMember, PATCH as patchMember } from "@/app/api/me/party/[id]/route";
import { POST as createHotel } from "@/app/api/admin/hotels/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { VIEW_AS_COOKIE } from "@/server/auth";
import type { PartyView } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });

async function row(id: string) {
  const db = await getDb();
  return (await db.select().from(guests).where(eq(guests.id, id)))[0];
}
async function kinds(kind: "party-update" | "guest-change") {
  const db = await getDb();
  return (await db.select().from(notifications).where(eq(notifications.kind, kind))).sort((a, b) => +a.sentAt - +b.sentAt);
}

describe("/api/me/party", () => {
  let admin: string;
  let priya: string;
  let solo: string;
  const id: Record<string, string> = {};
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();

  beforeAll(async () => {
    await resetDbForTests();
    await seedEventsIfEmpty(await getDb());
    clearDataCache();
    admin = await loginAs("Admin");
    expect((await createHotel(req("POST", "/x", { cookie: admin, body: { name: "Seaside Inn", address: "1 Beach Road" } }))).status).toBe(201);
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Mani", lastName: "Manager", phone: "+91 90000 88888", role: "manager" },
            { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family", invitations: ["marriage", "reception"] },
            { firstName: "Raj", lastName: "Sharma", phone: "+91 90000 22222", partyName: "the sharma  family", invitations: ["reception"] },
            { firstName: "Anu", lastName: "Sharma", phone: null, kid: true, partyName: "The Sharma family", invitations: ["reception"] },
            { firstName: "Sol", lastName: "Alone", phone: "+91 90000 33333" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    priya = await loginAs("Sharma", "1111");
    solo = await loginAs("Alone", "3333");
    const db = await getDb();
    for (const g of await db.select({ id: guests.id, firstName: guests.firstName }).from(guests)) id[g.firstName] = g.id;
    for (const [cookie, name] of [
      [admin, "admin"],
      [await loginAs("Manager", "8888"), "manager"],
      [priya, "priya"],
      [await loginAs("Sharma", "2222"), "raj"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  const view = async (cookie: string) => (await (await getParty(req("GET", "/x", { cookie }))).json()) as PartyView;
  const patch = (cookie: string, memberId: string, body: unknown) => patchMember(req("PATCH", "/x", { cookie, body }), ctx(memberId));

  it("GET: the guest first, then the party by name; who can log in, what's editable, each member's events", async () => {
    const v = await view(priya);
    expect(v.partyName).toBe("The Sharma family");
    expect(v.members.map((m) => m.firstName)).toEqual(["Priya", "Anu", "Raj"]);
    expect(v.members.map((m) => [m.you, m.canLogin, m.editable])).toEqual([
      [true, true, false],
      [false, false, true],
      [false, true, false],
    ]);
    expect(v.members[0].events.length).toBeGreaterThan(v.members[2].events.length);
    expect(v.members.every((m) => m.stay === null && m.attending === null && m.needsTransport === null)).toBe(true);
    expect(v.hotels).toEqual(["Seaside Inn"]);
    expect((await getParty(req("GET", "/x"))).status).toBe(401);
  });

  it("PATCH another member: answers saved through the upsert; they and the staff are told", async () => {
    const raj = (await view(priya)).members.find((m) => m.firstName === "Raj")!;
    const res = await patch(priya, id.Raj, { stay: "hotel", hotelName: "seaside inn", attending: [raj.events[0].id], needsTransport: true });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = ((await res.json()) as PartyView).members.find((m) => m.firstName === "Raj")!;
    expect(after).toMatchObject({ stay: "hotel", hotelName: "Seaside Inn", attending: [raj.events[0].id], needsTransport: true });
    const r = await row(id.Raj);
    expect(r).toMatchObject({ hotelName: "Seaside Inn", noHotel: false, needsTransport: true, attendingEventIds: [raj.events[0].id] });
    const party = (await kinds("party-update")).at(-1)!;
    expect(party.recipientGuestIds).toEqual([id.Raj]);
    expect(party.body).toMatch(/^Priya Sharma updated your details: /);
    expect(party.url).toBe("/party");
    const staff = (await kinds("guest-change")).at(-1)!;
    expect(staff.recipientGuestIds).toContain(id.Mani);
    expect(staff.recipientGuestIds).not.toContain(id.Priya);
    expect(pushedTo()).toEqual(["admin", "manager", "raj"]);
  });

  it("stay: resort, none and cleared map to the right columns; their own answers don't send party-update", async () => {
    const before = (await kinds("party-update")).length;
    expect((await patch(priya, id.Priya, { stay: "resort" })).status).toBe(200);
    expect(await row(id.Priya)).toMatchObject({ stayingOnProperty: true, noHotel: false });
    expect((await view(priya)).members[0].stay).toBe("resort");
    expect((await patch(priya, id.Priya, { stay: "none", needsTransport: false, attending: [] })).status).toBe(200);
    expect(await row(id.Priya)).toMatchObject({ stayingOnProperty: false, hotelName: null, noHotel: true, needsTransport: false, attendingEventIds: [] });
    expect((await view(priya)).members[0]).toMatchObject({ stay: "none", attending: [], needsTransport: false });
    expect((await patch(priya, id.Priya, { stay: null })).status).toBe(200);
    expect(await row(id.Priya)).toMatchObject({ stayingOnProperty: false, hotelName: null, noHotel: false });
    expect((await kinds("party-update")).length).toBe(before);
  });

  it("rejects hotels not on the list, events they're not invited to, and people outside the party", async () => {
    expect((await patch(priya, id.Raj, { stay: "hotel", hotelName: "Nowhere Hotel" })).status).toBe(400);
    const priyaOnly = (await view(priya)).members[0].events.map((e) => e.id);
    const rajEvents = (await view(priya)).members.find((m) => m.firstName === "Raj")!.events.map((e) => e.id);
    const notRaj = priyaOnly.find((e) => !rajEvents.includes(e))!;
    expect((await patch(priya, id.Raj, { attending: [notRaj] })).status).toBe(400);
    expect((await patch(priya, id.Sol, { needsTransport: true })).status).toBe(404);
    expect((await patch(solo, id.Priya, { needsTransport: true })).status).toBe(404);
  });

  it("names / kid only for members who can't log in", async () => {
    expect((await patch(priya, id.Raj, { firstName: "Rajesh" })).status).toBe(403);
    expect((await patch(priya, id.Priya, { kid: true })).status).toBe(403);
    const res = await patch(priya, id.Anu, { firstName: "Anushka", kid: false });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await row(id.Anu)).toMatchObject({ firstName: "Anushka", kid: false });
  });

  it("POST adds a no-login member to the party (staff told); a duplicate is 409", async () => {
    const res = await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "Baby", lastName: "Sharma", kid: true } }));
    expect(res.status, await res.clone().text()).toBe(201);
    const { party, addedId } = (await res.json()) as { party: PartyView; addedId: string };
    expect(party.members.find((m) => m.guestId === addedId)).toMatchObject({ firstName: "Baby", kid: true, canLogin: false, editable: true });
    expect(await row(addedId)).toMatchObject({ partyName: "The Sharma family", phone: null });
    expect((await kinds("guest-change")).at(-1)!.body).toMatch(/added Baby Sharma/);
    const dup = await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "Baby", lastName: "Sharma" } }));
    expect(dup.status).toBe(409);
    expect((await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "X", lastName: "Y", phone: "12" } }))).status).toBe(400);
  });

  it("POST with a phone adds a member who can log in; a guest without a party gets 'The {lastName} family'", async () => {
    const res = await addMember(req("POST", "/x", { cookie: solo, body: { firstName: "Sam", lastName: "Alone", phone: "+91 90000 44444" } }));
    expect(res.status, await res.clone().text()).toBe(201);
    const { party, addedId } = (await res.json()) as { party: PartyView; addedId: string };
    expect(party.partyName).toBe("The Alone family");
    expect(party.members.map((m) => m.firstName)).toEqual(["Sol", "Sam"]);
    expect(party.members[1]).toMatchObject({ canLogin: true, editable: false });
    expect((await row(id.Sol)).partyName).toBe("The Alone family");
    const added = (await kinds("party-update")).at(-1)!;
    expect(added.recipientGuestIds).toEqual([addedId]);
    expect(added.body).toBe("Sol Alone added you to The Alone family.");
    await loginAs("Alone", "4444");
  });

  it("DELETE removes a no-login member only; staff are told", async () => {
    expect((await removeMember(req("DELETE", "/x", { cookie: priya }), ctx(id.Raj))).status).toBe(403);
    expect((await removeMember(req("DELETE", "/x", { cookie: priya }), ctx(id.Priya))).status).toBe(403);
    expect((await removeMember(req("DELETE", "/x", { cookie: solo }), ctx(id.Anu))).status).toBe(404);
    const res = await removeMember(req("DELETE", "/x", { cookie: priya }), ctx(id.Anu));
    expect(res.status).toBe(200);
    expect(((await res.json()) as PartyView).members.map((m) => m.firstName)).not.toContain("Anushka");
    expect(await row(id.Anu)).toBeUndefined();
    expect((await kinds("guest-change")).at(-1)!.body).toMatch(/removed Anushka Sharma/);
  });

  it("view-as is read-only: an admin viewing as Priya can GET but not change anything", async () => {
    const as = `${admin}; ${VIEW_AS_COOKIE}=${id.Priya}`;
    expect((await view(as)).members[0].firstName).toBe("Priya");
    expect((await patch(as, id.Priya, { needsTransport: true })).status).toBe(403);
    expect((await addMember(req("POST", "/x", { cookie: as, body: { firstName: "Z", lastName: "Sharma" } }))).status).toBe(403);
  });

  it("POST: the new person gets the adder's invitations and exactly the answers the form sent (copied or set)", async () => {
    const me = (await view(priya)).members[0];
    const events = me.events.map((e) => e.id);
    expect(events.length).toBeGreaterThan(1);
    const res = await addMember(
      req("POST", "/x", { cookie: priya, body: { firstName: "Mira", lastName: "Sharma", kid: true, stay: "hotel", hotelName: "Seaside Inn", attending: events, needsTransport: false } }),
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const { party, addedId } = (await res.json()) as { party: PartyView; addedId: string };
    const r = await row(addedId);
    expect(r.invitations.sort()).toEqual((await row(id.Priya)).invitations.sort());
    expect(r).toMatchObject({ hotelName: "Seaside Inn", stayingOnProperty: false, noHotel: false, needsTransport: false });
    expect([...(r.attendingEventIds ?? [])].sort()).toEqual([...events].sort());
    expect(party.members.find((m) => m.guestId === addedId)).toMatchObject({ stay: "hotel", hotelName: "Seaside Inn", needsTransport: false });
    // No answers sent → nothing filled in behind the scenes.
    const plain = await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "Nila", lastName: "Sharma" } }));
    const n = await row(((await plain.json()) as { addedId: string }).addedId);
    expect(n).toMatchObject({ hotelName: null, stayingOnProperty: false, noHotel: false, needsTransport: null, attendingEventIds: null });
    // Answers are checked like on the cards.
    expect((await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "X", lastName: "Sharma", stay: "hotel", hotelName: "Nowhere" } }))).status).toBe(400);
    expect((await addMember(req("POST", "/x", { cookie: priya, body: { firstName: "Y", lastName: "Sharma", attending: ["00000000-0000-4000-8000-000000000000"] } }))).status).toBe(400);
  });

  it("every profile-answer column maps to an answer parameter (and so to a question on /party, /welcome and the add form)", async () => {
    const { ANSWER_PATCH_KEYS } = await import("@/server/party");
    const { PROFILE_ORDER } = await import("@/components/profile-questions");
    expect(Object.values(ANSWER_PATCH_KEYS).every((k) => (PROFILE_ORDER as string[]).includes(k))).toBe(true);
    expect([...new Set(Object.values(ANSWER_PATCH_KEYS))].sort()).toEqual([...PROFILE_ORDER].sort());
  });
});
