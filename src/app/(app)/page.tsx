import Image from "next/image";
import { redirect } from "next/navigation";
import { greetingName } from "@/lib/names";
import { ArrivalBanner } from "@/components/ArrivalBanner";
import { EnableNotifications } from "@/components/EnableNotifications";
import { EventCard } from "@/components/EventCard";
import { StayCard } from "@/components/StayCard";
import { FeaturedEvent } from "@/components/FeaturedEvent";
import { OrnamentRule } from "@/components/ornaments";
import { SyncSiteDates } from "@/components/SiteDates";
import { SyncStay } from "@/components/StayScope";
import { StoryPhotos } from "@/components/StoryPhotos";
import { fill, getSite, getUi } from "@/lib/content";
import { groupEventsByDay, isPast, needsTransport, pickFeaturedEvent } from "@/lib/events";
import { requireGuest } from "@/lib/session";
import { transportNoteFor } from "@/lib/transport-note";
import { stayTimeline, type StayTimelineItem } from "@/lib/party-stay";
import { getPartyArrival } from "@/server/arrival";
import { getRequestNow } from "@/server/clock";
import { datesDisplayFor, stayHintForEvents } from "@/server/guest-dates";
import { getGuestStay } from "@/server/party-stay";
import { getSessionGuest, listEventsForGuest } from "@/server/services";
import goldArt from "../../../public/images/seattle-chennai-gold.jpg";

/** Soft-fade the artwork into the paper on all four sides. */
const ART_MASK =
  "linear-gradient(to bottom, transparent 0%, #000 22%, #000 80%, transparent 100%), linear-gradient(to right, transparent 0%, #000 9%, #000 91%, transparent 100%)";

