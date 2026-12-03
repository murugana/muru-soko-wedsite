import Link from "next/link";
import { fill, type SiteConfig, type UiCopy } from "@/lib/content";
import type { StayTimelineItem } from "@/lib/party-stay";
import { formatDualTime, formatTime, tzAbbreviation } from "@/lib/time";
import { ClockIcon, MapPinIcon } from "./ornaments";

/** The guest's own check-in / check-out on the home timeline (src/lib/party-stay.ts `stayTimeline`), linking to /accommodation. */
export function StayCard({ item, site, copy, past = false }: { item: StayTimelineItem; site: SiteConfig; copy: NonNullable<UiCopy["stay"]>; past?: boolean }) {
  const tz = site.timezone;
  const dual = formatDualTime(item.startsAt, { timeZone: tz, homeTimeZone: site.homeTimezone, homeCity: site.homeCity });
  const checkIn = item.kind === "check-in";
  const title = item.hotel
    ? fill(checkIn ? copy.checkInTitle : copy.checkOutTitle, { hotel: item.hotel })
    : checkIn
      ? copy.checkInNoHotel
      : copy.checkOutNoHotel;
  const titleId = `stay-${item.kind}-title`;
  return (
    <article
      id={`stay-${item.kind}`}
      data-testid="stay-card"
      data-kind={item.kind}
      aria-labelledby={titleId}
      className={`card scroll-mt-24 p-6 sm:p-8 ${past ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2 text-gold-deep">
            <ClockIcon className="h-4 w-4 self-center" />
            <span className="text-lg font-semibold tabular-nums">{formatTime(item.startsAt, tz)}</span>
            <span className="label text-gold-deep">{tzAbbreviation(item.startsAt, tz)}</span>
          </p>
          <p className="mt-0.5 pl-6 text-sm text-ink-soft italic">{dual.secondary}</p>
        </div>
        <span className="chip shrink-0">{checkIn ? copy.checkInLabel : copy.checkOutLabel}</span>
      </div>
      <h3 id={titleId} className="mt-4 text-[1.65rem] leading-tight sm:text-3xl">
        {title}
      </h3>
      {item.roomNumber ? (
        <p className="mt-2 flex items-center gap-3 text-ink-soft">
          <MapPinIcon className="h-4 w-4 shrink-0 text-gold" />
          {fill(copy.room, { number: item.roomNumber })}
        </p>
      ) : null}
      <p className="mt-4">
        <Link href="/accommodation" className="link" data-testid="stay-card-link">
          {copy.link}
        </Link>
      </p>
    </article>
  );
}
