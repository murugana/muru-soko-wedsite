/**
 * Support requests (guest page /support "Help"; admin → Support). A guest opens a request (subject + first message);
 * admins and managers reply and resolve it with a resolution message; the creator can keep writing (a message on a
 * resolved request reopens it). Read fresh from the database (small tables, not cached).
 *
 * Notifications (push + inbox entry addressed by `recipient_guest_ids`, so nobody else sees them):
 * - a new request → every admin and manager at that moment (except the creator) — kind "support-request";
 * - a reply, resolution or reopening → the creator and everyone who has acted on it (wrote in it or resolved it),
 *   except whoever just acted — kind "support-update". The creator's entry links to /support, the helpers' to
 *   Admin → Support.
 * Push failures are logged and never fail the save; the inbox entry is still recorded.
 * Editing a message (its author only; never a resolution) notifies nobody.
 *
 * Assignee: every request is assigned to an admin / manager when it's opened (whoever has the fewest open requests;
 * ties → admins first, then by name; not the asker when anyone else can take it). Any admin or manager can reassign
 * it (the new assignee is notified) or resolve it. A helper who replies to / resolves an unassigned request (e.g. its
 * assignee was removed) takes it. The assignee is notified of activity like everyone who acted.
 * History (`support_history`, staff only): opened, assigned, replied, edited (old + new text), resolved, reopened.
 * See docs/ARCHITECTURE.md → Support requests.
 */
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { getUi } from "@/lib/content";
import type { GuestProfile, SupportHistoryEntry, SupportMessage, SupportRequest, SupportStaffMember, SupportStatus } from "@/lib/types";
import { getDb } from "./db";
import { guests, supportHistory, supportMessages, supportRequests, type SupportMessageRow, type SupportRequestRow } from "./db/schema";
import { HttpError } from "./http";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Roles that help with support requests. */
export const SUPPORT_STAFF_ROLES = ["admin", "manager"] as const;
export const isSupportStaff = (role: string): boolean => (SUPPORT_STAFF_ROLES as readonly string[]).includes(role);

/** Where the creator's notifications link to (the request on the Help page). */
export const supportGuestUrl = (id: string) => `/support#request-${id}`;
/** Where the helpers' notifications link to (the request in Admin → Support). */
export const supportStaffUrl = (id: string) => `/admin?request=${id}#support`;

type Actor = Pick<GuestProfile, "id" | "firstName" | "lastName" | "role">;
const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/** "{name} replied" templates from content/ui.json → support. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? values[k] : m));
}

/** A short one-line preview of a message for a push / inbox body. */
export function snippet(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

// ---------------------------------------------------------------------------------------------
// Reading

function toMessage(m: SupportMessageRow, viewerId: string): SupportMessage {
  return {
    id: m.id,
    kind: m.kind,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    authorName: m.authorName,
    authorStaff: m.authorStaff,
    mine: m.authorId === viewerId,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
  };
}

/**
 * Requests (newest activity first) with their threads, as `viewerId` sees them (`mine` on their own messages).
 * `staffView`: also the assignee and History (Admin → Support only).
 */
async function readRequests(rows: SupportRequestRow[], viewerId: string, staffView = false): Promise<SupportRequest[]> {
  if (rows.length === 0) return [];
  const db = await getDb();
  const ids = rows.map((r) => r.id);
  const people = [...new Set(rows.flatMap((r) => [r.guestId, ...(r.resolvedById ? [r.resolvedById] : []), ...(staffView && r.assigneeId ? [r.assigneeId] : [])]))];
  const [msgs, who, hist] = await Promise.all([
    db.select().from(supportMessages).where(inArray(supportMessages.requestId, ids)).orderBy(asc(supportMessages.createdAt), asc(supportMessages.id)),
    db
      .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName, partyName: guests.partyName })
      .from(guests)
      .where(inArray(guests.id, people)),
    staffView
      ? db.select().from(supportHistory).where(inArray(supportHistory.requestId, ids)).orderBy(asc(supportHistory.createdAt), asc(supportHistory.seq))
      : Promise.resolve([]),
  ]);
  const byId = new Map(who.map((g) => [g.id, g]));
  return rows.map((r) => {
    const g = byId.get(r.guestId);
    const resolver = r.resolvedById ? byId.get(r.resolvedById) : undefined;
    const thread = msgs.filter((m) => m.requestId === r.id);
    const resolutionMsg = [...thread].reverse().find((m) => m.kind === "resolution");
    return {
      id: r.id,
      subject: r.subject,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      resolution: r.status === "resolved" ? r.resolution : null,
      resolvedByName: r.status === "resolved" ? (resolver ? fullName(resolver) : (resolutionMsg?.authorName ?? null)) : null,
      guest: { id: r.guestId, firstName: g?.firstName ?? "", lastName: g?.lastName ?? "", partyName: g?.partyName ?? null },
      messages: thread.map((m) => toMessage(m, viewerId)),
      ...(staffView
        ? {
            staff: {
              assignee: r.assigneeId && byId.get(r.assigneeId) ? { id: r.assigneeId, name: fullName(byId.get(r.assigneeId)!) } : null,
              history: hist
                .filter((h) => h.requestId === r.id)
                .map(
                  (h): SupportHistoryEntry => ({
                    id: h.id,
                    kind: h.kind,
                    actorName: h.actorName,
                    fromText: h.fromText,
                    toText: h.toText,
                    createdAt: h.createdAt.toISOString(),
                  }),
                ),
            },
          }
        : {}),
    };
  });
}

