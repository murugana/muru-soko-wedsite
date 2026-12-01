/** iCalendar (.ics) generation for "Add to calendar". Pure; RFC 5545 subset. */
import type { WeddingEvent } from "./types";
import { eventEndMs } from "./events";

type IcsEvent = Pick<
  WeddingEvent,
  "slug" | "title" | "description" | "venueName" | "venueAddress" | "mapUrl" | "startsAt" | "endsAt" | "reminderMinutesBefore" | "updatedAt"
>;

/** 20261210T020000Z */
export function icsDate(d: Date | string | number): string {
  return new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Escapes TEXT values (backslash, semicolon, comma, newline). */
export function icsEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds a content line to 75 octets (continuation lines start with a space). */
export function icsFold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let currentLen = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (currentLen + len > limit) {
      out.push(current);
      current = "";
      currentLen = 0;
    }
    current += ch;
    currentLen += len;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function buildIcs(
  events: readonly IcsEvent[],
  opts: { calendarName: string; uidDomain?: string; now?: Date } = { calendarName: "Wedding" },
): string {
  const domain = opts.uidDomain ?? "muru-soko.wedding";
  const stamp = icsDate(opts.now ?? new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Muru & Soko//Wedding//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(opts.calendarName)}`,
  ];
  for (const e of events) {
    const location = [e.venueName, e.venueAddress].filter(Boolean).join(", ");
    const description = [e.description, e.mapUrl ? `Map: ${e.mapUrl}` : ""].filter(Boolean).join("\n\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.slug}@${domain}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(e.startsAt)}`,
      `DTEND:${icsDate(eventEndMs(e))}`,
      `SUMMARY:${icsEscape(e.title)}`,
    );
    if (location) lines.push(`LOCATION:${icsEscape(location)}`);
    if (description) lines.push(`DESCRIPTION:${icsEscape(description)}`);
    if (e.mapUrl) lines.push(`URL:${e.mapUrl}`);
    if (e.reminderMinutesBefore) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${icsEscape(e.title)}`,
        `TRIGGER:-PT${e.reminderMinutesBefore}M`,
        "END:VALARM",
      );
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}
