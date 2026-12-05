/**
 * "We'll get there ourselves" (PUT /api/me/arrival { selfArranged }) and the admin's "Remind missing guests"
 * (POST /api/admin/notify/arrival-reminder): per-person answers incl. self-arranged, recipients, push + per-guest inbox.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { createApiToken } from "@/server/api-tokens";
import { getPartyArrival } from "@/server/arrival";
import { getGuestFromCookieValue } from "@/server/auth";
import { listNotifications } from "@/server/services";
import { GET as getArrival, PUT as putArrival } from "@/app/api/me/arrival/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { POST as remind } from "@/app/api/admin/notify/arrival-reminder/route";
import { GET as listGuests } from "@/app/api/admin/guests/route";
import type { ArrivalReminderResponse, ArrivalResponse, GuestRecord } from "@/lib/types";
import ui from "../../../content/ui.json";
import { loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });
const put = (cookie: string, body: unknown) => putArrival(req("PUT", "/x", { cookie, body }));
const arrivalOf = async (cookie: string): Promise<ArrivalResponse> => (await getArrival(req("GET", "/x", { cookie }))).json();
const titles = async (cookie: string) =>
  ((await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as { title: string }[]).map((n) => n.title);
const sessionOf = (cookie: string) => getGuestFromCookieValue(cookie.split("=")[1]);

describe("arrival: making our own way + reminders", () => {
  let admin: string;
  let seeded: string; // Guest/0000, party "Guest"
  let ravi: string; // The Rao family (with Sita)
  let sita: string;
  let lata: string; // The Iyer family (with Mani)
  let mani: string;
  let solo: string; // no party
  let flyer: string; // has a flight, no party
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    seeded = await loginAs("Guest");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Ravi", lastName: "Rao", phone: "+91 90000 11111", partyName: "The Rao family" },
            { firstName: "Sita", lastName: "Rao", phone: "+91 90000 22222", partyName: "the rao FAMILY" },
            { firstName: "Lata", lastName: "Iyer", phone: "+91 90000 33333", partyName: "The Iyer family" },
            { firstName: "Mani", lastName: "Iyer", phone: "+91 90000 44444", partyName: "The Iyer family" },
            { firstName: "Solo", lastName: "Traveller", phone: "+91 90000 55555" },
            { firstName: "Fay", lastName: "Flyer", phone: "+91 90000 66666", arrivalFlight: "ek 544", arrivalAt: "2026-12-08 03:35" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    ravi = await loginAs("Rao", "1111");
    sita = await loginAs("Rao", "2222");
    lata = await loginAs("Iyer", "3333");
    mani = await loginAs("Iyer", "4444");
    solo = await loginAs("Traveller", "5555");
    flyer = await loginAs("Flyer", "6666");
    for (const [cookie, name] of [
      [admin, "admin"],
      [seeded, "guest"],
      [ravi, "ravi"],
      [sita, "sita"],
      [lata, "lata"],
      [mani, "mani"],
      [solo, "solo"],
      [flyer, "flyer"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  describe("PUT /api/me/arrival { selfArranged }", () => {
    it("requires a login and validates", async () => {
      expect((await putArrival(req("PUT", "/x", { body: { selfArranged: true } }))).status).toBe(401);
      const both = await put(lata, { selfArranged: true, flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00Z" });
      expect(both.status).toBe(400);
      expect((await both.json()).issues).toHaveProperty("selfArranged");
      expect((await put(lata, { selfArranged: "yes" })).status).toBe(400);
    });

    it("saves it for the people picked (here: everyone without an answer; cached status refreshes), and shows who set it", async () => {
      const mani0 = (await sessionOf(mani))!;
      expect((await getPartyArrival(mani0)).filled).toBe(false); // cached now
      const res = await put(lata, { selfArranged: true, applyTo: "unanswered" });
      expect(res.status).toBe(200);
      const data: ArrivalResponse = await res.json();
      expect(data).toMatchObject({ arrival: null, selfArranged: true, party: { filled: true, filledBy: { firstName: "Lata", selfArranged: true, arrival: null } } });
      expect(await arrivalOf(lata)).toEqual(data);
      expect((await getPartyArrival((await sessionOf(mani))!))).toMatchObject({ filled: true, filledBy: { firstName: "Lata", selfArranged: true } });
      expect(await arrivalOf(mani)).toMatchObject({ arrival: null, selfArranged: true, party: { filled: true, filledBy: { firstName: "Lata" } } });
      expect((await sessionOf(lata))!.arrivalSelfArranged).toBe(true);
    });

    it("entering a flight clears it; selfArranged clears a flight; false undoes it", async () => {
      const withFlight: ArrivalResponse = await (await put(lata, { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00Z" })).json();
      expect(withFlight).toMatchObject({ arrival: { flightNumber: "QR 528" }, selfArranged: false });
      const own: ArrivalResponse = await (await put(lata, { selfArranged: true })).json();
      expect(own).toMatchObject({ arrival: null, selfArranged: true });
      const undone: ArrivalResponse = await (await put(lata, { selfArranged: false })).json();
      expect(undone).toMatchObject({ arrival: null, selfArranged: false, party: { filled: false } });
      expect((await put(lata, { selfArranged: true })).status).toBe(200); // back for the reminder tests
    });

    it("the admin guest list carries it", async () => {
      const all: GuestRecord[] = (await (await listGuests(req("GET", "/x", { cookie: admin }))).json()).guests;
      expect(all.find((g) => g.firstName === "Lata")).toMatchObject({ arrival: null, arrivalSelfArranged: true });
      expect(all.find((g) => g.firstName === "Fay")).toMatchObject({ arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" }, arrivalSelfArranged: false });
    });
  });

  describe("POST /api/admin/notify/arrival-reminder", () => {
    const call = async (cookieOrAuth: { cookie?: string; headers?: Record<string, string> }, body: unknown) => {
      const res = await remind(req("POST", "/x", { ...cookieOrAuth, body }));
      return { status: res.status, body: (await res.json()) as ArrivalReminderResponse & { error?: string } };
    };

    it("is admin-only", async () => {
      expect((await remind(req("POST", "/x", { body: { dryRun: true } }))).status).toBe(401);
      expect((await remind(req("POST", "/x", { cookie: seeded, body: { dryRun: true } }))).status).toBe(403);
      expect((await call({ cookie: admin }, { dryRun: true, extra: 1 })).status).toBe(400);
    });

    it("dry run lists exactly the parties still missing (not self-arranged, no flight) and sends nothing", async () => {
      const { status, body } = await call({ cookie: admin }, { dryRun: true });
      expect(status).toBe(200);
      expect(body).toMatchObject({ dryRun: true, title: ui.arrival.reminderTitle, body: ui.arrival.reminderBody, url: "/travel#arrival" });
      expect(body.parties.map((p) => [p.partyName, p.guests.map((g) => g.firstName)])).toEqual([
        ["Admin", ["Admin"]],
        ["Guest", ["Test"]],
        [null, ["Solo"]], // party of one, sorted by the guest's name ("Solo Traveller")
        ["The Rao family", ["Ravi", "Sita"]],
      ]);
      expect(body.counts).toEqual({ guests: 5, parties: 4 });
      expect(body.notification).toBeUndefined();
      expect(sender).not.toHaveBeenCalled();
      expect((await listNotifications(50)).filter((n) => n.kind === "arrival-reminder")).toHaveLength(0);
    });

    it("sends a push + inbox entry only to those guests (admins only when their own party is missing)", async () => {
      const { status, body } = await call({ cookie: admin }, { title: "Flights please", body: "Add yours on the Travel page." });
      expect(status).toBe(200);
      expect(body.dryRun).toBe(false);
      expect(body.notification).toMatchObject({ title: "Flights please", kind: "arrival-reminder", url: "/travel#arrival", recipients: 5 });
      expect(pushedTo()).toEqual(["admin", "guest", "ravi", "sita", "solo"]);
      expect(JSON.parse(sender.mock.calls[0][1])).toMatchObject({ title: "Flights please", body: "Add yours on the Travel page.", url: "/travel#arrival" });

      for (const c of [ravi, sita, solo, seeded, admin]) expect(await titles(c)).toContain("Flights please");
      for (const c of [lata, mani, flyer]) expect(await titles(c)).not.toContain("Flights please");
    });

    it("an admin whose party is done doesn't get it (push or inbox), but still sees it in the Notify history", async () => {
      const ad = (await sessionOf(admin))!;
      await (await getDb()).update(guests).set({ arrivalSelfArranged: true }).where((await import("drizzle-orm")).eq(guests.id, ad.id));
      const { body } = await call({ cookie: admin }, { title: "Second nudge" });
      expect(body.parties.map((p) => p.partyName)).not.toContain("Admin");
      expect(pushedTo()).toEqual(["guest", "ravi", "sita", "solo"]);
      expect(body.body).toBe(ui.arrival.reminderBody);
      expect(await titles(admin)).not.toContain("Second nudge");
      expect(await titles(ravi)).toContain("Second nudge");
      expect((await listNotifications(50)).map((n) => n.title)).toContain("Second nudge");
    });

    it("works with an admin API token; 409 and nothing sent when nobody is missing", async () => {
      const ad = (await sessionOf(admin))!;
      const { secret } = await createApiToken(ad.id, "Claude");
      const auth = { headers: { authorization: `Bearer ${secret}` } };
      const dry = await call(auth, { dryRun: true });
      expect(dry.status).toBe(200);
      expect(dry.body.counts.parties).toBe(3);

      for (const c of [ravi, solo, seeded]) expect((await put(c, { selfArranged: true, applyTo: "unanswered" })).status).toBe(200);
      const none = await call(auth, { dryRun: true });
      expect(none.body.counts).toEqual({ guests: 0, parties: 0 });
      sender.mockClear();
      const send = await call(auth, {});
      expect(send.status).toBe(409);
      expect(sender).not.toHaveBeenCalled();
    });
  });
});