/** The guest's own requests (open first, then resolved; newest activity first within each). */
export async function listSupportForGuest(guestId: string): Promise<SupportRequest[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(supportRequests)
    .where(eq(supportRequests.guestId, guestId))
    .orderBy(asc(supportRequests.status), desc(supportRequests.updatedAt));
  return readRequests(rows, guestId);
}

/** The queue for admins / managers: open requests (oldest activity first — longest waiting on top), then resolved (newest first). */
export async function listSupportForStaff(viewerId: string, status: SupportStatus | "all" = "all"): Promise<SupportRequest[]> {
  const db = await getDb();
  const q = db.select().from(supportRequests);
  const rows = await (status === "all" ? q : q.where(eq(supportRequests.status, status))).orderBy(desc(supportRequests.updatedAt));
  const open = rows.filter((r) => r.status === "open").reverse();
  const resolved = rows.filter((r) => r.status === "resolved");
  return readRequests([...open, ...resolved], viewerId, true);
}

/** Admins and managers, for the "Assigned to" picker: admins first, then by name. */
export async function listSupportStaff(): Promise<SupportStaffMember[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName, role: guests.role })
    .from(guests)
    .where(or(eq(guests.role, "admin"), eq(guests.role, "manager")));
  return rows
    .map((g) => ({ id: g.id, name: fullName(g), role: g.role as SupportStaffMember["role"] }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === "admin" ? -1 : 1));
}

/** Who a new request goes to: the admin / manager with the fewest open requests (ties → admins first, then name), not the asker if anyone else can take it. */
async function pickAssignee(askerId: string): Promise<SupportStaffMember | null> {
  const staff = await listSupportStaff();
  const candidates = staff.length > 1 ? staff.filter((s) => s.id !== askerId) : staff;
  if (candidates.length === 0) return null;
  const db = await getDb();
  const open = await db.select({ assigneeId: supportRequests.assigneeId }).from(supportRequests).where(eq(supportRequests.status, "open"));
  const load = new Map<string, number>();
  for (const r of open) if (r.assigneeId) load.set(r.assigneeId, (load.get(r.assigneeId) ?? 0) + 1);
  // `staff` is already admins first, then by name: a stable sort keeps that order among equal loads.
  return [...candidates].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0];
}

async function getRow(id: string): Promise<SupportRequestRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(supportRequests).where(eq(supportRequests.id, id)).limit(1);
  return row ?? null;
}

async function readOne(id: string, viewerId: string, staffView = false): Promise<SupportRequest> {
  const row = await getRow(id);
  if (!row) throw new HttpError(404, "Support request not found");
  return (await readRequests([row], viewerId, staffView))[0];
}

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];
type HistoryKind = SupportHistoryEntry["kind"];

/** Add one History entry. */
async function logHistory(
  tx: Tx,
  requestId: string,
  actor: Actor,
  kind: HistoryKind,
  at: Date,
  detail: { fromText?: string | null; toText?: string | null } = {},
) {
  await tx.insert(supportHistory).values({ requestId, actorId: actor.id, actorName: fullName(actor), kind, fromText: detail.fromText ?? null, toText: detail.toText ?? null, createdAt: at });
}

/** A helper acting on an unassigned request takes it (recorded in History). */
async function takeIfUnassigned(tx: Tx, row: SupportRequestRow, actor: Actor, asStaff: boolean, at: Date) {
  if (!asStaff || row.assigneeId || !isSupportStaff(actor.role)) return;
  await tx.update(supportRequests).set({ assigneeId: actor.id }).where(eq(supportRequests.id, row.id));
  await logHistory(tx, row.id, actor, "assigned", at, { fromText: null, toText: fullName(actor) });
}

// ---------------------------------------------------------------------------------------------
// Notifications

async function staffIds(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select({ id: guests.id }).from(guests).where(or(eq(guests.role, "admin"), eq(guests.role, "manager")));
  return rows.map((r) => r.id);
}

