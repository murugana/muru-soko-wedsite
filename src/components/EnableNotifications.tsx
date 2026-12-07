"use client";

import { useCallback, useEffect, useState } from "react";
import { detectPushSupport, urlBase64ToUint8Array } from "@/lib/push";
import { BellIcon, PlusSquareIcon, ShareIcon } from "./ornaments";

/** Fired when notifications are turned on, so every usePushSetup on the page (card, banner) shows it. */
const ENABLED_EVENT = "push-enabled";

export type NotifyState =
  | "loading"
  | "unsupported"
  | "ios-needs-install"
  | "default"
  | "working"
  | "enabled"
  | "blocked"
  | "error";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

async function getVapidKey(): Promise<string | null> {
  const fromEnv = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (fromEnv) return fromEnv;
  const res = await fetch("/api/push/vapid-public-key");
  if (!res.ok) return null;
  const body = (await res.json()) as { key: string | null };
  return body.key ?? null;
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing) {
    await navigator.serviceWorker.register(process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1", {
      scope: "/",
    });
  }
  return navigator.serviceWorker.ready;
}

async function sendSubscription(sub: PushSubscription): Promise<void> {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
  if (!res.ok) throw new Error(`subscribe failed (${res.status})`);
}

/**
 * This device's notification state and the actions to turn them on. Shared by the "Notifications" card, the welcome
 * step and the banner (NotifyBanner), so they all behave the same. `enable` asks for permission ONLY on tap
 * (required on iOS), subscribes via pushManager and registers the subscription with the server.
 */
export function usePushSetup() {
  const [state, setState] = useState<NotifyState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    let cancelled = false;
    const support = detectPushSupport(window as unknown as Parameters<typeof detectPushSupport>[0]);
    if (support !== "supported") {
      setState(support);
    } else if (Notification.permission === "denied") {
      setState("blocked");
    } else if (Notification.permission === "granted") {
      navigator.serviceWorker
        .getRegistration("/")
        .then((reg) => reg?.pushManager.getSubscription())
        .then((sub) => {
          if (cancelled) return;
          if (sub) {
            setState("enabled");
            sendSubscription(sub).catch(() => {}); // keep the server in sync; harmless if it already has it
          } else setState("default");
        })
        .catch(() => !cancelled && setState("default"));
    } else {
      setState("default");
    }

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    const onEnabled = () => setState("enabled");
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener(ENABLED_EVENT, onEnabled);
    return () => {
      cancelled = true;
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener(ENABLED_EVENT, onEnabled);
    };
  }, []);

  const enable = useCallback(async () => {
    setError(null);
    setState("working");
    try {
      // Must be the first await so it stays inside the user gesture (iOS).
      const permission = await Notification.requestPermission();
      if (permission === "denied") return setState("blocked");
      if (permission !== "granted") return setState("default");
      const key = await getVapidKey();
      if (!key) throw new Error("Notifications aren't set up on the server yet.");
      const reg = await getRegistration();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) }));
      await sendSubscription(sub);
      setState("enabled");
      window.dispatchEvent(new Event(ENABLED_EVENT));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.");
      setState("error");
    }
  }, []);

  async function install() {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    setInstallEvent(null);
  }

  return { state, error, enable, installEvent, install };
}

/** iPhone: how to add the site to the Home Screen (needed before notifications can be turned on). */
export function IosInstallSteps() {
  return (
    <ol className="mt-2 space-y-1.5">
      <li className="flex items-center gap-2">
        <span className="label w-4 text-gold-deep">1</span> Tap <ShareIcon className="inline h-5 w-5 text-ocean-deep" aria-label="Share" /> <span className="italic">Share</span> in Safari
      </li>
      <li className="flex items-center gap-2">
        <span className="label w-4 text-gold-deep">2</span> Choose <PlusSquareIcon className="inline h-5 w-5 text-ocean-deep" /> <span className="italic">Add to Home Screen</span>
      </li>
      <li className="flex items-center gap-2">
        <span className="label w-4 text-gold-deep">3</span> Open it from your Home Screen and tap here again
      </li>
    </ol>
  );
}

/**
 * "Enable notifications" control (see usePushSetup). Also offers "Add to Home Screen" guidance on iOS Safari and an
 * install button on Android.
 */
export function EnableNotifications({ variant = "card" }: { variant?: "card" | "compact" }) {
  const { state, error, enable, installEvent, install } = usePushSetup();

  let body: React.ReactNode;
  switch (state) {
    case "loading":
      body = <p className="text-ink-soft">&nbsp;</p>;
      break;
    case "enabled":
      body = (
        <p className="flex items-center gap-2 text-ocean-deep" role="status">
          <span className="h-1.5 w-1.5 rotate-45 bg-ocean-deep" aria-hidden="true" /> Notifications are on for this device.
        </p>
      );
      break;
    case "blocked":
      body = (
        <p className="text-ink-soft" role="status">
          Notifications are blocked for this site. To turn them on, allow notifications in your browser or phone settings.
        </p>
      );
      break;
    case "unsupported":
      body = (
        <p className="text-ink-soft" role="status">
          This browser doesn&rsquo;t support notifications. We&rsquo;ll keep this page up to date — check back any time.
        </p>
      );
      break;
    case "ios-needs-install":
      body = (
        <div className="text-ink-soft" role="status">
          <p>To receive notifications on iPhone, add this site to your Home Screen first:</p>
          <IosInstallSteps />
        </div>
      );
      break;
    default:
      body = (
        <div className="flex flex-col gap-3">
          <p className="text-ink-soft">Get a gentle nudge before each event and hear about any schedule changes.</p>
          {error ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            <button type="button" className="btn btn-gold" onClick={enable} disabled={state === "working"}>
              <BellIcon className="h-4 w-4" />
              {state === "working" ? "Enabling…" : "Enable notifications"}
            </button>
          </div>
        </div>
      );
  }

  return (
    <div
      data-testid="enable-notifications"
      data-state={state}
      className={variant === "card" ? "card p-6 sm:p-7" : "border-t border-[var(--line-soft)] pt-4"}
    >
      <p className={`flex items-center gap-2 ${variant === "card" ? "eyebrow" : "label"}`}>
        <BellIcon className="h-4 w-4" /> Notifications
      </p>
      <div className={variant === "card" ? "mt-3" : "mt-2 text-base"}>{body}</div>
      {installEvent ? (
        <div className="mt-4">
          <button type="button" className="btn btn-outline btn-sm" onClick={install}>
            Install the app
          </button>
        </div>
      ) : null}
    </div>
  );
}
