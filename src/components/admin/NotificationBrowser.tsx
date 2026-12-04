"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ADMIN_KIND_LABEL, NOTIFICATION_KINDS, addressedTo, mergeNotifications, notificationQueryString } from "@/lib/notification-feed";
import { INVITATIONS, type Invitation } from "@/lib/invitations";
import { formatDateTimeShort } from "@/lib/time";
import type { AdminNotification, AdminNotificationPage, BroadcastNotification, NotificationKind, NotificationPage } from "@/lib/types";

export interface PickerGuest {
  id: string;
  firstName: string;
  lastName: string;
  partyName: string | null;
  role: "guest" | "manager" | "admin";
}

type View = "all" | "mine";
type Item = BroadcastNotification & Partial<Pick<AdminNotification, "recipientGuestIds" | "recipientNames">>;

const MAX_MATCHES = 8;

const fullName = (g: Pick<PickerGuest, "firstName" | "lastName">) => `${g.firstName} ${g.lastName}`.trim();

/** Guests whose name / party contains every word of the search (case-insensitive). */
export function matchGuests(guests: readonly PickerGuest[], search: string, max = MAX_MATCHES): PickerGuest[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return guests
    .filter((g) => {
      const hay = `${g.firstName} ${g.lastName} ${g.partyName ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .slice(0, max);
}

/**
 * Admin → Notify → "Notifications": two views.
 * - **All notifications**: every stored notification, newest first, with who it was addressed to and how many guests'
 *   phones got it; filter by kind and by guest (searchable picker over the cached guest list) — the guest filter shows
 *   exactly what that guest's inbox shows (`GET /api/admin/notifications?guestId=…`).
 * - **My notifications**: the logged-in admin's own inbox (`GET /api/me/notifications`).
 * "Show older" pages back with the cursor of the last page. The unfiltered first pages come from the server render.
 */
export function NotificationBrowser({
  initialAll,
  initialMine,
  guests,
  timeZone,
  invitations = INVITATIONS,
}: {
  initialAll: AdminNotificationPage;
  initialMine: NotificationPage;
  guests: PickerGuest[];
  timeZone: string;
  invitations?: readonly Invitation[];
}) {
  const [view, setView] = useState<View>("all");
  const [guest, setGuest] = useState<PickerGuest | null>(null);
  const [kind, setKind] = useState<NotificationKind | "">("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Item[]>(initialAll.notifications);
  const [cursor, setCursor] = useState<string | null>(initialAll.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const seq = useRef(0);
  const loadedOlder = useRef(false);

  const unfiltered = view === "mine" || (!guest && !kind);
  const initialFor = (v: View): NotificationPage | AdminNotificationPage => (v === "mine" ? initialMine : initialAll);

  // A new server render (after sending, or on focus) brings fresh first pages; merge into an unfiltered view.
  const lastInitial = useRef({ initialAll, initialMine });
  useEffect(() => {
    const prev = lastInitial.current;
    lastInitial.current = { initialAll, initialMine };
    if (!unfiltered) return;
    const fresh = view === "mine" ? initialMine : initialAll;
    if (fresh === (view === "mine" ? prev.initialMine : prev.initialAll)) return;
    setItems((cur) => mergeNotifications<Item>(cur, fresh.notifications));
    if (!loadedOlder.current) setCursor(fresh.nextCursor);
  }, [initialAll, initialMine, unfiltered, view]);

  async function load(next: { view: View; guest: PickerGuest | null; kind: NotificationKind | ""; before?: string | null }) {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const url =
        next.view === "mine"
          ? `/api/me/notifications${notificationQueryString({ before: next.before })}`
          : `/api/admin/notifications${notificationQueryString({ guestId: next.guest?.id, kind: next.kind, before: next.before })}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as NotificationPage | AdminNotificationPage;
      if (id !== seq.current) return; // a newer request superseded this one
      setItems((cur) => (next.before ? mergeNotifications<Item>(cur, page.notifications) : page.notifications));
      setCursor(page.nextCursor);
      if (next.before) loadedOlder.current = true;
    } catch {
      if (id === seq.current) setError("Couldn’t load notifications — please try again.");
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }

  /** Switch view / filters: the unfiltered first pages are already here; anything else is fetched. */
  function apply(next: { view: View; guest: PickerGuest | null; kind: NotificationKind | "" }) {
    setView(next.view);
    setGuest(next.guest);
    setKind(next.kind);
    loadedOlder.current = false;
    if (next.view === "mine" || (!next.guest && !next.kind)) {
      seq.current++; // drop any request in flight
      setLoading(false);
      setError(null);
      const page = initialFor(next.view);
      setItems(page.notifications);
      setCursor(page.nextCursor);
      return;
    }
    setItems([]);
    setCursor(null);
    void load(next);
  }

  const matches = useMemo(() => matchGuests(guests, search), [guests, search]);
  const emptyText =
    view === "mine" ? "Nothing in your inbox yet." : guest ? `${fullName(guest)} hasn’t been sent anything${kind ? " of this kind" : ""} yet.` : kind ? "None of this kind yet." : "Nothing sent yet.";

  return (
    <div className="grid gap-4" data-testid="admin-notifications" data-view={view} data-hydrated={hydrated ? "true" : undefined}>
      <div role="group" aria-label="Which notifications" className="flex flex-wrap gap-2">
        {(["all", "mine"] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={`btn btn-sm ${view === v ? "btn-gold" : "btn-outline"}`}
            aria-pressed={view === v}
            onClick={() => apply({ view: v, guest: v === "all" ? guest : null, kind: v === "all" ? kind : "" })}
          >
            {v === "all" ? "All notifications" : "My notifications"}
          </button>
        ))}
      </div>

      {view === "all" ? (
        <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5" data-testid="admin-notification-filters">
          <div className="grid content-start gap-2">
            {guest ? (
              <div className="grid gap-1" data-testid="admin-notification-guest" data-guest-id={guest.id}>
                <span className="label">Guest</span>
                <p className="text-sm">
                  What <strong>{fullName(guest)}</strong> can see{guest.partyName ? ` (${guest.partyName})` : ""}
                </p>
                <button type="button" className="btn btn-ghost btn-sm justify-self-start" onClick={() => apply({ view, guest: null, kind })}>
                  Clear guest filter
                </button>
              </div>
            ) : (
              <label className="field">
                <span>Filter by guest</span>
                <input
                  type="search"
                  className="input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Type a name or party"
                  autoComplete="off"
                />
              </label>
            )}
            {!guest && search.trim() ? (
              matches.length ? (
                <ul aria-label="Matching guests" className="grid gap-1">
                  {matches.map((g) => (
                    <li key={g.id}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm w-full justify-start text-left"
                        aria-label={`Show notifications for ${fullName(g)}`}
                        onClick={() => {
                          setSearch("");
                          apply({ view, guest: g, kind });
                        }}
                      >
                        {fullName(g)}
                        {g.partyName ? <span className="text-ink-soft"> · {g.partyName}</span> : null}
                        {g.role !== "guest" ? <span className="text-ink-soft"> · {g.role}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-soft italic">No guest matches “{search.trim()}”.</p>
              )
            ) : null}
          </div>
          <label className="field content-start">
            <span>Kind</span>
            <select className="input" value={kind} onChange={(e) => apply({ view, guest, kind: e.target.value as NotificationKind | "" })}>
              <option value="">All kinds</option>
              {NOTIFICATION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {ADMIN_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <p className="text-sm text-ink-soft">Exactly what your own inbox (/notifications) shows.</p>
      )}

      <ul className="card divide-y divide-[var(--line-soft)]" aria-label="Notifications" aria-busy={loading} data-testid="admin-notification-list" data-count={items.length}>
        {items.length === 0 && !loading ? <li className="p-5 text-ink-soft italic">{emptyText}</li> : null}
        {items.map((n) => (
          <li key={n.id} className="p-4 sm:p-5" data-testid="admin-notification" data-kind={n.kind} data-notification-id={n.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="chip">{ADMIN_KIND_LABEL[n.kind]}</span>
              <span className="text-sm text-ink-soft tabular-nums">
                <time dateTime={n.sentAt}>{formatDateTimeShort(n.sentAt, timeZone)} IST</time> · pushed to {n.recipients} guest{n.recipients === 1 ? "" : "s"}
              </span>
            </div>
            <p className="mt-2 text-lg">{n.title}</p>
            <p className="text-ink-soft">{n.body}</p>
            {n.recipientGuestIds ? (
              <p className="text-sm text-ink-soft" data-testid="admin-notification-to">
                {addressedTo({ kind: n.kind, audience: n.audience, recipientGuestIds: n.recipientGuestIds, recipientNames: n.recipientNames ?? [] }, invitations)}
              </p>
            ) : null}
            {n.url ? <p className="text-sm text-ink-soft">{n.url}</p> : null}
          </li>
        ))}
        {loading && items.length === 0 ? <li className="p-5 text-ink-soft italic">Loading…</li> : null}
      </ul>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {cursor ? (
        <button
          type="button"
          className="btn btn-outline btn-sm justify-self-center"
          disabled={loading || !hydrated}
          onClick={() => void load({ view, guest, kind, before: cursor })}
          data-testid="admin-notifications-older"
        >
          {loading ? "Loading…" : "Show older"}
        </button>
      ) : null}
    </div>
  );
}
