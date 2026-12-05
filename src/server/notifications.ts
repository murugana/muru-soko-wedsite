/** Recording + sending notifications (broadcast / event-update / reminder / arrival-reminder). */
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { missingArrivalParties } from "@/lib/arrival";
import type { ArrivalReminderResponse, BroadcastNotification, GuestProfile, MissingArrivalParty, NotificationKind, PushPayload, WeddingEvent } from "@/lib/types";
import { encodeCursor, type NotificationCursor } from "@/lib/notification-feed";
import { listPartyMembersDb } from "./arrival";
import { getDb } from "./db";
import { notifications } from "./db/schema";
import { HttpError } from "./http";
import { toNotification } from "./mappers";
import { guestIdsForEvent, guestIdsForInvitations, mapWithConcurrency, sendToGuests, sendToSubscriptions, type PushTarget, type SendResult } from "./push";
import { notificationAudienceMatches } from "./audience";
import { INVITATION_KEYS, NO_INVITATION, normalizeInvitations, unknownInvitationMessage } from "@/lib/invitations";

/** Error for a notification without an audience (API `issues.audience`; the Notify form says the same). */
export const NOTIFY_AUDIENCE_REQUIRED = "Pick at least one invitation (or “No invitation set”) to send to";

export async function recordNotification(input: {
  title: string;
  body: string;
  url: string | null;
  kind: BroadcastNotification["kind"];
  eventId?: string | null;
  audience?: string[];
  /** Only these guests see it in their inbox (empty / omitted = everyone in `audience`). */
  recipientGuestIds?: string[];
  recipients: number;
  sentAt?: Date;
}): Promise<BroadcastNotification> {
  const db = await getDb();
  const [row] = await db
    .insert(notifications)
    .values({
      title: input.title,
      body: input.body,
      url: input.url,
      kind: input.kind,
      eventId: input.eventId ?? null,
      audience: input.audience ?? [],
      recipientGuestIds: input.recipientGuestIds ?? [],
      recipients: input.recipients,
      sentAt: input.sentAt ?? new Date(),
    })
    .returning();
  return toNotification(row);
}

/**
 * Push and record the notification. `recipients` = distinct guests reached. Who gets the push depends on the kind:
 * event updates and reminders go to everyone who can see the event (`audience` = the event's audience, event rule);
 * admin broadcasts go to guests holding one of the chosen invitation keys exactly (+ admins).
 */
export async function sendAndRecord(input: {
  title: string;
  body: string;
  url: string | null;
  kind: "broadcast" | "event-update" | "reminder";
  eventId?: string | null;
  audience: string[];
  tag?: string;
}): Promise<{ notification: BroadcastNotification; result: SendResult }> {
  const payload: PushPayload = { title: input.title, body: input.body };
  if (input.url) payload.url = input.url;
  if (input.tag) payload.tag = input.tag;
  const ids = input.kind === "broadcast" ? await guestIdsForInvitations(input.audience) : await guestIdsForEvent(input.audience);
  const result = await sendToGuests(ids, payload);
  const notification = await recordNotification({ ...input, recipients: result.guests });
  return { notification, result };
}

/**
 * Admin broadcast to the guests holding one of the chosen invitation keys (exact match; `none` = guests with no
 * invitation set). Admins always get a copy. An empty selection is refused: there is no implicit "everyone".
 */
export async function broadcast(input: { title: string; body: string; url: string | null; audience: string[] }) {
  const audience = normalizeInvitations(input.audience);
  if (audience.length === 0) throw new HttpError(400, "Choose who to send it to", { audience: NOTIFY_AUDIENCE_REQUIRED });
  const allowed = new Set([...INVITATION_KEYS, NO_INVITATION]);
  const unknown = audience.filter((k) => !allowed.has(k));
  if (unknown.length) throw new HttpError(400, "Invalid input", { audience: unknownInvitationMessage(unknown, [...INVITATION_KEYS, NO_INVITATION]) });
  return sendAndRecord({ ...input, audience, kind: "broadcast", tag: `broadcast-${Date.now()}` });
}

/** Deep link for an event in push payloads: the schedule on the home page, anchored at the event card. */
export function eventUrl(slug: string): string {
  return `/#event-${slug}`;
}

const IST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatIst(iso: string): string {
  return IST.format(new Date(iso)).replace(/\s?(am|pm)$/i, (m) => m.toUpperCase());
}

