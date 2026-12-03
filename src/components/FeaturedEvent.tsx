import type { SiteConfig } from "@/lib/content";
import type { WeddingEvent } from "@/lib/types";
import { eventEndMs } from "@/lib/events";
import { formatDayLong, formatDualTime } from "@/lib/time";
import { Countdown } from "./Countdown";
import { CategoryBadge } from "./EventCard";
import { MapPinIcon } from "./ornaments";
import uiJson from "../../content/ui.json";

/** Hero card for the featured "next" event with a live countdown. */
export function FeaturedEvent({
  event,
  site,
  label,
  happeningNowLabel,
}: {
  event: WeddingEvent;
  site: SiteConfig;
  label: string;
  happeningNowLabel: string;
}) {
  const dual = formatDualTime(event.startsAt, {
    timeZone: site.timezone,
    homeTimeZone: site.homeTimezone,
    homeCity: site.homeCity,
  });
  return (
    <section
      data-testid="featured-event"
      data-event-slug={event.slug}
      aria-labelledby="featured-title"
      className="card card-framed mx-auto max-w-xl px-6 pt-9 pb-8 text-center sm:px-10"
    >
      <p className="eyebrow">{label}</p>
      <h2 id="featured-title" className="mt-3 text-[2rem] leading-tight sm:text-4xl">
        <a href={`#event-${event.slug}`} className="no-underline hover:text-gold-deep">
          {event.title}
        </a>
      </h2>
      <div className="mt-3 flex justify-center">
        <CategoryBadge category={event.category} />
      </div>
      <p className="mt-4 text-lg">
        {formatDayLong(event.startsAt, site.timezone)} <span className="text-gold" aria-hidden="true">·</span>{" "}
        <span className="tabular-nums">{dual.primary}</span>
      </p>
      <p className="text-sm text-ink-soft italic">{dual.secondary}</p>
      <p className="mt-2 inline-flex items-center gap-1.5 text-ink-soft">
        <MapPinIcon className="h-4 w-4 text-gold" /> {event.venueName}
      </p>
      {event.mapUrl ? (
        <p className="mt-0.5">
          <a href={event.mapUrl} target="_blank" rel="noopener noreferrer" className="link text-sm" data-testid="featured-map-link">
            {uiJson.openInMaps}
          </a>
        </p>
      ) : null}
      <div className="mx-auto mt-6 max-w-sm border-t border-[var(--line-soft)] pt-6">
        <Countdown
          startsAt={event.startsAt}
          endsAt={new Date(eventEndMs(event)).toISOString()}
          happeningNowLabel={happeningNowLabel}
        />
      </div>
    </section>
  );
}
