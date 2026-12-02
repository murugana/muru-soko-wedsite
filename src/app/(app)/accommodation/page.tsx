import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { OrnamentRule } from "@/components/ornaments";
import { partyLabel } from "@/lib/arrival";
import { getSite } from "@/lib/content";
import { hotelMapLink } from "@/lib/hotels";
import { requireGuest } from "@/lib/session";

export const generateMetadata = () => pageMetadata("accommodation");

/** "2026-12-08" → "Tuesday, December 8" (date-only, no zone shift) */
function formatDate(d: string | null): string | null {
  if (!d) return null;
  const date = new Date(`${d}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return d;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(date);
}

export default async function AccommodationPage() {
  const [page, site, guest] = await Promise.all([loadPage("accommodation"), getSite(), requireGuest()]);
  const a = guest.accommodation;
  const checkOut = formatDate(a.checkOut);
  const rows: [string, string | null][] = [
    ["Party", partyLabel(guest.partyName, guest.partySize)],
    ["Room", a.roomNumber],
    ["Sharing with", a.roommates],
    ["Extra bed", a.extraBed ? "Yes" : null],
    ["Check-in", formatDate(a.checkIn)],
    ["Check-out", checkOut && site.checkOutTime ? `${checkOut}, ${site.checkOutTime}` : checkOut],
  ];
  const hotel = a.hotelName ?? (a.stayingOnProperty ? site.venue.shortName : null);
  const info = a.hotel ?? null;
  const mapLink = info ? hotelMapLink(info) : null;

  const details = (
    <section data-testid="accommodation-details" aria-labelledby="stay-title" className="card card-framed px-6 py-9 text-center sm:px-12">
      <p className="eyebrow">Your stay</p>
      {hotel ? (
        <>
          <h2 id="stay-title" className="mt-3 text-3xl font-normal">
            {hotel}
          </h2>
          {a.stayingOnProperty ? (
            <p className="mt-1 text-ink-soft italic">At the wedding resort — everything is a short walk away.</p>
          ) : (
            <p className="mt-1 text-ink-soft italic">Shuttles will take you to and from each event.</p>
          )}
          {info && (info.address || info.phone || mapLink) ? (
            <address data-testid="hotel-details" className="mt-4 grid gap-1 text-ink-soft not-italic">
              {info.address ? <span>{info.address}</span> : null}
              {info.phone ? (
                <a className="link tabular-nums" href={`tel:${info.phone.replace(/[^\d+]/g, "")}`}>
                  {info.phone}
                </a>
              ) : null}
              {mapLink ? (
                <a className="link" href={mapLink} target="_blank" rel="noopener noreferrer">
                  Open in Google Maps
                </a>
              ) : null}
            </address>
          ) : null}
          <OrnamentRule motif="dot" className="my-6" width="max-w-[8rem]" />
          <dl className="mx-auto grid max-w-sm gap-x-6 gap-y-3 text-left sm:grid-cols-[auto_1fr]">
            {rows
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="label pt-1">{k}</dt>
                  <dd className="-mt-1 text-lg sm:mt-0">{v}</dd>
                </div>
              ))}
          </dl>
          {a.notes ? <p className="mx-auto mt-6 max-w-sm border-t border-[var(--line-soft)] pt-5 text-ink-soft italic">{a.notes}</p> : null}
        </>
      ) : (
        <h2 id="stay-title" className="mt-3 text-2xl font-normal italic">
          Your room details will appear here soon.
        </h2>
      )}
    </section>
  );

  return <ContentPageView page={page} before={details} />;
}
