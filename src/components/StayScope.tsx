"use client";

import { useEffect, useSyncExternalStore } from "react";
import { inlineStayScript, readStayCookie, STAY_CHANGE_EVENT, STAY_COOKIE, type StayHint } from "@/lib/stay";

const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

function subscribe(onChange: () => void) {
  window.addEventListener(STAY_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(STAY_CHANGE_EVENT, onChange);
}
const readCookie = () => readStayCookie(document.cookie);
const noSubscribe = () => () => {};

/**
 * Wrapper on the transport section of the static /travel page that carries the guest's stay hint as `data-stay` (see src/lib/stay.ts);
 * CSS in globals.css (`.stay-note`, `.stay-hide-resort`) shows the matching variant. The server renders no
 * attribute (= the default page). A tiny inline script sets it before first paint on full page loads; it is only
 * rendered for the server HTML / hydration pass (React never executes scripts it creates on the client), where the
 * attribute it set is left alone (suppressHydrationWarning) until the client value takes over. `display: contents`,
 * so the wrapper doesn't change the page layout.
 */
export function StayScope({ children }: { children: React.ReactNode }) {
  const fromCookie = useSyncExternalStore(subscribe, readCookie, () => null);
  const serverOrHydrating = useSyncExternalStore(noSubscribe, () => false, () => true);
  return (
    <div className="contents" data-testid="stay-scope" data-stay={fromCookie ?? undefined} suppressHydrationWarning>
      {serverOrHydrating ? <script dangerouslySetInnerHTML={{ __html: inlineStayScript() }} /> : null}
      {children}
    </div>
  );
}

/**
 * Rendered by the (dynamic) home page with the hint computed on the server: refreshes the cookie when it differs
 * (admin changed the guest's hotel or the events, or a session from before this cookie existed). Renders nothing.
 */
export function SyncStay({ hint }: { hint: StayHint | null }) {
  useEffect(() => {
    if (readStayCookie(document.cookie) === hint) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = hint
      ? `${STAY_COOKIE}=${hint}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`
      : `${STAY_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    window.dispatchEvent(new Event(STAY_CHANGE_EVENT));
  }, [hint]);
  return null;
}
