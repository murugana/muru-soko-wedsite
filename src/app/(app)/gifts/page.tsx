import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { GiftIcon, OrnamentRule } from "@/components/ornaments";
import { getSite } from "@/lib/content";

export const generateMetadata = () => pageMetadata("gifts");

export default async function GiftsPage() {
  const [page, site] = await Promise.all([loadPage("gifts"), getSite()]);
  return (
    <ContentPageView
      page={page}
      after={
        <section className="card card-framed px-6 py-10 text-center sm:px-12" aria-label="Donation">
          <GiftIcon className="mx-auto h-7 w-7 text-gold" />
          <p className="mx-auto mt-4 max-w-md text-xl leading-relaxed italic">{site.donation.blurb}</p>
          <OrnamentRule motif="heart" className="my-6" width="max-w-[10rem]" />
          {site.donation.url.trim() ? (
            <a href={site.donation.url} target="_blank" rel="noopener noreferrer" className="btn btn-gold">
              {site.donation.label}
            </a>
          ) : (
            <p className="text-ink-soft" data-testid="donation-pending">
              {site.donation.pendingNote}
            </p>
          )}
        </section>
      }
    />
  );
}
