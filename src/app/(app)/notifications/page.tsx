import type { Metadata } from "next";
import { EnableNotifications } from "@/components/EnableNotifications";
import { BellIcon } from "@/components/ornaments";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getSite, getUi } from "@/lib/content";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import { requireGuest } from "@/lib/session";
import { listNotifications } from "@/server/services";

export const metadata: Metadata = { title: "Notifications" };

const KIND_LABEL = { broadcast: "From us", reminder: "Reminder", "event-update": "Schedule update", "arrival-reminder": "From us", "arrival-update": "Arrival update" } as const;

export default async function NotificationsPage() {
  const guest = await requireGuest();
  const [site, ui, notifications] = await Promise.all([getSite(), getUi(), listNotifications(50, guest)]);
  return (
    <>
      <PageHeader title="Notifications" summary={ui.notificationsIntro} />
      <PageBody>
        <EnableNotifications />
        <section aria-label="Inbox" className="card px-2 py-2 sm:px-4">
          {notifications.length === 0 ? (
            <p className="flex flex-col items-center gap-3 px-4 py-12 text-center text-ink-soft italic">
              <BellIcon className="h-7 w-7 text-gold" />
              Nothing yet — we&rsquo;ll post updates here.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--line-soft)]">
              {notifications.map((n) => (
                <li key={n.id} className="px-4 py-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`chip ${n.kind === "event-update" ? "chip-games" : ""}`}>{KIND_LABEL[n.kind]}</span>
                    <time dateTime={n.sentAt} className="text-sm text-ink-soft tabular-nums">
                      {formatDateTimeShort(n.sentAt, site.timezone)} {tzAbbreviation(n.sentAt, site.timezone)}
                    </time>
                  </div>
                  <h2 className="mt-2 text-xl">{n.title}</h2>
                  <p className="mt-1 text-ink-soft">{n.body}</p>
                  {n.url ? (
                    <a href={n.url} className="link mt-2 inline-block text-sm">
                      View details
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </PageBody>
    </>
  );
}
