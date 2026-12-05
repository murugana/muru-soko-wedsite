import { guestNeedsText, nameLookup, sharesWith } from "@/lib/room-needs";
import { findRoom, hasStayPlace } from "@/lib/rooms";
import type { GuestRecord, Room } from "@/lib/types";

const name = (g: Pick<GuestRecord, "firstName" | "lastName">) => `${g.firstName} ${g.lastName}`.trim();

/**
 * The rooms of one party in the admin "By party" view (read-only — rooms are planned in the Rooms tab or with a
 * guest's "Room"): each room a member is in, with the members in it and anyone else sharing it, then the members with
 * a stay but no room yet, then each member's room needs.
 */
export function PartyRooms({ members, rooms, guests }: { members: GuestRecord[]; rooms: Room[]; guests: GuestRecord[] }) {
  const ids = new Set(members.map((m) => m.id));
  const labels = [...new Set(members.map((m) => m.accommodation.room).filter((l): l is string => !!l))];
  const unroomed = members.filter((m) => !m.accommodation.room && hasStayPlace(m));
  const nameOf = nameLookup(guests);
  const needs = members.map((m) => ({ m, text: guestNeedsText({ ...m, roomsWith: sharesWith(m, guests) }, nameOf) })).filter((x) => x.text);
  if (!labels.length && !unroomed.length && !needs.length) return null;
  return (
    <div className="mt-2 text-sm" data-testid="party-rooms-admin" data-rooms={labels.length}>
      <p className="label">Rooms</p>
      <ul className="mt-1 grid gap-1">
        {labels.map((label) => {
          const room = findRoom(rooms, label);
          const inRoom = guests.filter((g) => g.accommodation.room === label);
          const others = inRoom.filter((g) => !ids.has(g.id));
          return (
            <li key={label} data-testid="party-room-line" data-room={label}>
              {[`Room ${label}`, room?.roomNumber ? `hotel no. ${room.roomNumber}` : null, room?.hotelName].filter(Boolean).join(" · ")}:{" "}
              {inRoom.filter((g) => ids.has(g.id)).map(name).join(", ")}
              {others.length ? (
                <span className="text-ink-soft" data-testid="party-room-shared">
                  {" "}
                  · <span className="chip align-middle">Shared</span> with {others.map((o) => (o.partyName && o.partyName !== name(o) ? `${name(o)} (${o.partyName})` : name(o))).join(", ")}
                </span>
              ) : null}
            </li>
          );
        })}
        {unroomed.length ? (
          <li className="text-ink-soft italic" data-testid="party-not-roomed">
            Not roomed yet: {unroomed.map(name).join(", ")}
          </li>
        ) : null}
        {needs.map(({ m, text }) => (
          <li key={m.id} className="text-ink" data-testid="party-room-needs">
            Needs · {name(m)}: {text}
          </li>
        ))}
      </ul>
    </div>
  );
}
