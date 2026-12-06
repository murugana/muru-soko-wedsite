/**
 * "guest-change": every saved guest add / change / removal tells the admins and managers (except who saved) — one
 * push + inbox entry per save, names and changed fields only. Dry runs and failed saves notify nobody. Guests' own
 * arrival saves ("arrival-update") now reach managers too.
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
import { POST as createGuest } from "@/app/api/admin/guests/route";
import { DELETE as deleteGuest, PATCH as patchGuest } from "@/app/api/admin/guests/[id]/route";
import type { BroadcastNotification } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });
const inboxOf = async (cookie: string) => (await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as BroadcastNotification[];
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function changes() {
  const db = await getDb();
  return (await db.select().from(notifications).where(eq(notifications.kind, "guest-change"))).sort((a, b) => +a.sentAt - +b.sentAt);
}
const latest = async () => (await changes()).at(-1)!;

describe("guest-change notifications to admins and managers", () => {
  let admin: string;
  let admin2: string;
  let manager: string;
  let guest: string;
  const id: Record<string, string> = {};
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Asha", lastName: "Boss", phone: "+91 90000 77777", role: "admin" },
            { firstName: "Mani", lastName: "Manager", phone: "+91 90000 88888", role: "manager" },
            { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    admin2 = await loginAs("Boss", "7777");
    manager = await loginAs("Manager", "8888");
    guest = await loginAs("Sharma", "1111");
    for (const [cookie, name] of [
      [admin, "admin"],
      [admin2, "admin2"],
      [manager, "manager"],
      [guest, "guest"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    const db = await getDb();
    for (const g of await db.select({ id: guests.id, firstName: guests.firstName, role: guests.role }).from(guests)) id[g.firstName] = g.id;
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("the setup upsert itself was announced to the others (not to the admin who saved)", async () => {
    const first = (await changes())[0];
    expect(first.body).toMatch(/added Asha Boss, Mani Manager and Priya Sharma\.$/);
    expect(first.recipientGuestIds).toContain(id.Asha);
    expect(first.recipientGuestIds).toContain(id.Mani);
    expect(first.recipientGuestIds).not.toContain(id.Priya);
  });

  it("a bulk upsert is ONE notification: added + updated with field names (no values), to admins + managers except the actor", async () => {
    const before = (await changes()).length;
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin2,
        body: {
          guests: [
            { firstName: "Ravi", lastName: "Sharmar", phone: "+91 90000 22222", partyName: "The Sharma family" },
            { firstName: "Kavi", lastName: "Sharma", phone: null, kid: true, partyName: "The Sharma family" },
            { lastName: "Sharma", phone: "1111", notes: "Vegetarian", arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await changes();
    expect(rows).toHaveLength(before + 1);
    const n = rows.at(-1)!;
    expect(n).toMatchObject({ title: "Guest list updated", url: "/admin#guests", audience: [] });
    expect(n.body).toContain("Asha Boss added Ravi Sharmar and Kavi Sharma.");
    expect(n.body).toContain("Asha Boss updated Priya Sharma (notes, arrival");
    expect(n.body).not.toContain("EK 544");
    expect(n.body).not.toContain("Vegetarian");
    expect(n.body).not.toContain("22222");
    expect(n.recipientGuestIds).toContain(id.Mani);
    expect(n.recipientGuestIds).not.toContain(id.Asha);
    expect(n.recipientGuestIds).not.toContain(id.Priya);
    expect(pushedTo()).toEqual(["admin", "manager"]);
    // In the manager's inbox, never in a guest's.
    expect((await inboxOf(manager)).some((x) => x.kind === "guest-change")).toBe(true);
    expect((await inboxOf(guest)).some((x) => x.kind === "guest-change")).toBe(false);
  });

  it("dry runs, failed saves and saves that change nothing notify nobody", async () => {
    const before = (await changes()).length;
    await upsert(req("POST", "/x", { cookie: admin, body: { dryRun: true, guests: [{ firstName: "Dry", lastName: "Run", phone: "+91 90000 33333" }] } }));
    await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ firstName: "Bad", lastName: "Row" }] } }));
    await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ lastName: "Sharma", phone: "1111", notes: "Vegetarian" }] } }));
    expect(await changes()).toHaveLength(before);
    expect(sender).not.toHaveBeenCalled();
  });

  it("single-guest add, edit and delete each notify", async () => {
    const created = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "Nila", lastName: "New", phone: "+91 90000 44444" } }));
    expect(created.status, await created.clone().text()).toBe(201);
    const nila = ((await created.json()) as { guest: { id: string } }).guest.id;
    expect((await latest()).body).toBe(`${await nameOfAdmin()} added Nila New.`);
    expect((await patchGuest(req("PATCH", "/x", { cookie: admin, body: { accommodation: { notes: "Late arrival" } } }), ctx(nila))).status).toBe(200);
    expect((await latest()).body).toBe(`${await nameOfAdmin()} updated Nila New (notes).`);
    expect((await deleteGuest(req("DELETE", "/x", { cookie: admin }), ctx(nila))).status).toBe(204);
    expect((await latest()).body).toBe(`${await nameOfAdmin()} removed Nila New.`);
    expect((await latest()).recipientGuestIds).toContain(id.Mani);
  });

  it("a guest's own arrival save reaches managers too (arrival-update)", async () => {
    expect((await putArrival(req("PUT", "/x", { cookie: guest, body: { selfArranged: true } }))).status).toBe(200);
    const db = await getDb();
    const rows = (await db.select().from(notifications).where(eq(notifications.kind, "arrival-update"))).sort((a, b) => +a.sentAt - +b.sentAt);
    expect(rows.at(-1)!.recipientGuestIds).toContain(id.Mani);
    expect(pushedTo()).toContain("manager");
  });
});

async function nameOfAdmin() {
  const db = await getDb();
  const [a] = await db.select({ firstName: guests.firstName, lastName: guests.lastName }).from(guests).where(eq(guests.lastName, "Admin")).limit(1);
  return a ? `${a.firstName} ${a.lastName}`.trim() : "An admin";
}
