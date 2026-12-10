import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HuntBoard } from "@/components/HuntBoard";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { getUi } from "@/lib/content";
import { huntPath, safeHuntPath } from "@/lib/hunt";
import { requireGuest } from "@/lib/session";
import { getHuntView } from "@/server/hunt";

export const metadata: Metadata = { title: "Treasure hunt" };

/**
 * A printed QR code's link. Signed-out scanners are sent to /login?next=… by src/proxy.ts. The scan itself is a POST
 * from the page (HuntBoard), not a side effect of loading it, so link previews and prefetches can't move anyone on.
 */
export default async function HuntCodePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!safeHuntPath(huntPath(token))) notFound();
  const guest = await requireGuest();
  const [ui, view] = await Promise.all([getUi(), getHuntView(guest)]);
  return (
    <>
      <PageHeader title={ui.hunt.title} summary={ui.hunt.intro} />
      <PageBody>
        <HuntBoard initial={view} copy={ui.hunt} token={token} />
      </PageBody>
    </>
  );
}
