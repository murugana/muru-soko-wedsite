/**
 * Web Push sending (VAPID). The actual sender is injectable (setPushSender) so tests can mock it.
 * Without VAPID keys sending is a logged no-op (notifications are still recorded by callers).
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { canSeeEvent, inNotificationAudience } from "@/lib/invitations";
import type { PushPayload } from "@/lib/types";
import { getDb } from "./db";
import { guests, pushSubscriptions, type PushSubscriptionRow } from "./db/schema";

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends one push. Must throw an error carrying `statusCode` (like web-push's WebPushError) on HTTP failure. */
export type PushSender = (target: PushTarget, payload: string) => Promise<unknown>;

export interface SendResult {
  /** Subscriptions we attempted to deliver to. */
  attempted: number;
  /** Successful deliveries. */
  sent: number;
  /** Distinct guests with at least one successful delivery. */
  guests: number;
  failed: number;
  /** Expired subscriptions deleted (404/410). */
  removed: number;
  /** True when push is not configured (no VAPID keys and no injected sender). */
  skipped: boolean;
}

export const PUSH_CONCURRENCY = 10;

export function getVapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:admin@example.com";
  return { publicKey, privateKey, subject };
}

export function getVapidPublicKey(): string | null {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

let injectedSender: PushSender | null = null;

/** Override the sender (tests). Pass null to restore the default web-push sender. */
export function setPushSender(sender: PushSender | null): void {
  injectedSender = sender;
}

async function resolveSender(): Promise<PushSender | null> {
  if (injectedSender) return injectedSender;
  const vapid = getVapidConfig();
  if (!vapid) return null;
  const mod = await import("web-push");
  const webpush = (mod as unknown as { default?: typeof mod }).default ?? mod;
  return (target, payload) =>
    webpush.sendNotification(target, payload, {
      TTL: 60 * 60 * 12,
      urgency: "high",
      vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    });
}

/** Run `fn` over items with at most `limit` in flight. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

function statusOf(err: unknown): number | undefined {
  if (err && typeof err === "object" && "statusCode" in err) {
    const s = (err as { statusCode: unknown }).statusCode;
    return typeof s === "number" ? s : undefined;
  }
  return undefined;
}

/** Deliver to a given list of subscription rows; deletes subscriptions that return 404/410. */
export async function sendToSubscriptions(subs: PushSubscriptionRow[], payload: PushPayload): Promise<SendResult> {
  const result: SendResult = { attempted: 0, sent: 0, guests: 0, failed: 0, removed: 0, skipped: false };
  const sender = await resolveSender();
  if (!sender) {
    console.info(`[push] VAPID keys not configured — skipping push "${payload.title}" to ${subs.length} subscription(s)`);
    return { ...result, skipped: true };
  }
  const body = JSON.stringify(payload);
  const expired: string[] = [];
  const okGuests = new Set<string>();
  await mapWithConcurrency(subs, PUSH_CONCURRENCY, async (s) => {
    result.attempted++;
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
      result.sent++;
      okGuests.add(s.guestId);
    } catch (err) {
      result.failed++;
      const status = statusOf(err);
      if (status === 404 || status === 410) expired.push(s.endpoint);
      else console.warn(`[push] delivery failed (${status ?? "no status"}):`, (err as Error)?.message ?? err);
    }
  });
  if (expired.length) {
    const db = await getDb();
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.endpoint, expired));
    result.removed = expired.length;
  }
  result.guests = okGuests.size;
  return result;
}

/** Push to specific guests, or to everyone with 'all'. */
export async function sendToGuests(guestIds: string[] | "all", payload: PushPayload): Promise<SendResult> {
  const db = await getDb();
  let subs: PushSubscriptionRow[];
  if (guestIds === "all") subs = await db.select().from(pushSubscriptions);
  else if (guestIds.length === 0) subs = [];
  else subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.guestId, guestIds));
  return sendToSubscriptions(subs, payload);
}

/** Every guest's id, role and invitation keys (small table: the rules run in JS, src/lib/invitations.ts). */
async function guestAudienceRows(): Promise<{ id: string; role: string; invitations: string[] }[]> {
  const db = await getDb();
  return db.select({ id: guests.id, role: guests.role, invitations: guests.invitations }).from(guests);
}

/** Guests who can see an event with this audience (event rule: an effective invitation in it) + admins. */
export async function guestIdsForEvent(audience: readonly string[]): Promise<string[]> {
  return (await guestAudienceRows()).filter((g) => canSeeEvent(g, audience)).map((g) => g.id);
}

/**
 * Guests in a notification audience — exact match on their invitation keys (`none` = guests with no invitation set) —
 * plus admins (they always get a copy).
 */
export async function guestIdsForInvitations(selection: readonly string[]): Promise<string[]> {
  return (await guestAudienceRows()).filter((g) => g.role === "admin" || inNotificationAudience(g.invitations, selection)).map((g) => g.id);
}

// ---------------------------------------------------------------------------------------------
// Subscriptions

export async function saveSubscription(
  guestId: string,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  userAgent: string | null,
): Promise<void> {
  const db = await getDb();
  await db
    .insert(pushSubscriptions)
    .values({ guestId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { guestId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
    });
}

/**
 * Claims a guest's one-time notification backlog: true exactly once per guest (the first device they turn
 * notifications on with), false ever after — atomic, so two devices registering at once can't both get it.
 */
export async function claimPushBacklog(guestId: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(guests)
    .set({ pushBacklogSentAt: new Date() })
    .where(and(eq(guests.id, guestId), isNull(guests.pushBacklogSentAt)))
    .returning({ id: guests.id });
  return rows.length > 0;
}

export async function deleteSubscription(guestId: string, endpoint: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.guestId, guestId)));
}
