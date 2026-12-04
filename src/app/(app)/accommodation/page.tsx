import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { OrnamentRule } from "@/components/ornaments";
import { partyLabel } from "@/lib/arrival";
import { getSite, getUi } from "@/lib/content";
import { hotelMapLink } from "@/lib/hotels";
import { fill, roomPeopleLabel, shareText } from "@/lib/party-rooms";
import { floorLabel } from "@/lib/rooms";
import { requireGuest } from "@/lib/session";
import { getGuestStay } from "@/server/party-stay";

export const generateMetadata = () => pageMetadata("accommodation");

/** "2026-12-08" → "Tuesday, December 8" (date-only, no zone shift) */
function formatDate(d: string | null): string | null {
  if (!d) return null;
  const date = new Date(`${d}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return d;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(date);
}

export default async function AccommodationPage() {
  const [page, site, ui, guest] = await Promise.all([loadPage("accommodation"), getSite(), getUi(), requireGuest()]);
  const a = guest.accommodation;
  // The guest's own stay comes first ("prime"): their room in the party's rooms when there is one (number, hotel,
  // dates win over the guest's own fields), else their own fields. Then the rest of the party, grouped by hotel:
  // every party room (shared-room notes, room-list floor / extra beds) and every member who isn't in one of them
  // (name, hotel, room, dates from their guest record) — see src/lib/party-stay.ts.
  const { rooms, shares, hotels, own, party, roomKids } = await getGuestStay(guest, site.venue.shortName);
  const ownRoom = own.roomIndex >= 0 ? rooms[own.roomIndex] : null;
  const copy = ui.accommodation;
  const checkOut = formatDate(own.checkOut);
  const ownExtraBed = ownRoom ? (ownRoom.listed ? ownRoom.listed.extraBeds > 0 : ownRoom.extraBed) : a.extraBed;
  const ownFloor = floorLabel(ownRoom?.listed?.floor, copy);
  const rows: [string, string | null][] = [
    ["Party", partyLabel(guest.partyName, guest.partySize, { adults: guest.partyAdults, kids: guest.partyKids }, copy)],
    ["Room", own.roomNumber],
    ["Floor", ownFloor],
    ["Sharing with", ownRoom ? (shares[own.roomIndex]?.length ? shareText(shares[own.roomIndex]) : null) : a.roommates],
    ["Extra bed", ownExtraBed ? "Yes" : null],
    ["Check-in", formatDate(own.checkIn)],
    ["Check-out", checkOut && site.checkOutTime ? `${checkOut}, ${site.checkOutTime}` : checkOut],
  ];
  const hotel = own.hotel;
  const hotelRecord = (name: string | null) => (name ? (hotels.find((h) => h.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null) : null);
  const info = hotelRecord(hotel) ?? a.hotel ?? null;
  const mapLink = info ? hotelMapLink(info) : null;
  const grouped = party.length > 1;
  const dateRange = (checkIn: string | null, checkOut: string | null) =>
    checkIn || checkOut ? [formatDate(checkIn), formatDate(checkOut)].map((d) => d ?? "…").join(" – ") : null;

  const roomList = party.length ? (
    <section data-testid="party-rooms" aria-labelledby="party-rooms-title" className="mx-auto mt-6 max-w-sm border-t border-[var(--line-soft)] pt-5 text-left">
      <h3 id="party-rooms-title" className="label text-center">
        {party.some((g) => g.entries.some((e) => e.kind === "member")) ? (copy.partyTitle ?? copy.roomsTitle) : copy.roomsTitle}
      </h3>
      {party.map((group) => {
        const map = (() => {
          const h = hotelRecord(group.hotel);
          return h ? hotelMapLink(h) : null;
        })();
        return (
          <div key={group.hotel || "all"} data-testid={grouped ? "room-group" : undefined} data-hotel={grouped ? group.hotel : undefined}>
            {grouped ? (
              <p className="mt-5 text-center">
                <span className="text-lg">{group.hotel || copy.noHotel}</span>
                {map ? (
                  <a className="link ml-2 text-sm" href={map} target="_blank" rel="noopener noreferrer">
                    Map
                  </a>
                ) : null}
              </p>
            ) : null}
            <ul className="mt-4 grid gap-3">
              {group.entries.map((entry) => {
                if (entry.kind === "member") {
                  const dates = entry.checkIn !== own.checkIn || entry.checkOut !== own.checkOut ? dateRange(entry.checkIn, entry.checkOut) : null;
                  return (
                    <li key={`m-${entry.guestId}`} data-testid="party-member" data-room-number={entry.roomNumber ?? ""} className="border border-[var(--line-soft)] px-4 py-3">
                      <p className="text-lg">{entry.name}</p>
                      {entry.roomNumber ? <p className="tabular-nums">{fill(copy.room, { number: entry.roomNumber })}</p> : null}
                      {dates ? <p className="text-ink-soft">{dates}</p> : null}
                    </li>
                  );
                }
                const { room: r, index: i, own: isOwn } = entry;
                const extraBed = r.listed ? (r.listed.extraBeds > 0 ? copy.extraBed : copy.noExtraBed) : r.extraBed ? copy.extraBed : null;
                const details = [roomPeopleLabel(r.people, roomKids[i] ?? 0, copy), extraBed].filter(Boolean).join(" · ");
                const floor = floorLabel(r.listed?.floor, copy);
                const dates = (r.checkIn && r.checkIn !== own.checkIn) || (r.checkOut && r.checkOut !== own.checkOut) ? dateRange(r.checkIn, r.checkOut) : null;
                return (
                  <li
                    key={`r-${i}`}
                    data-testid="party-room"
                    data-room-number={r.roomNumber ?? ""}
                    data-own={isOwn ? "true" : undefined}
                    aria-current={isOwn ? "true" : undefined}
                    className={`border px-4 py-3 ${isOwn ? "border-[var(--line)] bg-[rgba(255,250,240,0.6)]" : "border-[var(--line-soft)]"}`}
                  >
                    <p className="flex flex-wrap items-center justify-between gap-2 text-lg">
                      <span className={r.roomNumber ? "tabular-nums" : "italic"}>{r.roomNumber ? fill(copy.room, { number: r.roomNumber }) : copy.roomUnassigned}</span>
                      {isOwn ? <span className="chip">{copy.yourRoom}</span> : null}
                    </p>
                    {r.occupants ? <p>{r.occupants}</p> : null}
                    {shares[i]?.length ? <p data-testid="room-shared">{fill(copy.sharingWith, { who: shareText(shares[i]) })}</p> : null}
                    {details ? <p className="text-ink-soft">{details}</p> : null}
                    {floor ? (
                      <p className="text-ink-soft" data-testid="room-floor">
                        {floor}
                      </p>
                    ) : null}
                    {dates ? <p className="text-ink-soft">{dates}</p> : null}
                    {r.notes ? <p className="text-ink-soft italic">{r.notes}</p> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  ) : null;

  // Off-site hotel: where the events actually are, the shuttles / Uber, and directions from the hotel.
  const venue =
    hotel && !a.stayingOnProperty ? (
      <section data-testid="venue-travel" aria-labelledby="venue-travel-title" className="mx-auto mt-6 max-w-sm border-t border-[var(--line-soft)] pt-5">
        <h3 id="venue-travel-title" className="label text-center">
          {copy.venueTitle}
        </h3>
        <p className="mt-3">{fill(copy.venueWhere, { venue: site.venue.shortName })}</p>
        {site.venue.address ? <p className="text-ink-soft">{site.venue.address}</p> : null}
        <p className="mt-3 text-ink-soft">{info?.venueTravel ? fill(copy.venueShuttles, { travel: info.venueTravel }) : copy.venueShuttlesNoTravel}</p>
        {info?.venueDirectionsUrl || site.venue.mapUrl ? (
          <p className="mt-3">
            <a className="link" href={info?.venueDirectionsUrl || site.venue.mapUrl} target="_blank" rel="noopener noreferrer">
              {fill(copy.venueDirections, { venue: site.venue.shortName })}
            </a>
          </p>
        ) : null}
      </section>
    ) : null;

  const details = (
    <section data-testid="accommodation-details" aria-labelledby="stay-title" className="card card-framed px-6 py-9 text-center sm:px-12">
      <p className="eyebrow">Your stay</p>
      {hotel || party.length ? (
        <>
          <h2 id="stay-title" className="mt-3 text-3xl font-normal">
            {hotel ?? copy.noHotel}
          </h2>
          {!hotel ? null : a.stayingOnProperty ? (
            <p className="mt-1 text-ink-soft italic">{copy.onProperty}</p>
          ) : (
            <p className="mt-1 text-ink-soft italic">{copy.offProperty}</p>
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
          {venue}
          {roomList}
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
