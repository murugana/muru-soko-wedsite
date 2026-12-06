import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { WelcomeSteps } from "@/components/WelcomeSteps";
import { getSite, getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { getPartyView } from "@/server/party";

export const metadata: Metadata = { title: "Welcome" };

/**
 * The welcome questions after /join: staying → events → transport → arrival → add your party → home. Only while
 * pending (guests.welcome_pending); anyone else goes home.
 */
export default async function WelcomePage() {
  const guest = await requireGuest();
  if (!guest.welcomePending) redirect("/");
  const [site, ui, party] = await Promise.all([getSite(), getUi(), getPartyView(guest.id)]);
  if (!party) redirect("/login");
  return (
    <>
      <PageHeader title={ui.welcome.title} summary={ui.welcome.intro} />
      <PageBody>
        <WelcomeSteps initial={party} copy={ui.welcome} party={ui.party} arrival={ui.arrival} timeZone={site.timezone} />
      </PageBody>
    </>
  );
}
