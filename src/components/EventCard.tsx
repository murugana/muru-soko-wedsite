import type { SiteConfig } from "@/lib/content";
import type { TransportNote } from "@/lib/transport-note";
import { CATEGORY_LABEL, type WeddingEvent } from "@/lib/types";
import { formatDualTime, formatTime, formatTimeRange, tzAbbreviation } from "@/lib/time";
import { CalendarIcon, ClockIcon, DressIcon, MapPinIcon } from "./ornaments";
import { LinkifiedText } from "./LinkifiedText";
import { TransportInline } from "./TransportInfo";
import uiJson from "../../content/ui.json";

export function CategoryBadge({ category }: { category: WeddingEvent["category"] }) {
  return <span className={`chip chip-${category}`}>{CATEGORY_LABEL[category]}</span>;
}

/** One event in the schedule. */
export function EventCard({
  event,
  site,
  showTransport,
  transportNote,
  past = false,
}: {
  event: WeddingEvent;
  site: SiteConfig;
  showTransport: boolean;
  /** See transportNoteFor() in src/lib/transport-note.ts. */
  transportNote: TransportNote;
  past?: boolean;
}) {
  const tz = site.timezone;
  const dual = formatDualTime(event.startsAt, {
    timeZone: tz,
    homeTimeZone: site.homeTimezone,
    homeCity: site.homeCity,
  });
  const timeText = event.endsAt ? formatTimeRange(event.startsAt, event.endsAt, tz) : formatTime(event.startsAt, tz);
  const titleId = `event-${event.slug}-title`;
  return (
    <article
      id={`event-${event.slug}`}
      data-testid="event-card"
      data-event-slug={event.slug}
      aria-labelledby={titleId}
      className={`card scroll-mt-24 p-6 sm:p-8 ${past ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2 text-gold-deep">
            <ClockIcon className="h-4 w-4 self-center" />
            <span className="text-lg font-semibold tabular-nums">{timeText}</span>
            <span className="label text-gold-deep">{tzAbbreviation(event.startsAt, tz)}</span>
          </p>
          <p className="mt-0.5 pl-6 text-sm text-ink-soft italic">{dual.secondary}</p>
        </div>
        <span className="shrink-0 pt-0.5">
          <CategoryBadge category={event.category} />
        </span>
      </div>

      <h3 id={titleId} className="mt-4 text-[1.65rem] leading-tight sm:text-3xl">
        {event.title}
      </h3>
      {event.description ? (
        <p className="mt-2 text-ink-soft" data-testid="event-description">
          <LinkifiedText text={event.description} />
        </p>
      ) : null}

      <dl className="mt-5 grid gap-3 text-[1.02rem]">
        <div className="flex items-start gap-3">
          <dt className="sr-only">Venue</dt>
          <MapPinIcon className="mt-1 h-4 w-4 shrink-0 text-gold" />
          <dd className="min-w-0">
            <span className="block text-ink">{event.venueName}</span>
            {event.venueAddress ? <span className="block text-sm text-ink-soft">{event.venueAddress}</span> : null}
            {event.mapUrl ? (
              <a href={event.mapUrl} target="_blank" rel="noopener noreferrer" className="link mt-0.5 inline-block text-sm" data-testid="event-map-link">
                {uiJson.openInMaps}
              </a>
            ) : null}
          </dd>
        </div>
        {event.dressCode ? (
          <div className="flex items-start gap-3">
            <dt className="sr-only">Dress code</dt>
            <DressIcon className="mt-1 h-4 w-4 shrink-0 text-gold" />
            <dd>
              <span className="label mr-2">Attire</span>
              <span className="italic">{event.dressCode}</span>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="mt-5">
        <a
          href={`/calendar/${encodeURIComponent(event.slug)}`}
          className="btn btn-ghost btn-sm -ml-3"
          aria-label={`Add to calendar: ${event.title}`}
        >
          <CalendarIcon className="h-4 w-4" /> Add to calendar
        </a>
      </div>

      {showTransport ? <TransportInline coordinator={site.transportCoordinator} note={transportNote.text} contactLabel={transportNote.contactLabel} /> : null}
    </article>
  );
}
