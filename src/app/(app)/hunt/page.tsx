import type { Metadata } from "next";
import { HuntBoard } from "@/components/HuntBoard";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getUi } from "@/lib/content";
import { requireGuest } from "@/lib/session";
import { getHuntView } from "@/server/hunt";

export const metadata: Metadata = { title: "Treasure hunt" };

/** The guest's own treasure hunt: how far they've got and the clue to the next code. */
export default async function HuntPage() {
  const guest = await requireGuest();
  const [ui, view] = await Promise.all([getUi(), getHuntView(guest)]);
  return (
    <>
      <PageHeader title={ui.hunt.title} summary={ui.hunt.intro} />
      <PageBody>
        <HuntBoard initial={view} copy={ui.hunt} />
      </PageBody>
    </>
  );
}
