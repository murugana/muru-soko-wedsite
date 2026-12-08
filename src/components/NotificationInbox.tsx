"use client";

import { useEffect, useRef, useState } from "react";
import { GUEST_KIND_LABEL, mergeNotifications, notificationQueryString } from "@/lib/notification-feed";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import type { BroadcastNotification, NotificationPage } from "@/lib/types";
import { LinkifiedText } from "./LinkifiedText";

/** One inbox entry (the /notifications look). */
function InboxItem({ n, timeZone }: { n: BroadcastNotification; timeZone: string }) {
  return (
    <li className="px-4 py-5" data-testid="inbox-item" data-notification-id={n.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`chip ${n.kind === "event-update" ? "chip-games" : ""}`}>{GUEST_KIND_LABEL[n.kind]}</span>
        <time dateTime={n.sentAt} className="text-sm text-ink-soft tabular-nums">
          {formatDateTimeShort(n.sentAt, timeZone)} {tzAbbreviation(n.sentAt, timeZone)}
        </time>
      </div>
      <h2 className="mt-2 text-xl">{n.title}</h2>
      <p className="mt-1 text-ink-soft">
        <LinkifiedText text={n.body} />
      </p>
      {n.url ? (
        <a href={n.url} className="link mt-2 inline-block text-sm">
          View details
        </a>
      ) : null}
    </li>
  );
}

/**
 * The guest's inbox: the first page comes from the server render; "Show older" appends the next page from
 * `GET /api/me/notifications?before=<cursor>` until there is nothing older. A refreshed first page (RefreshOnFocus)
 * is merged in, so older pages already loaded stay on screen.
 */
export function NotificationInbox({ initial, timeZone }: { initial: NotificationPage; timeZone: string }) {
  const [items, setItems] = useState(initial.notifications);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loadedOlder, setLoadedOlder] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  // A new server render (router.refresh) brings a fresh first page: merge it in, keep what was loaded below it.
  const first = useRef(initial);
  useEffect(() => {
    if (first.current === initial) return;
    first.current = initial;
    setItems((cur) => mergeNotifications(cur, initial.notifications));
    if (!loadedOlder) setCursor(initial.nextCursor);
  }, [initial, loadedOlder]);

  async function showOlder() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/me/notifications${notificationQueryString({ before: cursor })}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as NotificationPage;
      setItems((cur) => mergeNotifications(cur, page.notifications));
      setCursor(page.nextCursor);
      setLoadedOlder(true);
    } catch {
      setError("Couldn’t load older notifications — please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <ul className="divide-y divide-[var(--line-soft)]" data-testid="inbox-list" data-count={items.length}>
        {items.map((n) => (
          <InboxItem key={n.id} n={n} timeZone={timeZone} />
        ))}
      </ul>
      {cursor ? (
        <div className="flex flex-col items-center gap-2 px-4 pt-2 pb-4">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={showOlder}
            disabled={loading || !hydrated}
            data-testid="inbox-show-older"
            data-hydrated={hydrated ? "true" : undefined}
          >
            {loading ? "Loading…" : "Show older"}
          </button>
          {error ? (
            <p role="alert" className="error-text">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
