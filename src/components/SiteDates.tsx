"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  DATES_CHANGE_EVENT,
  DATES_COOKIE,
  datesCookieValue,
  inlineDatesScript,
  readDatesCookie,
} from "@/lib/site-dates";

const ELEMENT_ID = "site-dates";
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

function subscribe(onChange: () => void) {
  window.addEventListener(DATES_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(DATES_CHANGE_EVENT, onChange);
}
const readCookie = () => readDatesCookie(document.cookie);
const noSubscribe = () => () => {};

/**
 * The header's date range for the signed-in guest (see src/lib/site-dates.ts). Renders `fallback`
 * (content/site.json) on the server; the browser shows the guest's own range from the UI-only cookie.
 * A tiny inline script fixes the text before first paint on full page loads; it is only rendered for the
 * server HTML / hydration pass (React never executes scripts it creates on the client).
 */
export function SiteDates({ fallback, className }: { fallback: string; className?: string }) {
  const fromCookie = useSyncExternalStore(subscribe, readCookie, () => null);
  const serverOrHydrating = useSyncExternalStore(noSubscribe, () => false, () => true);
  // The key swaps once hydration is done: the inline script may have changed the server text behind React's back,
  // and React only patches text it believes changed (e.g. a cookie that now equals the fallback would never be
  // written). A fresh span renders exactly the current value; same text, so nothing visibly changes.
  return (
    <>
      <span
        key={serverOrHydrating ? "ssr" : "client"}
        id={ELEMENT_ID}
        data-testid="site-dates"
        className={className}
        suppressHydrationWarning
      >
        {fromCookie ?? fallback}
      </span>
      {serverOrHydrating ? <script dangerouslySetInnerHTML={{ __html: inlineDatesScript(ELEMENT_ID) }} /> : null}
    </>
  );
}

/**
 * Rendered by the (dynamic) home page with the guest's date line computed on the server: refreshes the cookie
 * when it differs (invitations or events changed since login, or a session from before this cookie existed) and
 * tells the header to re-read it. Renders nothing.
 */
export function SyncSiteDates({ display }: { display: string }) {
  useEffect(() => {
    if (readDatesCookie(document.cookie) === display) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${DATES_COOKIE}=${datesCookieValue(display)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    window.dispatchEvent(new Event(DATES_CHANGE_EVENT));
  }, [display]);
  return null;
}
