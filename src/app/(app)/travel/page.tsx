import { ArrivalForm } from "@/components/ArrivalForm";
import { loadPage, pageMetadata } from "@/components/ContentPage";
import { Markdown } from "@/components/Markdown";
import { PageBody, PageHeader } from "@/components/SiteChrome";
import { StayScope } from "@/components/StayScope";
import { AirportCard, CoordinatorCard, ResortStayNotes } from "@/components/TransportInfo";
import { getSite, getUi } from "@/lib/content";

export const generateMetadata = () => pageMetadata("travel");

/**
 * "Getting There" (travel + transport in one page). Pre-built (static): no session read.
 * 1. The arrival form first, so nobody has to scroll to find it (it loads and saves via /api/me/arrival).
 * 2. Travel info (content/pages/travel.md).
 * 3. Transport (`#transport`, content/pages/transport.md — not in the menu; /transport redirects here). Guests
 *    staying at the resort (UI-only `ms_stay` cookie, see src/lib/stay.ts) get a line at the top and never the
 *    partner-hotel shuttles; `resort-away` adds how to reach the events elsewhere. Everyone gets "Back to the
 *    airport" and the coordinator.
 */
export default async function Page() {
  const [page, transport, site, ui] = await Promise.all([loadPage("travel"), loadPage("transport"), getSite(), getUi()]);
  return (
    <>
      <PageHeader title={page.title} summary={page.summary} />
      <PageBody>
        <ArrivalForm copy={ui.arrival} timeZone={site.timezone} />
        {page.body.trim() ? (
          <section className="card px-6 py-8 sm:px-10 sm:py-10" data-testid="travel-info">
            <Markdown>{page.body}</Markdown>
          </section>
        ) : null}
        {/* A real box (same gap as PageBody) so /travel#transport can scroll to it. */}
        <div id="transport" className="grid scroll-mt-24 gap-8" data-testid="transport-section">
          <StayScope>
            <ResortStayNotes copy={ui.transportStay} />
            {transport.body.trim() ? (
              <section className="stay-hide-resort card px-6 py-8 sm:px-10 sm:py-10" data-testid="transport-shuttles">
                <Markdown>{transport.body}</Markdown>
              </section>
            ) : null}
            <AirportCard copy={ui.transportAirport} />
            <CoordinatorCard coordinator={site.transportCoordinator} />
          </StayScope>
        </div>
      </PageBody>
    </>
  );
}