export default async function HomePage() {
  const guest = await requireGuest();
  // Just joined with a sign-up code: the welcome questions first (not when an admin is viewing as them).
  if (guest.welcomePending && (await getSessionGuest())?.id === guest.id) redirect("/welcome");
  const [site, ui, events, now] = await Promise.all([getSite(), getUi(), listEventsForGuest(guest), getRequestNow()]);
  const featured = pickFeaturedEvent(events, now);
  // This guest's dates (Dec 8 – 10 for Mehendi invitees, else the wedding dates); also kept in sync for the header.
  const [dates, party, stay] = await Promise.all([datesDisplayFor(events), getPartyArrival(guest), getGuestStay(guest, site.venue.shortName)]);
  // The guest's own check-in / check-out sit on the timeline with the events (not featured, no reminders or .ics).
  const stayItems: StayTimelineItem[] = ui.stay
    ? stayTimeline(stay.own, { timeZone: site.timezone, checkInTime: site.checkInTime, checkOutTime: site.checkOutTime })
    : [];
  const days = groupEventsByDay<(typeof events)[number] | StayTimelineItem>([...events, ...stayItems], site.timezone);
  const arrivalMissing = !party.filled;

  return (
    <>
      {/* Important: arrival details missing. The first thing a guest sees, above the hero. */}
      {arrivalMissing ? <ArrivalBanner copy={ui.arrival} othersUnanswered={party.othersUnanswered ?? 0} /> : null}
      <SyncSiteDates display={dates} />
      <SyncStay hint={stayHintForEvents(guest, events)} />
      {/* Hero — echoes the gold engraved card */}
      <section aria-labelledby="hero-title" className="relative px-5 pt-12 text-center sm:pt-20">
        <p className="eyebrow anim-rise">{ui.eyebrow}</p>
        <h1 id="hero-title" className="anim-rise script mt-4 text-[4.1rem] leading-[1.05] text-gold sm:text-[6.5rem]">
          {site.couple.displayNames}
        </h1>
        <p className="anim-rise-2 mt-1 text-sm font-semibold tracking-[0.34em] text-ink-soft uppercase">
          {site.couple.fullNames}
        </p>
        <OrnamentRule motif="rings" className="anim-rise-2 mt-6" width="max-w-sm" />
        <p className="anim-rise-3 mx-auto mt-6 max-w-md text-[1.35rem] leading-snug text-ink-soft italic sm:text-2xl">
          {site.tagline}
        </p>
        <p className="anim-rise-3 eyebrow mt-6 text-[0.8rem] tracking-[0.34em]">{dates}</p>
        <p className="anim-rise-3 mt-1 text-ink-soft">
          {site.venue.shortName}
          {/* The resort's name may already include the city ("…, ECR Chennai"). */}
          {site.venue.shortName.includes(site.weddingCity) ? null : (
            <>
              {" "}
              <span className="text-gold" aria-hidden="true">·</span> {site.weddingCity}
            </>
          )}
        </p>
        <p className="anim-rise-3 mt-8 text-2xl text-ink">{fill(ui.greeting, { firstName: greetingName(guest.firstName) })}</p>
      </section>

      {/* Seattle ↔ Chennai artwork band */}
      <div className="relative mx-auto -mt-2 max-w-5xl" aria-hidden="true">
        <div
          className="relative aspect-[2000/860] w-full"
          style={{
            maskImage: ART_MASK,
            WebkitMaskImage: ART_MASK,
            maskComposite: "intersect",
            WebkitMaskComposite: "source-in",
          }}
        >
          <Image
            src={goldArt}
            alt=""
            fill
            priority
            sizes="(min-width: 1024px) 1024px, 100vw"
            className="object-cover object-[50%_96%]"
            placeholder="blur"
          />
        </div>
      </div>

      <div className="relative z-10 -mt-6 px-4 sm:-mt-12">
        {featured ? (
          <FeaturedEvent event={featured} site={site} label={ui.featuredLabel} happeningNowLabel={ui.happeningNow} />
        ) : (
          <section className="card card-framed mx-auto max-w-xl px-6 py-10 text-center">
            <p className="tamil text-3xl text-gold-deep" lang="ta">
              {site.thankYouTamil}
            </p>
            <p className="eyebrow mt-3">{ui.footerNote}</p>
          </section>
        )}
        <div className="mx-auto mt-6 grid max-w-xl gap-6">
          <EnableNotifications />
        </div>
      </div>

      {/* Schedule */}
      <section aria-labelledby="schedule-title" className="mx-auto mt-20 max-w-3xl px-4 sm:px-6">
        <header className="text-center">
          <p className="eyebrow">{dates}</p>
          <h2 id="schedule-title" className="mt-2 text-4xl font-normal sm:text-5xl">
            {ui.scheduleTitle}
          </h2>
          <OrnamentRule motif="kolam" className="mt-5" width="max-w-[14rem]" />
          <p className="mx-auto mt-5 max-w-lg text-ink-soft italic">{ui.scheduleIntro}</p>
        </header>

        {days.length === 0 ? <p className="mt-10 text-center text-ink-soft italic">{ui.emptySchedule}</p> : null}

        <div className="mt-12 grid gap-14">
          {days.map((day) => {
            const [weekday, rest] = day.label.split(", ");
            return (
              <section key={day.key} aria-labelledby={`day-${day.key}`}>
                <h3 id={`day-${day.key}`} className="mb-6 flex items-center gap-4">
                  <span className="flex flex-col">
                    <span className="eyebrow">{weekday}</span>
                    <span className="text-[1.9rem] leading-tight">{rest}</span>
                  </span>
                  <span className="h-px flex-1 bg-gradient-to-r from-[var(--line)] to-transparent" aria-hidden="true" />
                </h3>
                <div className="grid gap-6">
                  {day.events.map((e) =>
                    "kind" in e ? (
                      <StayCard key={e.id} item={e} site={site} copy={ui.stay!} past={isPast({ startsAt: e.startsAt, endsAt: null }, now)} />
                    ) : (
                      <EventCard
                        key={e.id}
                        event={e}
                        site={site}
                        showTransport={needsTransport(guest, e)}
                        transportNote={transportNoteFor(ui, e.slug, { eventOnProperty: e.onProperty })}
                        past={isPast(e, now)}
                      />
                    ),
                  )}
                </div>
              </section>
            );
          })}
        </div>
        {events.length > 0 ? (
          <p className="mt-10 text-center">
            <a href="/calendar/all" className="btn btn-outline">
              Add all to calendar
            </a>
          </p>
        ) : null}
      </section>

      {/* A little of our story */}
      {ui.storyPhotos.length > 0 ? (
        <section aria-labelledby="story-title" className="mx-auto mt-24 max-w-4xl px-4 text-center sm:px-6">
          <p className="eyebrow">{site.couple.fullNames}</p>
          <h2 id="story-title" className="mt-2 text-3xl font-normal sm:text-4xl">
            {ui.storyTitle}
          </h2>
          <OrnamentRule motif="heart" className="mt-4" width="max-w-[12rem]" />
          <StoryPhotos photos={ui.storyPhotos} />
        </section>
      ) : null}

      {/* The shared photo album, last on the page. */}
      {ui.sharedAlbum?.url ? (
        <p className="mx-auto mt-16 max-w-xl px-4 text-center text-lg sm:px-6">
          <a className="link" href={ui.sharedAlbum.url} target="_blank" rel="noopener noreferrer" data-testid="shared-album">
            {ui.sharedAlbum.text}
          </a>
        </p>
      ) : null}
    </>
  );
}