export async function notifyEventChange(event: WeddingEvent, kind: "created" | "updated") {
  const title = kind === "created" ? `New: ${event.title}` : `Updated: ${event.title}`;
  const body = `${formatIst(event.startsAt)} IST · ${event.venueName}`;
  return sendAndRecord({
    title,
    body,
    url: eventUrl(event.slug),
    kind: "event-update",
    eventId: event.id,
    audience: event.audience,
    tag: `event-${event.id}`,
  });
}

/** Newest first. With `forGuestId`: only notifications addressed to everyone (no recipient list) or to that guest. */
export async function listNotificationRows(limit = 50, forGuestId?: string) {
  const db = await getDb();
  const q = db.select().from(notifications);
  const filtered = forGuestId
    ? q.where(sql`cardinality(${notifications.recipientGuestIds}) = 0 or ${forGuestId}::uuid = any(${notifications.recipientGuestIds})`)
    : q;
  return filtered.orderBy(desc(notifications.sentAt)).limit(Math.max(1, Math.min(limit, 500)));
}

export async function listAllNotifications(limit = 50): Promise<BroadcastNotification[]> {
  return (await listNotificationRows(limit)).map(toNotification);
}

/**
 * Whether a notification belongs in a guest's inbox: its audience matches (notificationAudienceMatches: broadcasts by
 * exact invitation, event updates / reminders by who can see the event, admins match every audience) AND it has
 * no recipient list or the guest is on it. Admins don't see notifications addressed to other guests in their inbox
 * (the admin Notify history lists everything).
 */
export function notificationVisibleTo(
  n: { kind: BroadcastNotification["kind"]; audience: readonly string[]; recipientGuestIds: readonly string[] },
  guest: Pick<GuestProfile, "id" | "role" | "invitations">,
): boolean {
  if (!notificationAudienceMatches(n, guest)) return false;
  return n.recipientGuestIds.length === 0 || n.recipientGuestIds.includes(guest.id);
}

/** Inbox for a guest: notifications addressed to them (audience + recipient list). */
export async function listNotificationsForGuest(guest: GuestProfile, limit = 50): Promise<BroadcastNotification[]> {
  const rows = await listNotificationRows(Math.max(limit * 2, 100), guest.id);
  return rows
    .filter((r) => notificationVisibleTo({ kind: r.kind, audience: r.audience ?? [], recipientGuestIds: r.recipientGuestIds ?? [] }, guest))
    .slice(0, limit)
    .map(toNotification);
}

/** A notification plus its recipient list (what the paged reader returns; guests get it without the list). */
export type StoredNotification = BroadcastNotification & { recipientGuestIds: string[] };

export interface StoredNotificationPage {
  notifications: StoredNotification[];
  nextCursor: string | null;
}

/** Who is reading: a guest's inbox (visibility rules apply) — or nobody (admin "All notifications": every row). */
export type NotificationViewer = Pick<GuestProfile, "id" | "role" | "invitations">;

/**
 * One page of stored notifications, newest first (`sent_at` desc, id desc), strictly older than `before`.
 *
 * With a `viewer`, only what that guest's inbox shows: the recipient list is filtered in SQL, the audience by
 * `notificationVisibleTo` (the inbox rule, the single source of truth). As the audience can't be filtered in SQL,
 * rows are read in batches (keyset, never OFFSET) until the page is full or the table is exhausted — a bounded number
 * of queries per page, never one per row. Reads `limit + 1` matches to know whether an older page exists.
 */
