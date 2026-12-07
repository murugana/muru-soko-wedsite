/**
 * Support requests: a guest asks (/api/support), admins and managers reply and resolve (/api/admin/support/…), the
 * creator writes again (reopens). Notifications: a new request → every admin + manager; activity → the creator and
 * everyone who acted on it, except whoever just acted. Push + inbox entries addressed to exactly those people.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { GET as myRequests, POST as createRequest } from "@/app/api/support/route";
import { POST as guestMessage } from "@/app/api/support/[id]/messages/route";
import { GET as queue } from "@/app/api/admin/support/route";
import { POST as staffMessage } from "@/app/api/admin/support/[id]/messages/route";
import { POST as resolve } from "@/app/api/admin/support/[id]/resolve/route";
import { PATCH as editMessage } from "@/app/api/support/[id]/messages/[messageId]/route";
import { POST as assign } from "@/app/api/admin/support/[id]/assign/route";
import { GET as inbox } from "@/app/api/notifications/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { POST as startViewAs } from "@/app/api/admin/view-as/route";
import { VIEW_AS_COOKIE } from "@/server/auth";
import type { BroadcastNotification, SupportRequest } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });
const msgCtx = (id: string, messageId: string) => ({ params: Promise.resolve({ id, messageId }) });
const inboxOf = async (cookie: string) => (await (await inbox(req("GET", "/x", { cookie }))).json()).notifications as BroadcastNotification[];

describe("support requests", () => {
  let admin: string;
  let boss: string; // a second admin
  let manager: string;
  let priya: string; // asks for help
  let olga: string; // another guest
  const ids: Record<string, string> = {};
  let requestId: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = () => sender.mock.calls.map((c) => c[0].endpoint.replace("https://push.example/", "")).sort();
  const payloads = () => sender.mock.calls.map((c) => JSON.parse(c[1]) as Record<string, string>);

  async function latest(kind: BroadcastNotification["kind"], n = 5) {
    const db = await getDb();
    return db.select().from(notifications).where(eq(notifications.kind, kind)).orderBy(desc(notifications.sentAt)).limit(n);
  }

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
            // The old role name is still accepted and saved as "manager".
            { firstName: "Mani", lastName: "Kandan", phone: "+91 90000 88888", role: "viewer" },
            { firstName: "Priya", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family" },
            { firstName: "Olga", lastName: "Other", phone: "+91 90000 66666" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    boss = await loginAs("Boss", "7777");
    manager = await loginAs("Kandan", "8888");
    priya = await loginAs("Sharma", "1111");
    olga = await loginAs("Other", "6666");
    const db = await getDb();
    for (const g of await db.select({ id: guests.id, lastName: guests.lastName, role: guests.role }).from(guests)) ids[g.lastName] = g.id;
    const [mani] = await db.select({ role: guests.role }).from(guests).where(eq(guests.lastName, "Kandan"));
    expect(mani.role).toBe("manager");
    for (const [cookie, name] of [
      [admin, "admin"],
      [boss, "boss"],
      [manager, "manager"],
      [priya, "priya"],
      [olga, "olga"],
    ] as const) {
      expect((await subscribe(req("POST", "/x", { cookie, body: sub(name) }))).status).toBe(201);
    }
    setPushSender(sender);
  });
  beforeEach(() => sender.mockClear());
  afterAll(() => setPushSender(null));

  it("a guest opens a request: every admin and manager is notified (push + inbox), nobody else", async () => {
    const res = await createRequest(req("POST", "/api/support", { cookie: priya, body: { subject: "  Airport pickup ", message: "We land at 3 AM — is there a car?" } }));
    expect(res.status, await res.clone().text()).toBe(201);
    const { request } = (await res.json()) as { request: SupportRequest };
    requestId = request.id;
    expect(request).toMatchObject({ subject: "Airport pickup", status: "open", resolution: null, guest: { firstName: "Priya", lastName: "Sharma", partyName: "The Sharma family" } });
    expect(request.messages).toEqual([expect.objectContaining({ kind: "message", body: "We land at 3 AM — is there a car?", authorName: "Priya Sharma", authorStaff: false, mine: true })]);
    // The guest never gets the assignee or History.
    expect(request.staff).toBeUndefined();
    // Assigned on opening: everyone has 0 open requests → admins first, then by name → Admin Admin.
    const [queued] = (await (await queue(req("GET", "/x", { cookie: manager }))).json()).requests as SupportRequest[];
    expect(queued.staff!.assignee).toEqual({ id: ids.Admin, name: "Admin Admin" });
    expect(queued.staff!.history).toEqual([expect.objectContaining({ kind: "created", actorName: "Priya Sharma", toText: "Admin Admin", fromText: null })]);

    expect(pushedTo()).toEqual(["admin", "boss", "manager"]);
    expect(payloads()[0]).toMatchObject({ title: "Help request from Priya Sharma", url: `/admin?request=${requestId}#support`, tag: `support-${requestId}` });
    const [row] = await latest("support-request", 1);
    expect([...row.recipientGuestIds].sort()).toEqual([ids.Admin, ids.Boss, ids.Kandan].sort());
    expect(row.body).toBe("Airport pickup — We land at 3 AM — is there a car?");
    expect((await inboxOf(manager)).some((n) => n.kind === "support-request")).toBe(true);
    expect((await inboxOf(olga)).some((n) => n.kind.startsWith("support"))).toBe(false);
    expect((await inboxOf(priya)).some((n) => n.kind.startsWith("support"))).toBe(false);
  });

  it("only the creator sees and writes in their request; bad input, other guests and anonymous are refused", async () => {
    const mine = (await (await myRequests(req("GET", "/x", { cookie: priya }))).json()).requests as SupportRequest[];
    expect(mine.map((r) => r.id)).toEqual([requestId]);
    expect((await (await myRequests(req("GET", "/x", { cookie: olga }))).json()).requests).toEqual([]);
    expect((await guestMessage(req("POST", "/x", { cookie: olga, body: { body: "hi" } }), ctx(requestId))).status).toBe(404);
    expect((await guestMessage(req("POST", "/x", { cookie: priya, body: { body: "hi" } }), ctx("not-a-uuid"))).status).toBe(404);
    const empty = await createRequest(req("POST", "/x", { cookie: priya, body: { subject: " ", message: "x" } }));
    expect(empty.status).toBe(400);
    expect((await empty.json()).issues).toMatchObject({ subject: "Subject is required" });
    expect((await createRequest(req("POST", "/x", { body: { subject: "a", message: "b" } }))).status).toBe(401);
    // Guests can't use the helpers' routes.
    expect((await queue(req("GET", "/x", { cookie: olga }))).status).toBe(403);
    expect((await staffMessage(req("POST", "/x", { cookie: olga, body: { body: "x" } }), ctx(requestId))).status).toBe(403);
    expect((await resolve(req("POST", "/x", { cookie: priya, body: { resolution: "x" } }), ctx(requestId))).status).toBe(403);
    expect(sender).not.toHaveBeenCalled();
  });

  it("a manager replies: the creator is notified with a link to the Help page", async () => {
    const res = await staffMessage(req("POST", "/x", { cookie: manager, body: { body: "Yes — a driver will meet you." } }), ctx(requestId));
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request.status).toBe("open");
    expect(request.messages.at(-1)).toMatchObject({ authorName: "Mani Kandan", authorStaff: true, mine: true, kind: "message" });
    // The creator and the assignee (Admin Admin) are told.
    expect(pushedTo()).toEqual(["admin", "priya"]);
    expect(payloads().find((p) => p.url === `/support#request-${requestId}`)).toMatchObject({ title: "Mani Kandan replied: Airport pickup", body: "Yes — a driver will meet you." });
    expect(request.staff!.history.map((h) => h.kind)).toEqual(["created", "replied"]);
    const priyaInbox = await inboxOf(priya);
    expect(priyaInbox.find((n) => n.kind === "support-update")?.title).toBe("Mani Kandan replied: Airport pickup");
    // The guest sees the helper's message, not as their own.
    const mine = (await (await myRequests(req("GET", "/x", { cookie: priya }))).json()).requests as SupportRequest[];
    expect(mine[0].messages.at(-1)).toMatchObject({ authorStaff: true, mine: false });
  });

  it("another admin resolves it with a message: the creator and everyone who acted are notified, not the resolver or bystanders", async () => {
    expect((await resolve(req("POST", "/x", { cookie: boss, body: { resolution: " " } }), ctx(requestId))).status).toBe(400);
    const res = await resolve(req("POST", "/x", { cookie: boss, body: { resolution: "Driver booked: Ravi, +91 98400 00000." } }), ctx(requestId));
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request).toMatchObject({ status: "resolved", resolution: "Driver booked: Ravi, +91 98400 00000.", resolvedByName: "Asha Boss" });
    expect(request.messages.at(-1)).toMatchObject({ kind: "resolution", authorName: "Asha Boss" });
    expect(pushedTo()).toEqual(["admin", "manager", "priya"]);
    expect(request.staff!.history.at(-1)).toMatchObject({ kind: "resolved", actorName: "Asha Boss" });
    // Resolving doesn't change the assignee (anyone can resolve).
    expect(request.staff!.assignee!.name).toBe("Admin Admin");
    const byUrl = Object.fromEntries(payloads().map((p) => [p.url, p.title]));
    expect(byUrl[`/support#request-${requestId}`]).toBe("Resolved: Airport pickup");
    expect(byUrl[`/admin?request=${requestId}#support`]).toBe("Resolved: Airport pickup");
    // Already resolved → 409, nothing sent.
    sender.mockClear();
    expect((await resolve(req("POST", "/x", { cookie: admin, body: { resolution: "again" } }), ctx(requestId))).status).toBe(409);
    expect(sender).not.toHaveBeenCalled();
  });

  it("the creator writes again: the request reopens and everyone who acted is notified (helpers link to Admin → Support)", async () => {
    const res = await guestMessage(req("POST", "/x", { cookie: priya, body: { body: "Our flight moved to 5 AM." } }), ctx(requestId));
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request).toMatchObject({ status: "open", resolution: null, resolvedByName: null });
    expect(request.messages.at(-1)).toMatchObject({ kind: "reopened", body: "Our flight moved to 5 AM.", mine: true });
    expect(pushedTo()).toEqual(["admin", "boss", "manager"]);
    expect(payloads()[0]).toMatchObject({ title: "Priya Sharma reopened: Airport pickup", url: `/admin?request=${requestId}#support` });
    const [row] = await latest("support-update", 1);
    expect([...row.recipientGuestIds].sort()).toEqual([ids.Admin, ids.Boss, ids.Kandan].sort());
    // A bystander guest gets nothing.
    expect((await inboxOf(olga)).some((n) => n.kind === "support-update")).toBe(false);
  });

  it("authors edit their own messages and replies (marked edited, nobody notified); never a resolution, never someone else's", async () => {
    const before = (await (await myRequests(req("GET", "/x", { cookie: priya }))).json()).requests as SupportRequest[];
    const thread = before[0].messages;
    const first = thread[0]; // Priya's opening message
    const reply = thread.find((m) => m.authorStaff && m.kind === "message")!; // the manager's reply
    const resolution = thread.find((m) => m.kind === "resolution")!;
    const reopened = thread.find((m) => m.kind === "reopened")!;
    expect(first.editedAt).toBeNull();

    // The guest edits her opening message: saved, marked edited, nobody notified, queue order unchanged.
    const res = await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: "We land at 4:30 AM — can someone meet us?" } }), msgCtx(requestId, first.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request.messages[0]).toMatchObject({ id: first.id, body: "We land at 4:30 AM — can someone meet us?", mine: true });
    expect(request.messages[0].editedAt).not.toBeNull();
    expect(request.updatedAt).toBe(before[0].updatedAt);
    expect(request.messages.map((m) => m.id)).toEqual(thread.map((m) => m.id));
    // Her "reopened" message is hers too.
    expect((await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: "Our flight moved to 5:15 AM." } }), msgCtx(requestId, reopened.id))).status).toBe(200);

    // The manager edits their reply.
    const mres = await editMessage(req("PATCH", "/x", { cookie: manager, body: { body: "Yes — Ravi will meet you at arrivals." } }), msgCtx(requestId, reply.id));
    expect(mres.status).toBe(200);
    expect(((await mres.json()) as { request: SupportRequest }).request.messages.find((m) => m.id === reply.id)).toMatchObject({ body: "Yes — Ravi will meet you at arrivals.", authorStaff: true });

    // A resolution message can't be edited, not even by whoever wrote it.
    const r409 = await editMessage(req("PATCH", "/x", { cookie: boss, body: { body: "changed" } }), msgCtx(requestId, resolution.id));
    expect(r409.status).toBe(409);
    expect((await r409.json()).error).toBe("A resolution message can't be edited");
    // Someone else's message: 404 (the guest can't edit the helper's reply; an admin can't edit the guest's).
    expect((await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: "x" } }), msgCtx(requestId, reply.id))).status).toBe(404);
    expect((await editMessage(req("PATCH", "/x", { cookie: admin, body: { body: "x" } }), msgCtx(requestId, first.id))).status).toBe(404);
    expect((await editMessage(req("PATCH", "/x", { cookie: olga, body: { body: "x" } }), msgCtx(requestId, first.id))).status).toBe(404);
    // Wrong request id, bad ids, empty text, anonymous.
    expect((await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: "x" } }), msgCtx("00000000-0000-4000-8000-000000000000", first.id))).status).toBe(404);
    expect((await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: "x" } }), msgCtx(requestId, "nope"))).status).toBe(404);
    expect((await editMessage(req("PATCH", "/x", { cookie: priya, body: { body: " " } }), msgCtx(requestId, first.id))).status).toBe(400);
    expect((await editMessage(req("PATCH", "/x", { body: { body: "x" } }), msgCtx(requestId, first.id))).status).toBe(401);

    // History has the edits with the old and new text (helpers only).
    const hist = ((await (await queue(req("GET", "/x", { cookie: admin }))).json()).requests as SupportRequest[]).find((r) => r.id === requestId)!.staff!.history;
    expect(hist.filter((h) => h.kind === "edited").map((h) => [h.actorName, h.fromText, h.toText])).toEqual([
      ["Priya Sharma", "We land at 3 AM — is there a car?", "We land at 4:30 AM — can someone meet us?"],
      ["Priya Sharma", "Our flight moved to 5 AM.", "Our flight moved to 5:15 AM."],
      ["Mani Kandan", "Yes — a driver will meet you.", "Yes — Ravi will meet you at arrivals."],
    ]);
    // Nothing was pushed or recorded for any of it; the resolution text is unchanged.
    expect(sender).not.toHaveBeenCalled();
    const after = (await (await queue(req("GET", "/x", { cookie: admin }))).json()).requests as SupportRequest[];
    expect(after.find((r) => r.id === requestId)!.messages.find((m) => m.id === resolution.id)!.body).toBe("Driver booked: Ravi, +91 98400 00000.");
  });

  it("any admin or manager reassigns a request: the new assignee is notified, History records it; only admins / managers can be assignees", async () => {
    // The manager gives it to the other admin.
    const res = await assign(req("POST", "/x", { cookie: manager, body: { assigneeId: ids.Boss } }), ctx(requestId));
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request.staff!.assignee).toEqual({ id: ids.Boss, name: "Asha Boss" });
    expect(request.staff!.history.at(-1)).toMatchObject({ kind: "assigned", actorName: "Mani Kandan", fromText: "Admin Admin", toText: "Asha Boss" });
    expect(pushedTo()).toEqual(["boss"]);
    expect(payloads()[0]).toMatchObject({ title: "Mani Kandan assigned you: Airport pickup", url: `/admin?request=${requestId}#support` });
    // Same assignee again: nothing changes, nobody notified.
    sender.mockClear();
    const again = await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: ids.Boss } }), ctx(requestId));
    expect(((await again.json()) as { request: SupportRequest }).request.staff!.history.filter((h) => h.kind === "assigned")).toHaveLength(1);
    // Taking it yourself: recorded, no notification to yourself.
    const self = await assign(req("POST", "/x", { cookie: manager, body: { assigneeId: ids.Kandan } }), ctx(requestId));
    expect(((await self.json()) as { request: SupportRequest }).request.staff!.assignee!.name).toBe("Mani Kandan");
    expect(sender).not.toHaveBeenCalled();
    // A guest can't be the assignee; bad ids; guests can't assign.
    const bad = await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: ids.Sharma } }), ctx(requestId));
    expect(bad.status).toBe(400);
    expect((await bad.json()).issues).toEqual({ assigneeId: "Choose an admin or manager" });
    expect((await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: "nope" } }), ctx(requestId))).status).toBe(400);
    expect((await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: ids.Boss } }), ctx("not-a-uuid"))).status).toBe(404);
    expect((await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: ids.Boss } }), ctx("00000000-0000-4000-8000-000000000000"))).status).toBe(404);
    expect((await assign(req("POST", "/x", { cookie: priya, body: { assigneeId: ids.Boss } }), ctx(requestId))).status).toBe(403);
    // Give it back to Admin Admin for the rest of the tests.
    expect((await assign(req("POST", "/x", { cookie: admin, body: { assigneeId: ids.Admin } }), ctx(requestId))).status).toBe(200);
  });

  it("the queue lists open requests first (longest waiting on top), then resolved; filters by status", async () => {
    const second = await createRequest(req("POST", "/x", { cookie: olga, body: { subject: "Dietary needs", message: "Vegan, please." } }));
    const secondId = ((await second.json()) as { request: SupportRequest }).request.id;
    await resolve(req("POST", "/x", { cookie: admin, body: { resolution: "Noted with the kitchen." } }), ctx(secondId));
    const third = await createRequest(req("POST", "/x", { cookie: olga, body: { subject: "Late check-out", message: "Possible?" } }));
    const thirdId = ((await third.json()) as { request: SupportRequest }).request.id;
    const all = (await (await queue(req("GET", "/x", { cookie: manager }))).json()).requests as SupportRequest[];
    expect(all.map((r) => r.id)).toEqual([requestId, thirdId, secondId]);
    // New requests go to whoever has the fewest open ones: Admin Admin has the first, so Asha Boss gets the next;
    // the second was resolved, so the third goes to Asha Boss again (0 open) rather than Mani Kandan (admins first).
    const byId = Object.fromEntries(all.map((r) => [r.id, r]));
    expect(byId[secondId].staff!.assignee!.name).toBe("Asha Boss");
    expect(byId[thirdId].staff!.assignee!.name).toBe("Asha Boss");
    const open = (await (await queue(req("GET", "/x?status=open", { cookie: admin }))).json()).requests as SupportRequest[];
    expect(open.map((r) => r.status)).toEqual(["open", "open"]);
    expect((await queue(req("GET", "/x?status=nope", { cookie: admin }))).status).toBe(400);
    // Olga only ever sees her own two.
    const hers = (await (await myRequests(req("GET", "/x", { cookie: olga }))).json()).requests as SupportRequest[];
    expect(hers.map((r) => r.subject)).toEqual(["Late check-out", "Dietary needs"]);
  });

  it("an admin viewing the site as the guest sees their requests but can't write as them", async () => {
    const res = await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId: ids.Sharma } }));
    expect(res.status).toBe(200);
    const cookie = `${admin}; ${VIEW_AS_COOKIE}=${ids.Sharma}`;
    const seen = (await (await myRequests(req("GET", "/x", { cookie }))).json()).requests as SupportRequest[];
    expect(seen.map((r) => r.id)).toEqual([requestId]);
    expect((await createRequest(req("POST", "/x", { cookie, body: { subject: "x", message: "y" } }))).status).toBe(403);
    expect((await guestMessage(req("POST", "/x", { cookie, body: { body: "y" } }), ctx(requestId))).status).toBe(403);
    expect((await editMessage(req("PATCH", "/x", { cookie, body: { body: "y" } }), msgCtx(requestId, seen[0].messages[0].id))).status).toBe(403);
  });

  it("an unassigned request (e.g. its assignee was removed) shows unassigned; the next helper who replies takes it", async () => {
    const db = await getDb();
    const { supportRequests } = await import("@/server/db/schema");
    await db.update(supportRequests).set({ assigneeId: null }).where(eq(supportRequests.id, requestId));
    const before = ((await (await queue(req("GET", "/x", { cookie: admin }))).json()).requests as SupportRequest[]).find((r) => r.id === requestId)!;
    expect(before.staff!.assignee).toBeNull();
    const res = await staffMessage(req("POST", "/x", { cookie: boss, body: { body: "I'll take this one." } }), ctx(requestId));
    const { request } = (await res.json()) as { request: SupportRequest };
    expect(request.staff!.assignee).toEqual({ id: ids.Boss, name: "Asha Boss" });
    expect(request.staff!.history.slice(-2).map((h) => [h.kind, h.actorName, h.fromText, h.toText])).toEqual([
      ["replied", "Asha Boss", null, null],
      ["assigned", "Asha Boss", null, "Asha Boss"],
    ]);
  });

  it("deleting the creator removes their requests (cascade)", async () => {
    const db = await getDb();
    await db.delete(guests).where(inArray(guests.id, [ids.Other]));
    const all = (await (await queue(req("GET", "/x", { cookie: admin }))).json()).requests as SupportRequest[];
    expect(all.map((r) => r.id)).toEqual([requestId]);
  });
});
