import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { SupportCenter } from "@/components/support/SupportCenter";
import { getSite, getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { listSupportForGuest } from "@/server/support";

export const metadata: Metadata = { title: "Help" };

/** Help: the guest asks for help and follows their requests (personal data → dynamic). */
export default async function SupportPage() {
  const guest = await requireGuest();
  const [site, ui, requests] = await Promise.all([getSite(), getUi(), listSupportForGuest(guest.id)]);
  return (
    <>
      <PageHeader title={ui.support.title} summary={ui.support.intro} />
      <PageBody>
        <SupportCenter initial={requests} timeZone={site.timezone} copy={ui.support} />
      </PageBody>
    </>
  );
}
