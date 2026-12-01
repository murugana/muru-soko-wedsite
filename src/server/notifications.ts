/** Recording + sending notifications (broadcast / event-update / reminder). */
import { desc } from "drizzle-orm";
import type { BroadcastNotification, GuestProfile, PushPayload, WeddingEvent } from "@/lib/types";
import { getDb } from "./db";
import { notifications } from "./db/schema";
import { toNotification } from "./mappers";
import { sendToAudience, type SendResult } from "./push";
import { audienceMatches } from "./audience";

export async function recordNotification(input: {
  title: string;
  body: string;
  url: string | null;
  kind: BroadcastNotification["kind"];
  eventId?: string | null;
  audience?: string[];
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
      recipients: input.recipients,
      sentAt: input.sentAt ?? new Date(),
    })
    .returning();
  return toNotification(row);
}

/** Push to an audience and record the notification. `recipients` = distinct guests reached. */
export async function sendAndRecord(input: {
  title: string;
  body: string;
  url: string | null;
  kind: BroadcastNotification["kind"];
  eventId?: string | null;
  audience?: string[];
  tag?: string;
}): Promise<{ notification: BroadcastNotification; result: SendResult }> {
  const payload: PushPayload = { title: input.title, body: input.body };
  if (input.url) payload.url = input.url;
  if (input.tag) payload.tag = input.tag;
  const result = await sendToAudience(input.audience ?? [], payload);
  const notification = await recordNotification({ ...input, recipients: result.guests });
  return { notification, result };
}

export async function broadcast(input: { title: string; body: string; url: string | null }) {
  return sendAndRecord({ ...input, kind: "broadcast", tag: `broadcast-${Date.now()}` });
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

/** Newest first. */
export async function listNotificationRows(limit = 50) {
  const db = await getDb();
  return db.select().from(notifications).orderBy(desc(notifications.sentAt)).limit(Math.max(1, Math.min(limit, 500)));
}

export async function listAllNotifications(limit = 50): Promise<BroadcastNotification[]> {
  return (await listNotificationRows(limit)).map(toNotification);
}

/** Inbox for a guest: notifications whose audience includes them. */
export async function listNotificationsForGuest(guest: GuestProfile, limit = 50): Promise<BroadcastNotification[]> {
  const rows = await listNotificationRows(Math.max(limit * 2, 100));
  return rows
    .filter((r) => audienceMatches(r.audience, guest))
    .slice(0, limit)
    .map(toNotification);
}
