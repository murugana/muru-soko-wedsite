/**
 * Admin "Test" tools: verify push + reminders end-to-end without notifying guests.
 * - Test pushes go only to the requesting admin's own devices and are NOT recorded in any inbox.
 * - Test events use a private audience (`admin-test`, not an invitation): only admins see them (canSeeEvent) and
 *   only admins get their reminder pushes (see guestIdsForEvent), not even guests holding every invitation.
 */
import { count, eq } from "drizzle-orm";
import type { PushPayload, WeddingEvent } from "@/lib/types";
import { cached } from "./cache";
import { getDb } from "./db";
import { pushSubscriptions } from "./db/schema";
import { createEvent } from "./events";
import { eventUrl } from "./notifications";
import { sendToGuests, type SendResult } from "./push";
import { reminderBody } from "./reminders";
import { eventCreateSchema } from "./validation";
import { ADMIN_TEST_AUDIENCE } from "@/lib/invitations";

/** Audience of admin-only test events (not an invitation key, so no guest can hold it). */
export const TEST_AUDIENCE_TAG = ADMIN_TEST_AUDIENCE;

export interface PushTestResult {
  /** Devices registered to this admin. */
  devices: number;
  /** Devices the push service accepted the message for. */
  delivered: number;
  failed: number;
  /** Expired subscriptions that were cleaned up. */
  removed: number;
  /** True when VAPID keys are missing on the server (push sending disabled). */
  pushDisabled: boolean;
}

export async function countDevices(guestId: string): Promise<number> {
  return cached("devices", guestId, () => countDevicesDb(guestId));
}

async function countDevicesDb(guestId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.guestId, guestId));
  return Number(row?.n ?? 0);
}

export async function countAllDevices(): Promise<number> {
  return cached("devices", "all", () => countAllDevicesDb());
}

async function countAllDevicesDb(): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(pushSubscriptions);
  return Number(row?.n ?? 0);
}

function toResult(devices: number, r: SendResult): PushTestResult {
  return { devices, delivered: r.sent, failed: r.failed, removed: r.removed, pushDisabled: r.skipped };
}

/** Send a test push to the admin's own devices only. */
export async function sendTestPush(adminId: string): Promise<PushTestResult> {
  const devices = await countDevices(adminId);
  const payload: PushPayload = {
    title: "Test notification",
    body: "Push notifications are working on this device.",
    url: "/admin#test",
    tag: `test-${Date.now()}`,
  };
  return toResult(devices, await sendToGuests([adminId], payload));
}

/** Preview an event's reminder on the admin's own devices. Does not mark the reminder as sent. */
export async function sendTestReminder(adminId: string, event: WeddingEvent, now = new Date()): Promise<PushTestResult> {
  const devices = await countDevices(adminId);
  const payload: PushPayload = {
    title: `Reminder: ${event.title}`,
    body: `[Test] ${reminderBody(event, now)}`,
    url: eventUrl(event.slug),
    tag: `test-reminder-${event.id}-${Date.now()}`,
  };
  return toResult(devices, await sendToGuests([adminId], payload));
}

/** Create a published, admin-only event starting soon, with a reminder — for testing the cron path. */
export async function createTestEvent(opts: { startsInMinutes: number; reminderMinutesBefore: number }, now = new Date()) {
  const startsAt = new Date(now.getTime() + opts.startsInMinutes * 60_000);
  const hhmm = startsAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  const input = eventCreateSchema.parse({
    title: `Test event (${hhmm} IST)`,
    description: "Admin-only test event for checking reminders. Guests can't see it. Delete it when you're done.",
    category: "logistics",
    venueName: "Test venue",
    venueAddress: null,
    mapUrl: null,
    onProperty: true,
    startsAt: startsAt.toISOString(),
    endsAt: null,
    dressCode: null,
    audience: [TEST_AUDIENCE_TAG],
    reminderMinutesBefore: opts.reminderMinutesBefore,
    published: true,
  });
  const { event } = await createEvent(input);
  return event;
}

export interface ReminderScheduleItem {
  id: string;
  title: string;
  startsAt: string;
  /** When the reminder becomes due (ISO), or null if the event has no reminder. */
  dueAt: string | null;
  status: "off" | "unpublished" | "sent" | "pending" | "missed";
  sentAt: string | null;
  isTest: boolean;
}

/** Reminder status for every event, soonest first — explains "why didn't a reminder arrive?". */
export function reminderSchedule(list: WeddingEvent[], now = new Date(), staleAfterMs = 15 * 60_000): ReminderScheduleItem[] {
  return list
    .map((e) => {
      const start = new Date(e.startsAt).getTime();
      const dueAt = e.reminderMinutesBefore == null ? null : new Date(start - e.reminderMinutesBefore * 60_000).toISOString();
      let status: ReminderScheduleItem["status"];
      if (e.reminderMinutesBefore == null) status = "off";
      else if (e.reminderSentAt) status = "sent";
      else if (!e.published) status = "unpublished";
      else if (start <= now.getTime() - staleAfterMs) status = "missed";
      else status = "pending";
      return {
        id: e.id,
        title: e.title,
        startsAt: e.startsAt,
        dueAt,
        status,
        sentAt: e.reminderSentAt,
        isTest: e.audience.includes(TEST_AUDIENCE_TAG),
      };
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
