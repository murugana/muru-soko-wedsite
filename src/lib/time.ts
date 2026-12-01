/**
 * Pure time helpers (no server-only imports — safe in client components and tests).
 * All instants are ISO-8601 UTC strings or Date; display zones come from content/site.json.
 */

export type Instant = string | number | Date;

const toDate = (d: Instant) => (d instanceof Date ? d : new Date(d));

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, opts);
    fmtCache.set(key, f);
  }
  return f;
}

/** "7:30 AM" */
export function formatTime(d: Instant, timeZone: string): string {
  return fmt("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(toDate(d));
}

/** "Thu" */
export function formatWeekdayShort(d: Instant, timeZone: string): string {
  return fmt("en-US", { timeZone, weekday: "short" }).format(toDate(d));
}

/** "Thursday, December 10" */
export function formatDayLong(d: Instant, timeZone: string): string {
  return fmt("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" }).format(toDate(d));
}

/** "Dec 10, 2026" */
export function formatDateShort(d: Instant, timeZone: string): string {
  return fmt("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(toDate(d));
}

/** "Dec 10, 7:30 AM" */
export function formatDateTimeShort(d: Instant, timeZone: string): string {
  return fmt("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(
    toDate(d),
  );
}

/** Calendar day in the zone as "YYYY-MM-DD". */
export function dayKey(d: Instant, timeZone: string): string {
  const parts = fmt("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(
    toDate(d),
  );
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Short zone label, e.g. "IST" for Asia/Kolkata, "PST" for America/Los_Angeles in winter. */
export function tzAbbreviation(d: Instant, timeZone: string): string {
  const pick = (locale: string) =>
    fmt(locale, { timeZone, timeZoneName: "short" })
      .formatToParts(toDate(d))
      .find((p) => p.type === "timeZoneName")?.value ?? "";
  const us = pick("en-US");
  if (!/^GMT|^UTC/.test(us)) return us;
  const indian = pick("en-IN");
  return /^GMT|^UTC/.test(indian) ? us : indian;
}

/** "7:30 – 10:30 AM" / "7:00 PM – 1:00 AM" / "7:30 AM" when no end. */
export function formatTimeRange(start: Instant, end: Instant | null | undefined, timeZone: string): string {
  const s = formatTime(start, timeZone);
  if (!end) return s;
  const e = formatTime(end, timeZone);
  const [sTime, sMer] = s.split(" ");
  const [, eMer] = e.split(" ");
  return sMer === eMer ? `${sTime} – ${e}` : `${s} – ${e}`;
}

export interface DualTime {
  /** "7:30 AM IST" */
  primary: string;
  /** "Seattle 6:00 PM Wed" */
  secondary: string;
}

/**
 * Primary time in the wedding zone and a secondary "home" time with the weekday,
 * e.g. { primary: "7:30 AM IST", secondary: "Seattle 6:00 PM Wed" }.
 */
export function formatDualTime(
  d: Instant,
  opts: { timeZone: string; homeTimeZone: string; homeCity: string },
): DualTime {
  return {
    primary: `${formatTime(d, opts.timeZone)} ${tzAbbreviation(d, opts.timeZone)}`,
    secondary: `${opts.homeCity} ${formatTime(d, opts.homeTimeZone)} ${formatWeekdayShort(d, opts.homeTimeZone)}`,
  };
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
export function tzOffsetMs(d: Instant, timeZone: string): number {
  const date = toDate(d);
  const parts = fmt("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Converts a wall-clock "YYYY-MM-DDTHH:mm" (as produced by <input type="datetime-local">) in the
 * given zone to a UTC ISO string. Returns null for empty/invalid input.
 */
export function zonedLocalToUtcIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!m) return null;
  const [, y, mo, da, h, mi, s] = m.map(Number) as number[];
  const wall = Date.UTC(y, mo - 1, da, h, mi, s || 0);
  // Two passes handle DST transitions for zones that have them (IST has none).
  let guess = wall - tzOffsetMs(wall, timeZone);
  guess = wall - tzOffsetMs(guess, timeZone);
  return new Date(guess).toISOString();
}

/** UTC ISO → "YYYY-MM-DDTHH:mm" wall clock in the zone (for datetime-local inputs). */
export function utcIsoToZonedLocal(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const shifted = new Date(date.getTime() + tzOffsetMs(date, timeZone));
  return shifted.toISOString().slice(0, 16);
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** Milliseconds remaining (0 when reached). */
  totalMs: number;
  /** True once the target has been reached. */
  done: boolean;
}

/** Remaining time until `target` from `now`, floored to whole seconds; never negative. */
export function countdown(target: Instant, now: Instant): CountdownParts {
  const totalMs = Math.max(0, toDate(target).getTime() - toDate(now).getTime());
  const totalSec = Math.floor(totalMs / 1000);
  return {
    days: Math.floor(totalSec / 86400),
    hours: Math.floor((totalSec % 86400) / 3600),
    minutes: Math.floor((totalSec % 3600) / 60),
    seconds: totalSec % 60,
    totalMs,
    done: totalMs === 0,
  };
}

export const pad2 = (n: number) => String(n).padStart(2, "0");
