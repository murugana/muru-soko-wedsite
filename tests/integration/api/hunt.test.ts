/**
 * Treasure hunt: admins make codes (in order) and write clues; players scan them. Only the next code in order moves a
 * player on; anything else changes nothing. Closed → guests see "starts soon", staff can still play. Finishing
 * notifies every admin + manager (not the player). Managers read, admins write; view-as can't scan.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { desc, eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { GET as myHunt } from "@/app/api/hunt/route";
import { POST as scan } from "@/app/api/hunt/scan/route";
import { GET as adminHunt, PATCH as patchHunt } from "@/app/api/admin/hunt/route";
import { POST as addSteps } from "@/app/api/admin/hunt/steps/route";
import { DELETE as deleteStep, PATCH as patchStep } from "@/app/api/admin/hunt/steps/[id]/route";
import { DELETE as resetPlayer } from "@/app/api/admin/hunt/players/[guestId]/route";
import { POST as createCode } from "@/app/api/admin/signup-codes/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { POST as startViewAs } from "@/app/api/admin/view-as/route";
import { VIEW_AS_COOKIE } from "@/server/auth";
import { getHuntSignupCode } from "@/server/hunt";
import type { HuntAdminView, HuntScanResult, HuntView } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const playerCtx = (guestId: string) => ({ params: Promise.resolve({ guestId }) });

describe("treasure hunt", () => {
  let admin: string;
  let manager: string;
  let priya: string;
  let olga: string;
  const ids: Record<string, string> = {};
  let steps: HuntAdminView["steps"] = [];
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));

  const view = async (cookie: string) => (await (await adminHunt(req("GET", "/x", { cookie }))).json()) as HuntAdminView;
  const play = async (cookie: string, position: number) => {
    const res = await scan(req("POST", "/x", { cookie, body: { token: steps[position - 1].token } }));
    expect(res.status, await res.clone().text()).toBe(200);
    return { ...((await res.json()) as HuntScanResult), res };
  };
  const mine = async (cookie: string) => (await (await myHunt(req("GET", "/x", { cookie }))).json()) as HuntView;

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    setPushSender(sender);
    admin = await loginAs("Admin");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Mani", lastName: "Kandan", phone: "+91 90000 88888", role: "manager" },
            { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family" },
            { firstName: "Olga", lastName: "Other", phone: "+91 90000 66666" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    manager = await loginAs("Kandan", "8888");
    priya = await loginAs("Sharma", "1111");
    olga = await loginAs("Other", "6666");
    const db = await getDb();
    for (const g of await db.select({ id: guests.id, lastName: guests.lastName }).from(guests)) ids[g.lastName] = g.id;
  });

  it("starts closed with no codes; only admins can make codes and change settings", async () => {
    const empty = await view(manager);
    expect(empty).toMatchObject({ open: false, signupCode: null, steps: [], players: [] });
    expect((await adminHunt(req("GET", "/x", { cookie: priya }))).status).toBe(403);
    expect((await addSteps(req("POST", "/x", { cookie: manager, body: { count: 3 } }))).status).toBe(403);
    expect((await patchHunt(req("PATCH", "/x", { cookie: manager, body: { open: true } }))).status).toBe(403);
    expect((await addSteps(req("POST", "/x", { cookie: admin, body: { count: 0 } }))).status).toBe(400);
    expect((await addSteps(req("POST", "/x", { cookie: admin, body: { count: 51 } }))).status).toBe(400);
  });

  it("makes codes in order with unguessable tokens; more are added at the end", async () => {
    const res = await addSteps(req("POST", "/x", { cookie: admin, body: { count: 3 } }));
    expect(res.status).toBe(201);
    const more = await addSteps(req("POST", "/x", { cookie: admin, body: { count: 1 } }));
    steps = ((await more.json()) as HuntAdminView).steps;
    expect(steps.map((s) => s.position)).toEqual([1, 2, 3, 4]);
    expect(new Set(steps.map((s) => s.token)).size).toBe(4);
    for (const s of steps) expect(s.token).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(steps.every((s) => s.question === null && s.foundBy === 0)).toBe(true);
  });

  it("clues can be written (and cleared) after the codes are printed", async () => {
    const res = await patchStep(req("PATCH", "/x", { cookie: admin, body: { question: "  Where the waves meet the sand  " } }), ctx(steps[0].id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as HuntAdminView).steps[0].question).toBe("Where the waves meet the sand");
    await patchStep(req("PATCH", "/x", { cookie: admin, body: { question: "Under the big banyan" } }), ctx(steps[1].id));
    const cleared = await patchStep(req("PATCH", "/x", { cookie: admin, body: { question: "   " } }), ctx(steps[2].id));
    expect(((await cleared.json()) as HuntAdminView).steps[2].question).toBeNull();
    expect((await patchStep(req("PATCH", "/x", { cookie: manager, body: { question: "x" } }), ctx(steps[0].id))).status).toBe(403);
    expect((await patchStep(req("PATCH", "/x", { cookie: admin, body: { question: "x" } }), ctx("00000000-0000-0000-0000-000000000000"))).status).toBe(404);
  });

  it("while closed, guests get 'closed' and nothing changes; staff can play to test", async () => {
    const closed = await play(priya, 1);
    expect(closed.outcome).toBe("closed");
    expect(closed.view).toMatchObject({ open: false, preview: false, found: 0, status: "not-started" });

    const test = await play(manager, 1);
    expect(test.outcome).toBe("started");
    expect(test.view).toMatchObject({ open: true, preview: true, found: 1, total: 4, status: "playing", clue: "Where the waves meet the sand" });
    // Reset the tester.
    expect((await resetPlayer(req("DELETE", "/x", { cookie: admin }), playerCtx(ids.Kandan))).status).toBe(200);
    expect((await mine(manager)).found).toBe(0);
  });

  it("opens; a code scanned out of order says keep looking and changes nothing", async () => {
    const res = await patchHunt(req("PATCH", "/x", { cookie: admin, body: { open: true } }));
    expect(((await res.json()) as HuntAdminView).open).toBe(true);

    const early = await play(priya, 2);
    expect(early.outcome).toBe("out-of-order");
    expect(early.view).toMatchObject({ found: 0, status: "not-started" });
  });

  it("only the next code moves a player on; rescans are 'already found'", async () => {
    const start = await play(priya, 1);
    expect(start.outcome).toBe("started");
    expect(start.view).toMatchObject({ open: true, preview: false, found: 1, total: 4, clue: "Where the waves meet the sand" });

    expect((await play(priya, 3)).outcome).toBe("out-of-order");
    expect((await play(priya, 1)).outcome).toBe("already-found");
    const two = await play(priya, 2);
    expect(two.outcome).toBe("advanced");
    expect(two.view).toMatchObject({ found: 2, clue: "Under the big banyan" });
    // Code 2's clue not written yet → null (the page says it's on its way).
    const three = await play(priya, 3);
    expect(three.view).toMatchObject({ found: 3, clue: null });
    expect((await play(priya, 2)).outcome).toBe("already-found");
    expect((await mine(priya)).found).toBe(3);
  });

  it("unknown codes and bad tokens", async () => {
    const res = await scan(req("POST", "/x", { cookie: priya, body: { token: "nottherealtoken0" } }));
    expect(((await res.json()) as HuntScanResult).outcome).toBe("unknown");
    expect((await scan(req("POST", "/x", { cookie: priya, body: { token: "../admin" } }))).status).toBe(400);
    expect((await scan(req("POST", "/x", { body: { token: steps[0].token } }))).status).toBe(401);
  });

  it("two scans of the same next code at once move the player on only once", async () => {
    const results = await Promise.all([play(olga, 1), play(olga, 1)]);
    expect(results.map((r) => r.outcome).sort()).toEqual(["already-found", "started"]);
    expect((await mine(olga)).found).toBe(1);
  });

  it("only the last code can be deleted, and only while nobody has found it", async () => {
    expect((await deleteStep(req("DELETE", "/x", { cookie: admin }), ctx(steps[2].id))).status).toBe(409);
    expect((await deleteStep(req("DELETE", "/x", { cookie: manager }), ctx(steps[3].id))).status).toBe(403);
    // Add a fifth and delete it again.
    const added = ((await (await addSteps(req("POST", "/x", { cookie: admin, body: { count: 1 } }))).json()) as HuntAdminView).steps;
    const del = await deleteStep(req("DELETE", "/x", { cookie: admin }), ctx(added[4].id));
    expect(del.status).toBe(200);
    expect(((await del.json()) as HuntAdminView).steps).toHaveLength(4);
  });

  it("finishing shows the finish screen and notifies every admin and manager, not the player", async () => {
    sender.mockClear();
    const done = await play(priya, 4);
    expect(done.outcome).toBe("finished");
    expect(done.view.status).toBe("finished");
    expect(done.view.finishedAt).not.toBeNull();
    const db = await getDb();
    const [n] = await db.select().from(notifications).where(eq(notifications.kind, "hunt-finished")).orderBy(desc(notifications.sentAt)).limit(1);
    expect(n.title).toBe("Priya Sharma finished the treasure hunt");
    expect(n.body).toMatch(/^Priya Sharma found all 4 codes in /);
    expect(n.url).toBe("/admin#hunt");
    expect([...(n.recipientGuestIds ?? [])].sort()).toEqual([ids.Admin, ids.Kandan].sort());
    // Already finished: rescanning anything changes nothing and sends nothing more.
    expect((await play(priya, 4)).outcome).toBe("already-found");
    expect(await db.select().from(notifications).where(eq(notifications.kind, "hunt-finished"))).toHaveLength(1);
  });

  it("leaderboard: finished first, then by codes found; codes show who found them", async () => {
    const v = await view(manager);
    expect(v.players.map((p) => [p.name, p.status, p.found])).toEqual([
      ["Priya Sharma", "finished", 4],
      ["Olga Other", "playing", 1],
    ]);
    expect(v.players[0].partyName).toBe("The Sharma family");
    expect(v.steps.map((s) => s.foundBy)).toEqual([2, 1, 1, 1]);
  });

  it("every guest sees the leaderboard on /hunt: same order, short names only, their own row marked", async () => {
    const forOlga = (await mine(olga)).leaderboard;
    expect(forOlga.map((p) => [p.name, p.status, p.found, p.you])).toEqual([
      ["Priya S", "finished", 4, false],
      ["Olga O", "playing", 1, true],
    ]);
    expect(forOlga[0].durationMs).toBeGreaterThanOrEqual(0);
    expect(forOlga[1].durationMs).toBeNull();
    // Nothing else about the players (no ids, full names or parties).
    expect(Object.keys(forOlga[0]).sort()).toEqual(["durationMs", "found", "name", "status", "you"]);
    // Someone who hasn't played sees it too, with no row of their own.
    expect((await mine(manager)).leaderboard.map((p) => [p.name, p.you])).toEqual([
      ["Priya S", false],
      ["Olga O", false],
    ]);
  });

  it("an admin viewing the site as a guest sees their hunt but can't scan for them", async () => {
    expect((await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId: ids.Other } }))).status).toBe(200);
    const cookie = `${admin}; ${VIEW_AS_COOKIE}=${ids.Other}`;
    expect((await mine(cookie)).found).toBe(1);
    expect((await scan(req("POST", "/x", { cookie, body: { token: steps[1].token } }))).status).toBe(403);
  });

  it("the sign-up code offered to scanners who aren't on the list (only while active)", async () => {
    expect(await getHuntSignupCode()).toBeNull();
    const made = await createCode(req("POST", "/x", { cookie: admin, body: { label: "Treasure hunt", invitations: ["reception"], code: "HUNT26" } }));
    expect(made.status, await made.clone().text()).toBe(201);
    const { code } = (await made.json()) as { code: { id: string } };
    expect((await patchHunt(req("PATCH", "/x", { cookie: admin, body: { signupCodeId: "00000000-0000-0000-0000-000000000000" } }))).status).toBe(400);
    const res = await patchHunt(req("PATCH", "/x", { cookie: admin, body: { signupCodeId: code.id } }));
    expect(((await res.json()) as HuntAdminView).signupCode).toMatchObject({ code: "HUNT26", active: true });
    expect(await getHuntSignupCode()).toBe("HUNT26");
    await patchHunt(req("PATCH", "/x", { cookie: admin, body: { signupCodeId: null } }));
    expect(await getHuntSignupCode()).toBeNull();
  });

  it("resetting a player starts them over", async () => {
    expect((await resetPlayer(req("DELETE", "/x", { cookie: manager }), playerCtx(ids.Sharma))).status).toBe(403);
    expect((await resetPlayer(req("DELETE", "/x", { cookie: admin }), playerCtx(ids.Sharma))).status).toBe(200);
    expect(await mine(priya)).toMatchObject({ found: 0, status: "not-started" });
  });
});