export async function pageNotificationsDb(opts: {
  viewer?: NotificationViewer | null;
  kind?: NotificationKind | null;
  before?: NotificationCursor | null;
  limit: number;
}): Promise<StoredNotificationPage> {
  const db = await getDb();
  const limit = Math.max(1, Math.min(opts.limit, 500));
  const viewer = opts.viewer ?? null;
  const batch = viewer ? Math.max(limit * 3, 100) : limit + 1;
  // sent_at to the microsecond (JS dates stop at milliseconds), so a cursor compares exactly.
  const exact = sql<string>`to_char(${notifications.sentAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const found: { row: typeof notifications.$inferSelect; exact: string }[] = [];
  let cursor = opts.before ?? null;

  for (;;) {
    const conds: SQL[] = [];
    if (opts.kind) conds.push(eq(notifications.kind, opts.kind));
    if (viewer) conds.push(sql`(cardinality(${notifications.recipientGuestIds}) = 0 or ${viewer.id}::uuid = any(${notifications.recipientGuestIds}))`);
    if (cursor) conds.push(sql`(${notifications.sentAt}, ${notifications.id}) < (${cursor.sentAt}::timestamptz, ${cursor.id}::uuid)`);
    const rows = await db
      .select({ row: notifications, exact })
      .from(notifications)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(notifications.sentAt), desc(notifications.id))
      .limit(batch);
    for (const r of rows) {
      if (viewer && !notificationVisibleTo({ kind: r.row.kind, audience: r.row.audience ?? [], recipientGuestIds: r.row.recipientGuestIds ?? [] }, viewer)) continue;
      found.push(r);
      if (found.length > limit) break;
    }
    if (found.length > limit || rows.length < batch) break;
    const last = rows[rows.length - 1];
    cursor = { sentAt: last.exact, id: last.row.id };
  }

  const page = found.slice(0, limit);
  const last = page[page.length - 1];
  return {
    notifications: page.map((r) => ({ ...toNotification(r.row), recipientGuestIds: r.row.recipientGuestIds ?? [] })),
    nextCursor: found.length > limit && last ? encodeCursor({ sentAt: last.exact, id: last.row.id }) : null,
  };
}

/** Where the arrival reminder links to: the arrival form on /travel. */
export const ARRIVAL_REMINDER_URL = "/travel#arrival";

/**
 * "Remind missing guests": the guests of every party that still has no arrival answer (no member with a flight or
 * making their own way), read fresh from the database. Everyone is treated alike — an admin is reminded only when
 * their own party is missing (admins don't get a copy of this one). A dry run only lists them. A real send pushes to
 * exactly those guests and records an inbox entry addressed to them (`recipient_guest_ids`); with nobody missing it
 * throws 409 and sends nothing.
 */
export async function sendArrivalReminder(input: { title: string; body: string; dryRun?: boolean }): Promise<ArrivalReminderResponse> {
  const parties: MissingArrivalParty[] = missingArrivalParties(await listPartyMembersDb()).map((p) => ({
    partyName: p.partyName,
    guests: p.guests.map((g) => ({ id: g.id, firstName: g.firstName, lastName: g.lastName })),
  }));
  const ids = parties.flatMap((p) => p.guests.map((g) => g.id));
  const base: ArrivalReminderResponse = {
    dryRun: !!input.dryRun,
    title: input.title,
    body: input.body,
    url: ARRIVAL_REMINDER_URL,
    parties,
    counts: { guests: ids.length, parties: parties.length },
  };
  if (input.dryRun) return base;
  if (ids.length === 0) throw new HttpError(409, "Every party has added arrival details — nobody to remind");
  const result = await sendToGuests(ids, { title: input.title, body: input.body, url: ARRIVAL_REMINDER_URL, tag: `arrival-reminder-${Date.now()}` });
  const notification = await recordNotification({
    title: input.title,
    body: input.body,
    url: ARRIVAL_REMINDER_URL,
    kind: "arrival-reminder",
    recipientGuestIds: ids,
    recipients: result.guests,
  });
  return { ...base, notification };
}

/** At most this many of the latest notifications go out as a guest's backlog. */
export const PUSH_BACKLOG_MAX = 20;

/**
 * A guest's backlog: what is in their inbox so far (the latest PUSH_BACKLOG_MAX, oldest first), pushed to the device
 * they just turned notifications on with. Called once per guest (claimPushBacklog), so guests who had no device when
 * something was sent still get it. Returns how many were delivered.
 */
export async function sendPushBacklog(guest: GuestProfile, device: PushTarget): Promise<number> {
  const backlog = (await listNotificationsForGuest(guest, PUSH_BACKLOG_MAX)).reverse();
  const sub = { id: "", guestId: guest.id, endpoint: device.endpoint, p256dh: device.keys.p256dh, auth: device.keys.auth, userAgent: null, createdAt: new Date() };
  const results = await mapWithConcurrency(backlog, 4, (n) => {
    const payload: PushPayload = { title: n.title, body: n.body, tag: `notification-${n.id}` };
    if (n.url) payload.url = n.url;
    return sendToSubscriptions([sub], payload);
  });
  return results.reduce((sum, r) => sum + r.sent, 0);
}
