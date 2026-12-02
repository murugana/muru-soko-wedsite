/** Pure event/domain helpers shared by server pages and client components. */
import { CATEGORY_PRIORITY, type GuestProfile, type WeddingEvent } from "./types";
import { dayKey, formatDayLong, type Instant } from "./time";
import { DATE_EXTENDING_INVITATIONS } from "./invitations";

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
 * Featured "next event" (ARCHITECTURE.md → Domain rules): the soonest upcoming event — the one with the earliest
 * startsAt among events whose end is still in the future, so an event in progress ("Happening now") comes before
 * the next one. CATEGORY_PRIORITY only breaks ties between events starting at the same moment.
 * Unpublished events are ignored. Returns null when nothing is upcoming.
 */
export function pickFeaturedEvent<E extends WeddingEvent>(events: readonly E[], now: Instant): E | null {
  const t = ms(now);
  const upcoming = events.filter((e) => e.published !== false && eventEndMs(e) > t);
  if (upcoming.length === 0) return null;
  return [...upcoming].sort(
    (a, b) => ms(a.startsAt) - ms(b.startsAt) || CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category],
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

/** A span of calendar days, "YYYY-MM-DD" inclusive. */
export interface DayRange {
  start: string;
  end: string;
}

type RangeEvent = Pick<WeddingEvent, "startsAt" | "audience"> & { published?: boolean };

/**
 * The days this guest's celebrations span: the wedding dates from content/site.json, widened to include any event
 * the guest can see that is for an invitation marked `extendsDates` in content/invitations.json (the Mehendi) —
 * guests invited to the Mehendi on Dec 8 get Dec 8 – 10, everyone else keeps Dec 9 – 10. Other events don't widen it:
 * the couple's own dates already describe those (the Dec 8 welcome mixer is a pre-wedding evening). Unpublished
 * events are ignored. Days come from each event's start in `timeZone`. Pass only events the guest can see
 * (listEventsForGuest).
 */
export function guestDayRange(
  events: readonly RangeEvent[],
  base: DayRange,
  timeZone: string,
  extendingKeys: readonly string[] = DATE_EXTENDING_INVITATIONS,
): DayRange {
  let { start, end } = base;
  for (const e of events) {
    if (e.published === false || !(e.audience ?? []).some((k) => extendingKeys.includes(k.toLowerCase()))) continue;
    const day = dayKey(e.startsAt, timeZone);
    if (day < start) start = day;
    if (day > end) end = day;
  }
  return { start, end };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "December 8 – 10, 2026" · "November 30 – December 2, 2026" · "December 31, 2026 – January 1, 2027" · "December 9, 2026" */
export function formatDayRange({ start, end }: DayRange): string {
  const parse = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return { y, m, day, month: MONTHS[m - 1] };
  };
  const a = parse(start);
  const b = parse(end);
  if (start === end) return `${a.month} ${a.day}, ${a.y}`;
  if (a.y !== b.y) return `${a.month} ${a.day}, ${a.y} – ${b.month} ${b.day}, ${b.y}`;
  if (a.m !== b.m) return `${a.month} ${a.day} – ${b.month} ${b.day}, ${a.y}`;
  return `${a.month} ${a.day} – ${b.day}, ${a.y}`;
}

/**
 * The date line for this guest (header, home hero, schedule): the couple's own wording (`dates.display`) when
 * the guest's range is the wedding dates, otherwise the widened range in the same style.
 */
export function guestDatesDisplay(
  events: readonly RangeEvent[],
  dates: DayRange & { display: string },
  timeZone: string,
  extendingKeys: readonly string[] = DATE_EXTENDING_INVITATIONS,
): string {
  const range = guestDayRange(events, dates, timeZone, extendingKeys);
  return range.start === dates.start && range.end === dates.end ? dates.display : formatDayRange(range);
}
