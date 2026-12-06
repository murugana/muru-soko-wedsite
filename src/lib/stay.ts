/**
 * UI-only "where is this guest staying" hint for the transport section of the static /travel page (pure; safe in the browser and the proxy).
 *
 * /travel is pre-built and can't read the session. Guests staying at the resort should see, at the top, that the
 * celebrations are right there, so (same pattern as `ms_dates`, see src/lib/site-dates.ts):
 * - the server works out the hint (stayHintFor) and stores it in the non-HttpOnly `ms_stay` cookie at login; the
 *   (dynamic) home page re-syncs it on every visit, so admin edits (room / hotel / events) show up; logout and the
 *   proxy (no valid session) clear it;
 * - `<StayScope>` on /travel puts the value on a wrapper (`data-stay`), before first paint via a tiny inline
 *   script, and CSS in globals.css shows the matching variant. No cookie = the page as everyone else sees it.
 * Display only — never used for authorization or to decide what data a guest gets.
 *
 * Values:
 * - `resort`       staying at the resort and every event they can see is at the resort;
 * - `resort-away`  staying at the resort, but at least one of their events is elsewhere (e.g. the Reception);
 * - none           not staying at the resort (or unknown): shuttles + coordinator as before.
 */

export const STAY_COOKIE = "ms_stay";
/** Fired on window when the home page updates the cookie, so a mounted /travel re-reads it. */
export const STAY_CHANGE_EVENT = "ms-stay-change";
export const STAY_HINTS = ["resort", "resort-away"] as const;
export type StayHint = (typeof STAY_HINTS)[number];

/** The guest's hint from the events they can see (callers pass the guest's own, published events). */
export function stayHintFor(
  guest: { accommodation: { stayingOnProperty: boolean } },
  events: readonly { onProperty: boolean }[],
): StayHint | null {
  if (!guest.accommodation.stayingOnProperty) return null;
  return events.every((e) => e.onProperty) ? "resort" : "resort-away";
}

/** Hint from a `document.cookie`-style string; null when absent or not a known value. */
export function readStayCookie(cookieHeader: string): StayHint | null {
  const m = cookieHeader.match(/(?:^|;\s*)ms_stay=([^;]*)/);
  const value = m?.[1].trim();
  return (STAY_HINTS as readonly string[]).includes(value ?? "") ? (value as StayHint) : null;
}

/**
 * Runs while the server HTML is parsed (before first paint and before hydration): sets `data-stay` on the script's
 * parent (the `<StayScope>` wrapper), so a guest at the resort never sees the default variant flash.
 * Kept in sync with readStayCookie.
 */
export function inlineStayScript(): string {
  return `(function(){try{var s=document.currentScript,m=document.cookie.match(/(?:^|;\\s*)${STAY_COOKIE}=(resort|resort-away)(?:;|$)/);if(m&&s&&s.parentElement)s.parentElement.setAttribute("data-stay",m[1]);}catch(e){}})();`;
}
