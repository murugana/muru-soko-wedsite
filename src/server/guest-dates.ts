/** The guest's own date line (header / home page). See guestDatesDisplay in src/lib/events.ts and src/lib/site-dates.ts. */
import { getSite } from "@/lib/content";
import { guestDatesDisplay } from "@/lib/events";
import { DATES_COOKIE, datesCookieValue } from "@/lib/site-dates";
import type { GuestProfile, WeddingEvent } from "@/lib/types";
import { ADMIN_TEST_AUDIENCE, DATE_EXTENDING_INVITATIONS } from "@/lib/invitations";
import { SESSION_MAX_AGE_SECONDS } from "./session-token";
import { listEventsForGuest } from "./services";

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

export async function datesDisplayForGuest(guest: GuestProfile): Promise<string> {
  return datesDisplayFor(await listEventsForGuest(guest));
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
