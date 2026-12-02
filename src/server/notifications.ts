/** Recording + sending notifications (broadcast / event-update / reminder). */
import { desc } from "drizzle-orm";
import type { BroadcastNotification, GuestProfile, PushPayload, WeddingEvent } from "@/lib/types";
import { getDb } from "./db";
import { guests, notifications } from "./db/schema";
import { cached } from "./cache";
import { HttpError } from "./http";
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

/** Every tag carried by at least one guest (lower-case, sorted), via the version-checked cache. */
export async function listGuestTags(): Promise<string[]> {
  return cached("allGuests", "tags", async () => {
    const db = await getDb();
    const rows = await db.select({ tags: guests.tags }).from(guests);
    return [...new Set(rows.flatMap((r) => (r.tags ?? []).map((t) => t.toLowerCase())))].sort();
  });
}

/**
 * Admin broadcast to everyone (`audience` empty) or to the guests carrying one of the tags (admins always get a
 * copy). Throws 400 if a tag isn't on any guest: almost certainly a mistake, and it would reach nobody.
 */
export async function broadcast(input: { title: string; body: string; url: string | null; audience?: string[] }) {
  const audience = input.audience ?? [];
  if (audience.length) {
    const known = new Set(await listGuestTags());
    const unknown = audience.filter((t) => !known.has(t));
    if (unknown.length) {
      throw new HttpError(400, "Invalid input", {
        audience: `No guest has the tag${unknown.length === 1 ? "" : "s"} ${unknown.map((t) => `“${t}”`).join(", ")}. Tag guests in the Guests tab first.`,
      });
    }
  }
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
