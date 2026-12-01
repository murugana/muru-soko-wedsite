/** Automatic event reminders (called by GET /api/cron/reminders). */
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "./db";
import { events } from "./db/schema";
import { toWeddingEvent } from "./mappers";
import { eventUrl, formatIst, sendAndRecord } from "./notifications";

/** Reminders for events that started more than this long ago are not sent (avoid stale pushes). */
export const STALE_AFTER_MS = 15 * 60 * 1000;

export interface ReminderCandidate {
  published: boolean;
  startsAt: Date;
  reminderMinutesBefore: number | null;
  reminderSentAt: Date | null;
}

/** Pure due-check: published, reminder set & unsent, inside [startsAt - reminder, startsAt + 15 min). */
export function isReminderDue(e: ReminderCandidate, now: Date): boolean {
  if (!e.published || e.reminderMinutesBefore == null || e.reminderSentAt) return false;
  const start = e.startsAt.getTime();
  const dueAt = start - e.reminderMinutesBefore * 60_000;
  return now.getTime() >= dueAt && start > now.getTime() - STALE_AFTER_MS;
}

export function reminderBody(e: { startsAt: string; venueName: string; reminderMinutesBefore: number | null }, now: Date): string {
  const mins = Math.round((new Date(e.startsAt).getTime() - now.getTime()) / 60_000);
  let when: string;
  if (mins <= 0) when = "Starting now";
  else if (mins < 60) when = `Starts in ${mins} min`;
  else {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    when = `Starts in ${h} h${m ? ` ${m} min` : ""}`;
  }
  return `${when} (${formatIst(e.startsAt)} IST) · ${e.venueName}`;
}

/**
 * Send all due reminders. Each event is claimed with a conditional
 * `UPDATE … WHERE reminder_sent_at IS NULL RETURNING`, so concurrent runs never double-send.
 */
export async function runDueReminders(now: Date = new Date()): Promise<{ sent: number; events: string[] }> {
  const db = await getDb();
  const candidates = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.published, true),
        isNotNull(events.reminderMinutesBefore),
        isNull(events.reminderSentAt),
        gt(events.startsAt, new Date(now.getTime() - STALE_AFTER_MS)),
      ),
    );
  const due = candidates.filter((e) => isReminderDue(e, now));
  const sentSlugs: string[] = [];
  for (const candidate of due) {
    const [claimed] = await db
      .update(events)
      .set({ reminderSentAt: now })
      .where(and(eq(events.id, candidate.id), isNull(events.reminderSentAt), eq(events.startsAt, candidate.startsAt)))
      .returning();
    if (!claimed) continue; // another run got it (or it changed)
    const ev = toWeddingEvent(claimed);
    try {
      await sendAndRecord({
        title: `Reminder: ${ev.title}`,
        body: reminderBody(ev, now),
        url: eventUrl(ev.slug),
        kind: "reminder",
        eventId: ev.id,
        audience: ev.audience,
        tag: `reminder-${ev.id}`,
      });
      sentSlugs.push(ev.slug);
    } catch (err) {
      console.error(`[reminders] failed for ${ev.slug}; releasing claim`, err);
      await db.update(events).set({ reminderSentAt: null }).where(eq(events.id, ev.id));
    }
  }
  return { sent: sentSlugs.length, events: sentSlugs };
}
