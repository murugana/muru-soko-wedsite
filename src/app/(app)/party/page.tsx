import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PartyManager } from "@/components/PartyManager";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { getPartyView } from "@/server/party";

export const metadata: Metadata = { title: "Your party" };

/** "Your party": who's in the guest's party and their answers (personal data → dynamic). */
export default async function PartyPage() {
  const guest = await requireGuest();
  const [ui, party] = await Promise.all([getUi(), getPartyView(guest.id)]);
  if (!party) redirect("/login");
  return (
    <>
      <PageHeader title={ui.party.title} summary={ui.party.intro} />
      <PageBody>
        <PartyManager initial={party} copy={ui.party} />
      </PageBody>
    </>
  );
}
