/**
 * "arrival-member": when someone gives or changes the arrival answer of others in their party (PUT /api/me/arrival
 * with `applyTo`), each affected member — never the person who did it — gets a push and an inbox entry addressed
 * only to them. A member with no device yet gets it with their backlog when they turn notifications on.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { PUT as putArrival } from "@/app/api/me/arrival/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { BroadcastNotification } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });
const put = (cookie: string, body: unknown) => putArrival(req("PUT", "/x", { cookie, body }));
const inboxOf = async (cookie: string) => (await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as BroadcastNotification[];

async function memberNotices() {
  const db = await getDb();
  return (await db.select().from(notifications).where(eq(notifications.kind, "arrival-member"))).sort((a, b) => +a.sentAt - +b.sentAt);
}

describe("arrival-member notifications to the affected party members", () => {
  let priya: string;
  let ravi: string;
  let meena: string;
  let outsider: string;
  const id: Record<string, string> = {};
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    const admin = await loginAs("Admin");
    const party = "The Kumar family";
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Priya", lastName: "Kumar", phone: "+91 90000 21111", partyName: party, partyAdults: 3, partyKids: 1 },
            { firstName: "Ravi", lastName: "Kumarr", phone: "+91 90000 22222", partyName: party },
            // Has a phone (can log in) but no device yet.
            { firstName: "Meena", lastName: "Kumarm", phone: "+91 90000 23333", partyName: party },
            // A kid with no phone: no login at all.
            { firstName: "Kavi", lastName: "Kumar", phone: null, partyName: party, kid: true },
            { firstName: "Olga", lastName: "Outside", phone: "+91 90000 24444" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    priya = await loginAs("Kumar", "1111");
    ravi = await loginAs("Kumarr", "2222");
    meena = await loginAs("Kumarm", "3333");
    outsider = await loginAs("Outside", "4444");
    for (const [cookie, name] of [
      [priya, "priya"],
      [ravi, "ravi"],
      [outsider, "outsider"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    const db = await getDb();
    for (const g of await db.select({ id: guests.id, firstName: guests.firstName }).from(guests)) id[g.firstName] = g.id;
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("Priya adds a flight for the whole party: Ravi, Meena and Kavi are each told; Priya and outsiders are not", async () => {
    const res = await put(priya, { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z", applyTo: [id.Priya, id.Ravi, id.Meena, id.Kavi] });
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await memberNotices();
    expect(rows.map((r) => r.recipientGuestIds).sort()).toEqual([[id.Kavi], [id.Meena], [id.Ravi]].sort());
    for (const r of rows) {
      expect(r).toMatchObject({ title: "Your arrival details", url: "/travel#arrival", audience: [] });
      expect(r.body).toMatch(/^Priya Kumar added your arrival: EK 544 · /);
    }
    // Only Ravi has a device; the admin notice ("arrival-update") goes to admins (none subscribed here).
    expect(pushedTo()).toEqual(["ravi"]);
    expect(rows.find((r) => r.recipientGuestIds[0] === id.Ravi)?.recipients).toBe(1);
    expect(rows.find((r) => r.recipientGuestIds[0] === id.Meena)?.recipients).toBe(0);
    // Inboxes: Ravi and Meena see theirs; Priya (who did it) and an outsider see none.
    for (const cookie of [ravi, meena]) expect((await inboxOf(cookie)).filter((n) => n.kind === "arrival-member")).toHaveLength(1);
    for (const cookie of [priya, outsider]) expect((await inboxOf(cookie)).filter((n) => n.kind === "arrival-member")).toHaveLength(0);
  });

  it("a member with no device gets it when they turn notifications on for the first time", async () => {
    expect((await subscribe(req("POST", "/x", { cookie: meena, body: sub("meena") }))).status).toBe(201);
    await vi.waitFor(() => expect(pushedTo()).toContain("meena"));
    const bodies = sender.mock.calls.filter((c) => c[0].endpoint.endsWith("/meena")).map((c) => JSON.parse(c[1]).body as string);
    expect(bodies.some((b) => b.startsWith("Priya Kumar added your arrival: EK 544"))).toBe(true);
  });

  it("Ravi changes everyone's flight: Priya, Meena and Kavi are told what it changed to (not Ravi)", async () => {
    const before = (await memberNotices()).length;
    expect((await put(ravi, { flightNumber: "EK 546", arrivalAt: "2026-12-08T10:00:00.000Z", applyTo: [id.Priya, id.Ravi, id.Meena, id.Kavi] })).status).toBe(200);
    const rows = (await memberNotices()).slice(before);
    expect(rows.map((r) => r.recipientGuestIds[0]).sort()).toEqual([id.Priya, id.Meena, id.Kavi].sort());
    for (const r of rows) expect(r.body).toMatch(/^Ravi Kumarr changed your arrival to EK 546 · /);
    expect(pushedTo()).toEqual(["meena", "priya"]);
  });

  it("only changed answers notify; 'own way' and clearing have their own wording", async () => {
    let before = (await memberNotices()).length;
    // Same flight again: nobody is told.
    await put(ravi, { flightNumber: "EK 546", arrivalAt: "2026-12-08T10:00:00.000Z", applyTo: [id.Priya, id.Ravi] });
    expect(await memberNotices()).toHaveLength(before);
    await put(priya, { selfArranged: true, applyTo: [id.Priya, id.Kavi] });
    let rows = (await memberNotices()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recipientGuestIds: [id.Kavi], body: "Priya Kumar told us you'll make your own way to the venue." });
    before += 1;
    await put(priya, { flightNumber: null, arrivalAt: null, applyTo: [id.Priya, id.Kavi] });
    rows = (await memberNotices()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recipientGuestIds: [id.Kavi], body: "Priya Kumar removed your arrival details." });
  });

  it("changing only your own answer notifies no party member", async () => {
    const before = (await memberNotices()).length;
    expect((await put(meena, { selfArranged: true })).status).toBe(200);
    expect(await memberNotices()).toHaveLength(before);
  });
});