/** Push to `ids` and record one inbox entry addressed to exactly them. Never records an empty recipient list (= everyone). */
async function notify(ids: string[], n: { title: string; body: string; url: string; kind: "support-request" | "support-update"; tag: string }) {
  const recipients = [...new Set(ids)];
  if (recipients.length === 0) return null;
  let reached = 0;
  try {
    reached = (await sendToGuests(recipients, { title: n.title, body: n.body, url: n.url, tag: n.tag })).guests;
  } catch (err) {
    console.error(`[support] push failed (${n.kind}):`, (err as Error)?.message ?? err);
  }
  return recordNotification({ title: n.title, body: n.body, url: n.url, kind: n.kind, recipientGuestIds: recipients, recipients: reached });
}

/** Everyone who has acted on a request: wrote in it or resolved it (the creator included when they wrote). */
async function actorIds(row: SupportRequestRow): Promise<string[]> {
  const db = await getDb();
  const authors = await db.selectDistinct({ id: supportMessages.authorId }).from(supportMessages).where(eq(supportMessages.requestId, row.id));
  return [...authors.map((a) => a.id), row.resolvedById].filter((x): x is string => !!x);
}

/** Tell the creator, the assignee and everyone who acted (except `actorId`) about new activity. Errors are logged, never thrown. */
async function notifyParticipants(row: SupportRequestRow, actorId: string, title: string, body: string) {
  try {
    const everyone = new Set([row.guestId, ...(await actorIds(row)), ...(row.assigneeId ? [row.assigneeId] : [])]);
    everyone.delete(actorId);
    const creator = everyone.has(row.guestId) ? [row.guestId] : [];
    const helpers = [...everyone].filter((id) => id !== row.guestId);
    const tag = `support-${row.id}`;
    await notify(creator, { title, body, url: supportGuestUrl(row.id), kind: "support-update", tag });
    await notify(helpers, { title, body, url: supportStaffUrl(row.id), kind: "support-update", tag });
  } catch (err) {
    console.error("[support] notifying participants failed:", (err as Error)?.message ?? err);
  }
}

// ---------------------------------------------------------------------------------------------
// Writing

/** A guest opens a request: the request + its first message; every admin and manager is notified. */
export async function createSupportRequest(guest: Actor, input: { subject: string; message: string }): Promise<SupportRequest> {
  const db = await getDb();
  const now = new Date();
  const assignee = await pickAssignee(guest.id);
  const row = await db.transaction(async (tx) => {
    const [r] = await tx
      .insert(supportRequests)
      .values({ guestId: guest.id, subject: input.subject, createdAt: now, updatedAt: now, assigneeId: assignee?.id ?? null })
      .returning();
    await tx.insert(supportMessages).values({ requestId: r.id, authorId: guest.id, authorName: fullName(guest), authorStaff: false, kind: "message", body: input.message, createdAt: now });
    await logHistory(tx, r.id, guest, "created", now, { toText: assignee?.name ?? null });
    return r;
  });
  try {
    const ui = await getUi();
    const ids = (await staffIds()).filter((id) => id !== guest.id);
    await notify(ids, {
      title: fill(ui.support.notifyNewTitle, { name: fullName(guest), subject: input.subject }),
      body: `${input.subject} — ${snippet(input.message)}`,
      url: supportStaffUrl(row.id),
      kind: "support-request",
      tag: `support-${row.id}`,
    });
  } catch (err) {
    console.error("[support] notifying staff failed:", (err as Error)?.message ?? err);
  }
  return readOne(row.id, guest.id);
}

/**
 * A message in a request's thread. `asStaff`: an admin / manager helping (any request); otherwise only the creator
 * may write (404 for anyone else's), and writing on a resolved request reopens it.
 */
export async function addSupportMessage(actor: Actor, requestId: string, body: string, opts: { asStaff: boolean }): Promise<SupportRequest> {
  const row = await getRow(requestId);
  if (!row || (!opts.asStaff && row.guestId !== actor.id)) throw new HttpError(404, "Support request not found");
  const reopen = !opts.asStaff && row.status === "resolved";
  const db = await getDb();
  const now = new Date();
  const staffVoice = opts.asStaff && row.guestId !== actor.id;
  await db.transaction(async (tx) => {
    await tx.insert(supportMessages).values({
      requestId,
      authorId: actor.id,
      authorName: fullName(actor),
      authorStaff: staffVoice,
      kind: reopen ? "reopened" : "message",
      body,
      createdAt: now,
    });
    await tx
      .update(supportRequests)
      .set(reopen ? { updatedAt: now, status: "open", resolvedAt: null, resolution: null } : { updatedAt: now })
      .where(eq(supportRequests.id, requestId));
    await logHistory(tx, requestId, actor, reopen ? "reopened" : "replied", now);
    await takeIfUnassigned(tx, row, actor, opts.asStaff, now);
  });
  const ui = await getUi();
  const values = { name: fullName(actor), subject: row.subject };
  await notifyParticipants((await getRow(requestId)) ?? row, actor.id, fill(reopen ? ui.support.notifyReopenedTitle : ui.support.notifyReplyTitle, values), snippet(body));
  return readOne(requestId, actor.id, opts.asStaff);
}

