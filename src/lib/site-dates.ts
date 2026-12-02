/**
 * UI-only "which days are my celebrations" hint for the static header (pure; safe in the browser and the proxy).
 *
 * The header lives in the shared layout, which is pre-built and can't read the session. Guests invited to an
 * invite-only event outside the wedding dates (the Dec 8 Mehendi) should still see their own range there, so:
 * - the server computes the guest's date line (guestDatesDisplay in src/lib/events.ts) and stores it in the
 *   non-HttpOnly `ms_dates` cookie at login; the (dynamic) home page re-syncs it on every visit, so admin
 *   changes to invitations/events show up; logout and the proxy (no valid session) clear it;
 * - the header's <SiteDates> shows the cookie's text, falling back to content/site.json `dates.display`.
 * Display only — never used for authorization or to decide what data a guest gets.
 */

export const DATES_COOKIE = "ms_dates";
/** Fired on window when the home page updates the cookie, so a mounted header re-reads it. */
export const DATES_CHANGE_EVENT = "ms-dates-change";
const MAX_LENGTH = 80;

/** Display text from a `document.cookie`-style string; null when absent or unusable. */
export function readDatesCookie(cookieHeader: string): string | null {
  const m = cookieHeader.match(/(?:^|;\s*)ms_dates=([^;]*)/);
  if (!m) return null;
  let value: string;
  try {
    value = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  value = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return value && value.length <= MAX_LENGTH ? value : null;
}

/** Encoded cookie value for a display string. */
export function datesCookieValue(display: string): string {
  return encodeURIComponent(display.slice(0, MAX_LENGTH));
}

/**
 * Runs while the server HTML is parsed (before first paint and before hydration): puts the cookie's text into
 * the header element, so returning guests never see the default range flash. Kept in sync with readDatesCookie.
 */
export function inlineDatesScript(elementId: string): string {
  return `(function(){try{var m=document.cookie.match(/(?:^|;\\s*)${DATES_COOKIE}=([^;]*)/);if(!m)return;var v=decodeURIComponent(m[1]).replace(/[\\u0000-\\u001f\\u007f]/g,"").trim();var el=document.getElementById(${JSON.stringify(elementId)});if(el&&v&&v.length<=${MAX_LENGTH})el.textContent=v;}catch(e){}})();`;
}
