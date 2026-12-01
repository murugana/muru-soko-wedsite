/** Browser-side helpers for Web Push / PWA install. Pure where possible (navigator passed in). */

/** Decodes a base64url VAPID public key into the Uint8Array pushManager.subscribe expects. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

interface NavLike {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

/** iPhone / iPad (incl. iPadOS that reports itself as a Mac). */
export function isIos(nav: NavLike): boolean {
  if (/iPad|iPhone|iPod/.test(nav.userAgent)) return true;
  return nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1;
}

/** Running as an installed PWA (Home Screen). */
export function isStandalone(nav: NavLike, matchMedia?: (q: string) => { matches: boolean }): boolean {
  if (nav.standalone) return true;
  try {
    return Boolean(matchMedia?.("(display-mode: standalone)").matches);
  } catch {
    return false;
  }
}

export type PushSupport = "supported" | "ios-needs-install" | "unsupported";

export function detectPushSupport(win: {
  navigator: NavLike & { serviceWorker?: unknown };
  PushManager?: unknown;
  Notification?: unknown;
  matchMedia?: (q: string) => { matches: boolean };
}): PushSupport {
  const nav = win.navigator;
  const hasApis = "serviceWorker" in nav && Boolean(nav.serviceWorker) && Boolean(win.PushManager) && Boolean(win.Notification);
  if (isIos(nav) && !isStandalone(nav, win.matchMedia?.bind(win))) return "ios-needs-install";
  return hasApis ? "supported" : "unsupported";
}
