/** Pure event/domain helpers shared by server pages and client components. */
import { CATEGORY_PRIORITY, type GuestProfile, type WeddingEvent } from "./types";
import { dayKey, formatDayLong, type Instant } from "./time";

export const DEFAULT_EVENT_DURATION_MS = 2 * 60 * 60 * 1000;

const ms = (d: Instant) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/** End of an event: `endsAt`, or `startsAt + 2h` when no end is set. */
export function eventEndMs(event: Pick<WeddingEvent, "startsAt" | "endsAt">): number {
  return event.endsAt ? ms(event.endsAt) : ms(event.startsAt) + DEFAULT_EVENT_DURATION_MS;
}

/** True while `now` is within [startsAt, end). */
export function isHappeningNow(event: Pick<WeddingEvent, "startsAt" | "endsAt">, now: Instant): boolean {
  const t = ms(now);
  return ms(event.startsAt) <= t && t < eventEndMs(event);
}

/** True once the event's end has passed. */
export function isPast(event: Pick<WeddingEvent, "startsAt" | "endsAt">, now: Instant): boolean {
  return eventEndMs(event) <= ms(now);
}

/**
 * Featured "next event" (ARCHITECTURE.md → Domain rules):
 * among upcoming events (end in the future), take those starting on the same calendar day
 * (in `timeZone`, default Asia/Kolkata) as the soonest one; pick the lowest CATEGORY_PRIORITY,
 * then the earliest startsAt. Unpublished events are ignored. Returns null when nothing is upcoming.
 */
export function pickFeaturedEvent<E extends WeddingEvent>(
  events: readonly E[],
  now: Instant,
  timeZone = "Asia/Kolkata",
): E | null {
  const t = ms(now);
  const upcoming = events.filter((e) => e.published !== false && eventEndMs(e) > t);
  if (upcoming.length === 0) return null;
  const soonest = upcoming.reduce((a, b) => (ms(b.startsAt) < ms(a.startsAt) ? b : a));
  const day = dayKey(soonest.startsAt, timeZone);
  const sameDay = upcoming.filter((e) => dayKey(e.startsAt, timeZone) === day);
  return [...sameDay].sort(
    (a, b) =>
      CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category] || ms(a.startsAt) - ms(b.startsAt),
  )[0];
}

/** Show inline transport info when the guest is off-property or the event is off-property. */
export function needsTransport(
  guest: Pick<GuestProfile, "accommodation">,
  event: Pick<WeddingEvent, "onProperty">,
): boolean {
  return !guest.accommodation.stayingOnProperty || !event.onProperty;
}

export interface EventDay<E> {
  /** "YYYY-MM-DD" in the display zone */
  key: string;
  /** "Thursday, December 10" */
  label: string;
  events: E[];
}

/** Groups events by calendar day in `timeZone`, days and events in chronological order. */
export function groupEventsByDay<E extends Pick<WeddingEvent, "startsAt">>(
  events: readonly E[],
  timeZone: string,
): EventDay<E>[] {
  const sorted = [...events].sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
  const days: EventDay<E>[] = [];
  for (const e of sorted) {
    const key = dayKey(e.startsAt, timeZone);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: formatDayLong(e.startsAt, timeZone), events: [] };
      days.push(day);
    }
    day.events.push(e);
  }
  return days;
}

/** Normalises a phone number for tel: links ("+91 98765 43210" → "+919876543210"). */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** WhatsApp click-to-chat link from an international number. */
export function whatsappHref(number: string, text?: string): string {
  const digits = number.replace(/\D/g, "");
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
