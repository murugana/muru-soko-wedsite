import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileView } from "@/components/ProfileView";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getSite, getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { getPartyView } from "@/server/party";

export const metadata: Metadata = { title: "Your profile" };

/** "Your profile": the guest and their party — answers, arrival, departure, adding members (personal data → dynamic). */
export default async function ProfilePage() {
  const guest = await requireGuest();
  const [ui, site, party] = await Promise.all([getUi(), getSite(), getPartyView(guest.id)]);
  if (!party) redirect("/login");
  return (
    <>
      <PageHeader title={ui.profile.title} summary={ui.profile.intro} />
      <PageBody>
        <ProfileView initial={party} ui={{ party: ui.party, profile: ui.profile, arrival: ui.arrival }} timeZone={site.timezone} />
      </PageBody>
    </>
  );
}
