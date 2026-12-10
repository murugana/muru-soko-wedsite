"use client";

import { HUNT_COOKIE } from "@/lib/hunt";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MenuLink {
  href: string;
  label: string;
  summary?: string;
}

/**
 * The diamond bullet beside a menu item. While that link's page is loading it pulses gold, so a tap
 * always gets visible feedback (dynamic pages can take a moment to render on the server).
 * Must be rendered inside the <Link>. Fixed size: no layout shift.
 */
function MenuBullet({ current }: { current: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <span
      data-pending={pending ? "true" : undefined}
      className={`h-1.5 w-1.5 rotate-45 transition-colors ${
        pending ? "animate-pulse bg-gold" : current ? "bg-gold" : "bg-[var(--line)] group-hover:bg-gold"
      }`}
      aria-hidden="true"
    />
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/** Burger button + accessible slide-in navigation panel (focus trap, Esc to close). */
export function Menu({
  links,
  isAdmin: isAdminProp,
  coupleNames,
  footer,
  huntLink,
}: {
  links: MenuLink[];
  /** Shown only once this browser has started the treasure hunt (UI-only `ms_hunt` cookie). */
  huntLink?: MenuLink;
  /** Omit to derive it in the browser from the UI-only `ms_role` cookie (set by the proxy). */
  isAdmin?: boolean;
  coupleNames: string;
  footer?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [isAdminFromCookie, setIsAdminFromCookie] = useState(false);
  // "Treasure hunt" only once they've found the starting code (UI-only `ms_hunt` cookie, set by POST /api/hunt/scan).
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    setPlaying(new RegExp(`(?:^|;\\s*)${HUNT_COOKIE}=1(?:;|$)`).test(document.cookie));
    if (isAdminProp !== undefined) return;
    setIsAdminFromCookie(/(?:^|;\s*)ms_role=(?:admin|manager|viewer)(?:;|$)/.test(document.cookie));
  }, [isAdminProp, open]);
  const isAdmin = isAdminProp ?? isAdminFromCookie;
  const [loggingOut, setLoggingOut] = useState(false);
  // Who is logged in (and who they are viewing the site as), fetched when the menu opens — the layout stays static.
  const [viewer, setViewer] = useState<{ loggedIn: string | null; viewingAs: string | null } | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!cancelled && body?.viewer) setViewer(body.viewer);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  // Close when navigating.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close]);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Even if the request fails, send them to the login screen.
    }
    // Drop cached personalised pages so the next person on a shared phone can't see them offline.
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith("ms-pages-")).map((k) => caches.delete(k)));
      }
    } catch {
      // Cache API unavailable (private mode etc.) — nothing to clear.
    }
    router.replace("/login");
    router.refresh();
  }

  const allLinks: MenuLink[] = [
    { href: "/", label: "Schedule" },
    ...links,
    ...(playing && huntLink ? [huntLink] : []),
    { href: "/notifications", label: "Notifications" },
    ...(isAdmin ? [{ href: "/admin", label: "Admin" }] : []),
  ];

  const panel = open ? (
    <div className="fixed inset-0 z-50">
      <div className="anim-fade absolute inset-0 bg-[rgba(43,38,34,0.38)] backdrop-blur-[2px]" onClick={close} aria-hidden="true" />
      <div
        ref={panelRef}
        id="site-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        data-testid="menu-panel"
        className="anim-slide-in absolute inset-y-0 right-0 flex w-[min(24rem,88vw)] flex-col overflow-y-auto bg-paper shadow-[-20px_0_50px_-30px_rgba(60,40,10,0.6)]"
        style={{
          paddingTop: "calc(var(--safe-top) + 0.75rem)",
          paddingBottom: "calc(var(--safe-bottom) + 1.5rem)",
          paddingRight: "var(--safe-right)",
        }}
      >
        <div className="flex items-center justify-between px-6">
          <span className="script text-3xl text-gold">{coupleNames}</span>
          <button
            type="button"
            onClick={close}
            className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-soft hover:text-ink"
            aria-label="Close menu"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="mx-6 mt-3 h-px bg-[var(--line)]" />
        <nav aria-label="Main" className="mt-2 flex-1 px-3">
          <ul>
            {allLinks.map((l) => {
              const current = l.href === "/" ? pathname === "/" : pathname?.startsWith(l.href);
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    // Keep the menu open until the new page is ready (it closes on pathname change), so the
                    // pending bullet is visible. Tapping the page you're already on just closes the menu.
                    onClick={() => {
                      if (l.href === pathname) setOpen(false);
                    }}
                    aria-current={current ? "page" : undefined}
                    className={`group flex min-h-12 flex-col justify-center rounded-sm px-3 py-2.5 no-underline transition-colors hover:bg-[rgba(154,110,42,0.08)] ${
                      current ? "text-gold-deep" : "text-ink"
                    }`}
                  >
                    <span className="flex items-center gap-3 text-[1.35rem] leading-tight">
                      <MenuBullet current={Boolean(current)} />
                      {l.label}
                    </span>
                    {l.summary ? <span className="pl-[1.125rem] text-sm text-ink-soft italic">{l.summary}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {footer ? <div className="mt-4 px-6">{footer}</div> : null}
        <div className="mt-6 px-6">
          {viewer?.loggedIn ? (
            <p className="mb-1 text-center text-sm text-ink-soft" data-testid="menu-logged-in">
              {viewer.loggedIn}
            </p>
          ) : null}
          {viewer?.viewingAs ? (
            <p className="mb-1 text-center text-sm">
              {/* Jumps to the "View as guest" panel at the bottom of this page (admins only). */}
              <a href="#view-as" onClick={() => setOpen(false)} className="text-gold-deep underline" data-testid="menu-viewing-as">
                {viewer.viewingAs}
              </a>
            </p>
          ) : null}
          <button type="button" onClick={logout} disabled={loggingOut} className="btn btn-outline mt-3 w-full">
            {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid="menu-button"
        aria-expanded={open}
        aria-controls="site-menu"
        aria-label="Menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-[rgba(154,110,42,0.1)]"
      >
        <svg viewBox="0 0 28 20" className="h-5 w-7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
          <path d="M2 3h24M6 10h16M2 17h24" />
        </svg>
      </button>
      {panel && typeof document !== "undefined" ? createPortal(panel, document.body) : null}
    </>
  );
}
