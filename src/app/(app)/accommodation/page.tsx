import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { OrnamentRule } from "@/components/ornaments";
import { partyLabel, peopleLabel } from "@/lib/arrival";
import { getSite, getUi } from "@/lib/content";
import { hotelMapLink } from "@/lib/hotels";
import { fill, ownRoomIndex, shareText } from "@/lib/party-rooms";
import { effectiveRoom, floorLabel } from "@/lib/rooms";
import { requireGuest } from "@/lib/session";
import { getPartyRooms, getRoomShares } from "@/server/party-rooms";
import { inventoryByLabel, listRooms } from "@/server/rooms";
import { listHotels } from "@/server/services";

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
  // Several rooms for the party (party rooms); none → the guest's own room fields, as before.
  // Shared rooms: per room, other parties' entries with the same room number at the same hotel (only their
  // "who's in it" + party name are shown).
  // Rooms assigned to a room-list room (rooms 1–40 …) show that room's hotel number, floor and extra beds.
  const [partyRooms, shares, listed, hotels] = await Promise.all([
    getPartyRooms(guest.partyName),
    getRoomShares(guest.partyName),
    listRooms(),
    listHotels(),
  ]);
  const inventory = inventoryByLabel(listed);
  const rooms = partyRooms.map((r) => effectiveRoom(r, inventory));
  const own = ownRoomIndex(rooms, guest);
  const copy = ui.accommodation;
  const checkOut = formatDate(a.checkOut);
  const rows: [string, string | null][] = [
    ["Party", partyLabel(guest.partyName, guest.partySize, { adults: guest.partyAdults, kids: guest.partyKids }, copy)],
    ["Room", rooms.length ? null : a.roomNumber],
    ["Sharing with", rooms.length ? null : a.roommates],
    ["Extra bed", !rooms.length && a.extraBed ? "Yes" : null],
    ["Check-in", formatDate(a.checkIn)],
    ["Check-out", checkOut && site.checkOutTime ? `${checkOut}, ${site.checkOutTime}` : checkOut],
  ];
  const hotel = a.hotelName ?? (a.stayingOnProperty ? site.venue.shortName : null);
  const info = a.hotel ?? null;
  const mapLink = info ? hotelMapLink(info) : null;

  // A party split across hotels (e.g. most at the resort, one guest at a nearby hotel): rooms grouped under each
  // hotel's name + map link. One hotel → a single plain list, as before.
  const hotelOf = (r: (typeof rooms)[number]) => r.hotelName?.trim() || hotel || "";
  const groupNames: string[] = [];
  for (const r of rooms) if (!groupNames.some((n) => n.toLowerCase() === hotelOf(r).toLowerCase())) groupNames.push(hotelOf(r));
  const grouped = groupNames.length > 1;
  const groups = (grouped ? groupNames : [""]).map((name) => ({
    name,
    map: (() => {
      const h = hotels.find((x) => x.name.toLowerCase() === name.toLowerCase());
      return h ? hotelMapLink(h) : null;
    })(),
    items: rooms.map((r, i) => ({ r, i })).filter(({ r }) => !grouped || hotelOf(r).toLowerCase() === name.toLowerCase()),
  }));

  const roomList = rooms.length ? (
    <section data-testid="party-rooms" aria-labelledby="party-rooms-title" className="mx-auto mt-6 max-w-sm border-t border-[var(--line-soft)] pt-5 text-left">
      <h3 id="party-rooms-title" className="label text-center">
        {copy.roomsTitle}
      </h3>
      {groups.map((group) => (
      <div key={group.name || "all"} data-testid={grouped ? "room-group" : undefined} data-hotel={grouped ? group.name : undefined}>
      {grouped ? (
        <p className="mt-5 text-center">
          <span className="text-lg">{group.name}</span>
          {group.map ? (
            <a className="link ml-2 text-sm" href={group.map} target="_blank" rel="noopener noreferrer">
              Map
            </a>
          ) : null}
        </p>
      ) : null}
      <ul className="mt-4 grid gap-3">
        {group.items.map(({ r, i }) => {
          const isOwn = i === own;
          const extraBed = r.listed ? (r.listed.extraBeds > 0 ? copy.extraBed : copy.noExtraBed) : r.extraBed ? copy.extraBed : null;
          const details = [r.people ? peopleLabel(r.people) : null, extraBed].filter(Boolean).join(" · ");
          const floor = floorLabel(r.listed?.floor, copy);
          const otherHotel = !grouped && r.hotelName && r.hotelName.toLowerCase() !== (hotel ?? "").toLowerCase() ? r.hotelName : null;
          const dates = [
            r.checkIn && r.checkIn !== a.checkIn ? formatDate(r.checkIn) : null,
            r.checkOut && r.checkOut !== a.checkOut ? formatDate(r.checkOut) : null,
          ];
          return (
            <li
              key={i}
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
              {otherHotel ? <p className="text-ink-soft">{otherHotel}</p> : null}
              {dates[0] || dates[1] ? <p className="text-ink-soft">{[dates[0], dates[1]].map((d) => d ?? "…").join(" – ")}</p> : null}
              {r.notes ? <p className="text-ink-soft italic">{r.notes}</p> : null}
            </li>
          );
        })}
      </ul>
      </div>
      ))}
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
      {hotel || rooms.length ? (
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