/**
 * The author edits one of their own messages (a guest's message or a helper's reply). A resolution message can't be
 * edited (409). Only the author may edit (404 for anyone else, as if it didn't exist). Marks it edited; nobody is
 * notified and the request's last-activity time (queue order) doesn't change.
 */
export async function editSupportMessage(actor: Actor, requestId: string, messageId: string, body: string, opts: { asStaff: boolean } = { asStaff: false }): Promise<SupportRequest> {
  const db = await getDb();
  const [msg] = await db
    .select()
    .from(supportMessages)
    .where(and(eq(supportMessages.id, messageId), eq(supportMessages.requestId, requestId)))
    .limit(1);
  if (!msg || msg.authorId !== actor.id) throw new HttpError(404, "Message not found");
  if (msg.kind === "resolution") throw new HttpError(409, "A resolution message can't be edited");
  if (msg.body !== body) {
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.update(supportMessages).set({ body, editedAt: now }).where(eq(supportMessages.id, messageId));
      await logHistory(tx, requestId, actor, "edited", now, { fromText: msg.body, toText: body });
    });
  }
  return readOne(requestId, actor.id, opts.asStaff);
}

/** An admin / manager resolves a request with a resolution message (also added to the thread). */
export async function resolveSupportRequest(actor: Actor, requestId: string, resolution: string): Promise<SupportRequest> {
  const row = await getRow(requestId);
  if (!row) throw new HttpError(404, "Support request not found");
  if (row.status === "resolved") throw new HttpError(409, "This request is already resolved");
  const db = await getDb();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(supportMessages).values({
      requestId,
      authorId: actor.id,
      authorName: fullName(actor),
      authorStaff: row.guestId !== actor.id,
      kind: "resolution",
      body: resolution,
      createdAt: now,
    });
    await tx
      .update(supportRequests)
      .set({ status: "resolved", resolvedAt: now, resolvedById: actor.id, resolution, updatedAt: now })
      .where(and(eq(supportRequests.id, requestId), eq(supportRequests.status, "open")));
    await logHistory(tx, requestId, actor, "resolved", now);
    await takeIfUnassigned(tx, row, actor, true, now);
  });
  const ui = await getUi();
  await notifyParticipants((await getRow(requestId)) ?? row, actor.id, fill(ui.support.notifyResolvedTitle, { name: fullName(actor), subject: row.subject }), snippet(resolution));
  return readOne(requestId, actor.id, true);
}

/**
 * An admin / manager assigns a request to an admin / manager (themselves or someone else; open or resolved). Recorded
 * in History; the new assignee is notified unless they did it themselves. Same assignee → nothing changes.
 */
export async function assignSupportRequest(actor: Actor, requestId: string, assigneeId: string): Promise<SupportRequest> {
  const row = await getRow(requestId);
  if (!row) throw new HttpError(404, "Support request not found");
  const staff = await listSupportStaff();
  const to = staff.find((s) => s.id === assigneeId);
  if (!to) throw new HttpError(400, "Invalid input", { assigneeId: "Choose an admin or manager" });
  if (row.assigneeId === assigneeId) return readOne(requestId, actor.id, true);
  const from = row.assigneeId ? (staff.find((s) => s.id === row.assigneeId)?.name ?? (await nameOf(row.assigneeId))) : null;
  const db = await getDb();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(supportRequests).set({ assigneeId }).where(eq(supportRequests.id, requestId));
    await logHistory(tx, requestId, actor, "assigned", now, { fromText: from, toText: to.name });
  });
  if (assigneeId !== actor.id) {
    try {
      const ui = await getUi();
      await notify([assigneeId], {
        title: fill(ui.support.notifyAssignedTitle, { name: fullName(actor), subject: row.subject }),
        body: row.subject,
        url: supportStaffUrl(row.id),
        kind: "support-update",
        tag: `support-${row.id}`,
      });
    } catch (err) {
      console.error("[support] notifying the assignee failed:", (err as Error)?.message ?? err);
    }
  }
  return readOne(requestId, actor.id, true);
}

async function nameOf(id: string): Promise<string | null> {
  const db = await getDb();
  const [g] = await db.select({ firstName: guests.firstName, lastName: guests.lastName }).from(guests).where(eq(guests.id, id)).limit(1);
  return g ? fullName(g) : null;
}
