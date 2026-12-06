/**
 * Arrival details once they're entered: the read-only summary on /travel (`arrivalSummary`) and the text of the
 * "arrival-update" notification admins get when a guest saves, changes or clears their answer (`arrivalNotice`).
 * Pure — no DB access. Copy comes from content/ui.json (`arrival` block).
 */
import { formatArrival } from "./arrival";
import { tzAbbreviation } from "./time";
import type { ArrivalResponse } from "./types";

export const fillTemplate = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/** "Wed, Dec 2, 10:15 AM IST" — when an answer was saved, in the wedding zone. */
export function formatSavedAt(iso: string, timeZone: string): string {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
  return `${when} ${tzAbbreviation(iso, timeZone)}`;
}

export interface ArrivalSummaryCopy {
  partyDone: string;
  partyDoneSelf: string;
  selfArranged: string;
  /** "Added by {name} · {when}" */
  summaryBy: string;
  /** "Added by {name}" (no saved time known, e.g. entered by an admin before times were recorded) */
  summaryByNoDate: string;
}

/**
 * What the /travel card shows once the guest has an arrival answer (null = nothing yet → the empty form).
 * - `by: "you"`: the guest gave it — their flight (`kind: "flight"`, editable) or "own way" (`kind: "self"`, editable
 *   + undo);
 * - `by: "party"`: another party member gave it for them (read-only, with "Change mine" to override).
 */
export type ArrivalSummary =
  | { by: "you"; kind: "flight"; text: string; byline: string }
  | { by: "you"; kind: "self"; text: string; byline: string }
  | { by: "party"; kind: "flight" | "self"; text: string; byline: null };

export function arrivalSummary(data: ArrivalResponse, timeZone: string, copy: ArrivalSummaryCopy): ArrivalSummary | null {
  const by = data.party.filledBy;
  if (!by || (!data.arrival && !data.selfArranged)) return null;
  const name = `${by.firstName} ${by.lastName}`;
  const selfId = data.members?.find((m) => m.you)?.guestId;
  const byline = by.updatedAt ? fillTemplate(copy.summaryBy, { name, when: formatSavedAt(by.updatedAt, timeZone) }) : fillTemplate(copy.summaryByNoDate, { name });
  if (selfId && by.guestId !== selfId) {
    return data.arrival
      ? { by: "party", kind: "flight", text: fillTemplate(copy.partyDone, { name, flight: formatArrival(data.arrival, timeZone) }), byline: null }
      : { by: "party", kind: "self", text: fillTemplate(copy.partyDoneSelf, { name }), byline: null };
  }
  if (data.arrival) return { by: "you", kind: "flight", text: formatArrival(data.arrival, timeZone), byline };
  return { by: "you", kind: "self", text: copy.selfArranged, byline };
}

// ---------------------------------------------------------------------------------------------------------------
// Admin notification ("arrival-update")

/** A guest's own arrival answer, for comparing before/after a save. */
export type ArrivalState = { kind: "none" } | { kind: "self" } | { kind: "flight"; flightNumber: string; arrivalAt: string };

export function arrivalStateOf(r: Pick<ArrivalResponse, "arrival" | "selfArranged">): ArrivalState {
  if (r.arrival) return { kind: "flight", flightNumber: r.arrival.flightNumber, arrivalAt: new Date(r.arrival.arrivalAt).toISOString() };
  return r.selfArranged ? { kind: "self" } : { kind: "none" };
}

export function sameArrivalState(a: ArrivalState, b: ArrivalState): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "flight" || (b.kind === "flight" && a.flightNumber === b.flightNumber && a.arrivalAt === b.arrivalAt);
}

export interface ArrivalNoticeCopy {
  /** "Arrival: {guest}" */
  adminNoticeTitle: string;
  /** "party of {size}" */
  adminNoticePartyOf: string;
  /** First flight: "{flight}, {when}" */
  adminNoticeFlight: string;
  /** Changed flight: "Changed to {flight}, {when} (was {previous})" */
  adminNoticeFlightChanged: string;
  /** "Will make their own way to the venue" */
  adminNoticeSelf: string;
  /** "Cleared their arrival details" (e.g. undid "own way") */
  adminNoticeCleared: string;
  /** How a previous "own way" reads in {previous}: "making their own way" */
  adminNoticePreviousSelf: string;
}

