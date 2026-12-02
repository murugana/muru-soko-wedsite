import type { Metadata } from "next";
import { EnableNotifications } from "@/components/EnableNotifications";
import { NotificationInbox } from "@/components/NotificationInbox";
import { BellIcon } from "@/components/ornaments";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getSite, getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { listNotificationPage } from "@/server/services";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const guest = await requireGuest();
  // The newest page; "Show older" pages back through everything this guest was sent (GET /api/me/notifications).
  const [site, ui, page] = await Promise.all([getSite(), getUi(), listNotificationPage(guest)]);
  return (
    <>
      <PageHeader title="Notifications" summary={ui.notificationsIntro} />
      <PageBody>
        <EnableNotifications />
        <section aria-label="Inbox" className="card px-2 py-2 sm:px-4">
          {page.notifications.length === 0 ? (
            <p className="flex flex-col items-center gap-3 px-4 py-12 text-center text-ink-soft italic">
              <BellIcon className="h-7 w-7 text-gold" />
              Nothing yet — we&rsquo;ll post updates here.
            </p>
          ) : (
            <NotificationInbox initial={page} timeZone={site.timezone} />
          )}
        </section>
      </PageBody>
    </>
  );
}
