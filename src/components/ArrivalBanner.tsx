/** Home-page reminder shown while nobody in the guest's party has added arrival details (links to the /travel form). */
export function ArrivalBanner({ copy }: { copy: { bannerTitle: string; bannerBody: string; bannerCta: string } }) {
  return (
    <aside data-testid="arrival-banner" aria-labelledby="arrival-banner-title" className="card p-6 sm:p-7">
      <p id="arrival-banner-title" className="eyebrow">
        {copy.bannerTitle}
      </p>
      <p className="mt-3 text-ink-soft">{copy.bannerBody}</p>
      <p className="mt-4">
        <a href="/travel#arrival" className="btn btn-gold">
          {copy.bannerCta}
        </a>
      </p>
    </aside>
  );
}