/** "Tue 8 Dec 3:35 AM IST" (landing time in the wedding zone, compact for a phone notification). */
export function formatNoticeTime(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(d).replace(/,/g, "");
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(d);
  return `${day} ${time} ${tzAbbreviation(iso, timeZone)}`;
}

/** "Priya Sharma (The Sharma family, party of 4)"; parts that aren't known are left out. */
export function noticeGuestLabel(
  g: { firstName: string; lastName: string; partyName: string | null; partySize: number | null },
  copy: Pick<ArrivalNoticeCopy, "adminNoticePartyOf">,
): string {
  const party = (g.partyName ?? "").trim().replace(/\s+/g, " ");
  const parts = [party, g.partySize ? fillTemplate(copy.adminNoticePartyOf, { size: String(g.partySize) }) : ""].filter(Boolean);
  const name = `${g.firstName} ${g.lastName}`.trim();
  return parts.length ? `${name} (${parts.join(", ")})` : name;
}

/**
 * Title + body of the admins' "arrival-update" notification for a guest's change from `before` to `after`, or null
 * when nothing changed (a no-op save notifies nobody).
 */
export function arrivalNotice(input: {
  guest: { firstName: string; lastName: string; partyName: string | null; partySize: number | null };
  before: ArrivalState;
  after: ArrivalState;
  timeZone: string;
  copy: ArrivalNoticeCopy;
}): { title: string; body: string } | null {
  const { before, after, timeZone, copy } = input;
  if (sameArrivalState(before, after)) return null;
  const title = fillTemplate(copy.adminNoticeTitle, { guest: noticeGuestLabel(input.guest, copy) });
  const flight = (s: Extract<ArrivalState, { kind: "flight" }>) => ({ flight: s.flightNumber, when: formatNoticeTime(s.arrivalAt, timeZone) });
  let body: string;
  if (after.kind === "flight") {
    if (before.kind === "none") body = fillTemplate(copy.adminNoticeFlight, flight(after));
    else {
      const previous = before.kind === "self" ? copy.adminNoticePreviousSelf : `${before.flightNumber}, ${formatNoticeTime(before.arrivalAt, timeZone)}`;
      body = fillTemplate(copy.adminNoticeFlightChanged, { ...flight(after), previous });
    }
  } else if (after.kind === "self") body = copy.adminNoticeSelf;
  else body = copy.adminNoticeCleared;
  return { title, body };
}

export interface MemberNoticeCopy {
  memberNoticeTitle: string;
  memberNoticeFlight: string;
  memberNoticeFlightChanged: string;
  memberNoticeSelf: string;
  memberNoticeCleared: string;
}

/**
 * What a party member is told when `actorName` gave or changed their arrival answer (`before` → `after`), or null
 * when nothing changed. Pure (unit-tested); sent by notifyMembersOfArrivalChange in src/server/arrival-notify.ts.
 */
export function memberArrivalNotice(input: {
  actorName: string;
  before: ArrivalState;
  after: ArrivalState;
  timeZone: string;
  copy: MemberNoticeCopy;
}): { title: string; body: string } | null {
  const { actorName, before, after, timeZone, copy } = input;
  if (sameArrivalState(before, after)) return null;
  const vars = { name: actorName };
  let body: string;
  if (after.kind === "flight") {
    const flight = formatArrival(after, timeZone);
    body = fillTemplate(before.kind === "flight" ? copy.memberNoticeFlightChanged : copy.memberNoticeFlight, { ...vars, flight });
  } else if (after.kind === "self") body = fillTemplate(copy.memberNoticeSelf, vars);
  else body = fillTemplate(copy.memberNoticeCleared, vars);
  return { title: copy.memberNoticeTitle, body };
}
