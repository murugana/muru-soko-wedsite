import { loadPage, pageMetadata } from "@/components/ContentPage";
import { Markdown } from "@/components/Markdown";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { StayScope } from "@/components/StayScope";
import { AirportCard, CoordinatorCard, ResortStayNotes } from "@/components/TransportInfo";
import { getSite, getUi } from "@/lib/content";

export const generateMetadata = () => pageMetadata("transport");

/**
 * Pre-built (no session read). Guests staying at the resort (UI-only `ms_stay` cookie, see src/lib/stay.ts) get a
 * line at the top and never the partner-hotel shuttles (the markdown body); `resort-away` adds how to reach the
 * events elsewhere. Everyone else sees the shuttles. Everyone gets "Back to the airport" and the coordinator.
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
          <AirportCard copy={ui.transportAirport} />
          <CoordinatorCard coordinator={site.transportCoordinator} />
        </StayScope>
      </PageBody>
    </>
  );
}
