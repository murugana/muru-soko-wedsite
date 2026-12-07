"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { UiCopy } from "@/lib/content";
import { usePushSetup } from "./EnableNotifications";
import { BellIcon } from "./ornaments";

const DISMISS_KEY = "notify-banner-dismissed";

/** Logging in brings the banner back (called by the login form). */
export function resetNotifyBanner() {
  try {
    sessionStorage.removeItem(DISMISS_KEY);
  } catch {
    // Nothing stored.
  }
}
/** Pages that already ask (the welcome step, the Notifications page's own card). */
const HIDDEN_ON = ["/welcome", "/notifications"];

function readDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * "Turn on notifications" banner under the header on every guest page, while this device doesn't have them on
 * (decided in the browser, so pages stay static). "Turn on" asks right here; on iPhone before "Add to Home Screen" it
 * links to the steps; when blocked it says how to allow them. "Not now" hides it until the site is next opened
 * (sessionStorage: a new visit, an app launch or logging in again brings it back). Copy: content/ui.json → notifyBanner.
 */
export function NotifyBanner({ copy }: { copy: UiCopy["notifyBanner"] }) {
  const pathname = usePathname();
  const { state, error, enable } = usePushSetup();
  const [dismissed, setDismissed] = useState(true); // until read in the browser, so nothing flashes
  const [justEnabled, setJustEnabled] = useState(false);
  useEffect(() => setDismissed(readDismissed()), []);
  useEffect(() => {
    if (state !== "working") return;
    setJustEnabled(true);
  }, [state]);
  useEffect(() => {
    if (state !== "enabled" || !justEnabled) return;
    const t = setTimeout(() => setJustEnabled(false), 4000);
    return () => clearTimeout(t);
  }, [state, justEnabled]);

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Private mode: it just comes back on the next page.
    }
  };

  if (dismissed || HIDDEN_ON.includes(pathname)) return null;
  if (state === "loading" || state === "unsupported") return null;
  if (state === "enabled" && !justEnabled) return null;

  let text: string;
  let action: React.ReactNode = null;
  if (state === "enabled") {
    text = copy.enabled;
  } else if (state === "ios-needs-install") {
    text = copy.ios;
    action = (
      <Link href="/notifications" className="btn btn-gold btn-sm">
        {copy.iosHow}
      </Link>
    );
  } else if (state === "blocked") {
    text = copy.blocked;
  } else {
    text = error ?? copy.text;
    action = (
      <button type="button" className="btn btn-gold btn-sm" onClick={enable} disabled={state === "working"}>
        {state === "working" ? copy.enabling : copy.enable}
      </button>
    );
  }

  return (
    <aside data-testid="notify-banner" data-state={state} aria-label="Notifications" className="border-b border-[var(--line-soft)] bg-paper">
      <div
        className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6"
        style={{ paddingLeft: "max(1rem, var(--safe-left))", paddingRight: "max(1rem, var(--safe-right))" }}
      >
        <p className="flex min-w-0 flex-1 basis-60 items-start gap-2 text-sm" role={state === "enabled" ? "status" : undefined}>
          <BellIcon className="mt-0.5 h-4 w-4 shrink-0 text-gold-deep" />
          <span>{text}</span>
        </p>
        {state === "enabled" ? null : (
          <div className="flex items-center gap-2">
            {action}
            <button type="button" className="btn btn-ghost btn-sm" onClick={dismiss}>
              {copy.notNow}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
