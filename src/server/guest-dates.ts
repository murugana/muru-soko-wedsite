/**
 * UI hints for the pre-built pages: the guest's own date line (header / home page; see guestDatesDisplay in
 * src/lib/events.ts and src/lib/site-dates.ts) and where they stay (/travel#transport; see src/lib/stay.ts).
 */
import { getSite } from "@/lib/content";
import { guestDatesDisplay } from "@/lib/events";
import { DATES_COOKIE, datesCookieValue } from "@/lib/site-dates";
import { STAY_COOKIE, stayHintFor, type StayHint } from "@/lib/stay";
import type { GuestProfile, WeddingEvent } from "@/lib/types";
import { ADMIN_TEST_AUDIENCE, DATE_EXTENDING_INVITATIONS } from "@/lib/invitations";
import { SESSION_MAX_AGE_SECONDS } from "./session-token";

/** Admin "Test" tab events (private audience, scheduled around "now") never widen anyone's dates. */
const isTestEvent = (e: Pick<WeddingEvent, "audience">) => e.audience.includes(ADMIN_TEST_AUDIENCE);

/** Date line from events the guest can see (as listed by listEventsForGuest). */
export async function datesDisplayFor(events: readonly WeddingEvent[]): Promise<string> {
  const site = await getSite();
  return guestDatesDisplay(
    events.filter((e) => !isTestEvent(e)),
    site.dates,
    site.timezone,
    DATE_EXTENDING_INVITATIONS,
  );
}

/** UI-only cookie with the guest's date line (not HttpOnly: the static header reads it). Never used for authorization. */
export function datesCookieHeader(display: string, opts: { secure: boolean }): string {
  const parts = [`${DATES_COOKIE}=${datesCookieValue(display)}`, "Path=/", "SameSite=Lax", `Max-Age=${SESSION_MAX_AGE_SECONDS}`];
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearDatesCookieHeader(opts: { secure: boolean }): string {
  const parts = [`${DATES_COOKIE}=`, "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Where the guest stays, from the events they can see (as listed by listEventsForGuest; test events ignored). */
export function stayHintForEvents(guest: Pick<GuestProfile, "accommodation">, events: readonly WeddingEvent[]): StayHint | null {
  return stayHintFor(guest, events.filter((e) => !isTestEvent(e)));
}

/** UI-only cookie with the guest's stay hint (not HttpOnly: static /travel reads it); `null` clears it. */
export function stayCookieHeader(hint: StayHint | null, opts: { secure: boolean }): string {
  const parts = hint
    ? [`${STAY_COOKIE}=${hint}`, "Path=/", "SameSite=Lax", `Max-Age=${SESSION_MAX_AGE_SECONDS}`]
    : [`${STAY_COOKIE}=`, "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}
