import { loadPage, pageMetadata } from "@/components/ContentPage";
import { Markdown } from "@/components/Markdown";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { StayScope } from "@/components/StayScope";
import { CoordinatorCard, ResortStayNotes } from "@/components/TransportInfo";
import { getSite, getUi } from "@/lib/content";

export const generateMetadata = () => pageMetadata("transport");

/**
 * Pre-built (no session read). Guests staying at the resort get a line at the top (UI-only `ms_stay` cookie, see
 * src/lib/stay.ts): when all their events are at the resort the shuttle table is hidden and the coordinator stays
 * below as a fallback; when some are elsewhere the whole page stays. Everyone else sees the page as before.
 */
export default async function TransportPage() {
  const [page, site, ui] = await Promise.all([loadPage("transport"), getSite(), getUi()]);
  return (
    <>
      <PageHeader title={page.title} summary={page.summary} />
      <PageBody>
        <StayScope>
          <ResortStayNotes copy={ui.transportStay} />
          {page.body.trim() ? (
            <section className="stay-hide-resort card px-6 py-8 sm:px-10 sm:py-10" data-testid="transport-shuttles">
              <Markdown>{page.body}</Markdown>
            </section>
          ) : null}
          <CoordinatorCard coordinator={site.transportCoordinator} />
        </StayScope>
      </PageBody>
    </>
  );
}
