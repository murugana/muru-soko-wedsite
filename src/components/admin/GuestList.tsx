"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import { arrivalLine, missingArrivalParties, partyKey, partyLabel } from "@/lib/arrival";
import { deviceSummary, filterGroups, filterGuests, type GuestFilters, type PartyGroup } from "@/lib/guest-groups";
import { hasNoInvitation, INVITATIONS, invitationLabel, knownInvitations, NO_INVITATION, NO_INVITATION_LABEL, NO_INVITATION_NOTE, unknownInvitations, type Invitation } from "@/lib/invitations";
import type { GuestRecord, PartyRoom, RoomListEntry, RoomShare, RoomShares } from "@/lib/types";
import { ArrivalReminder, type ReminderDefaults } from "./ArrivalReminder";
import { partiesWithoutRooms } from "@/lib/party-rooms";
import { guestNeedsText, nameLookup, sharesWith, type NameOf } from "@/lib/room-needs";
import { PartyRooms, RoomList } from "./PartyRooms";
import { useReadOnly } from "./ReadOnly";

const devicesLabel = (n: number) => `${n} device${n === 1 ? "" : "s"}`;

/**
 * Admin guest list: summary lines (parties missing arrival details + "Remind missing guests", guests with
 * notifications on), search + filters ("Show only missing arrival", "Show only guests with no devices"), and three
 * views — one row per guest, "By party" (one card per party) or "Room list" (every room across parties, to finalise
 * the room list). All derived from the cached admin guest list and party rooms.
 */
export function GuestList({
  guests,
  invitations = INVITATIONS,
  timeZone = "Asia/Kolkata",
  onEdit,
  onRemoved,
  reminderDefaults,
  partyRooms = {},
  roomLinks = { list: [], shares: {} },
}: {
  guests: GuestRecord[];
  /** The invitation list (content/invitations.json): labels for the chips and the Invitation filter. */
  invitations?: readonly Invitation[];
  timeZone?: string;
  onEdit?: (g: GuestRecord) => void;
  onRemoved?: (g: GuestRecord) => void;
  reminderDefaults?: ReminderDefaults;
  /** Every party's rooms by party key (party rooms); shown and edited in the "By party" view. */
  partyRooms?: Record<string, PartyRoom[]>;
  /** Rooms linked across parties (same room number at the same hotel): "Shared with" lines and the Room list view. */
  roomLinks?: { list: RoomListEntry[]; shares: RoomShares };
}) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<GuestFilters>({ query: "", onlyMissingArrival: false, onlyNoDevices: false, invitation: "" });
  const [view, setView] = useState<"guests" | "parties" | "rooms">("guests");

  const missing = useMemo(() => missingArrivalParties(guests), [guests]);
  const devices = useMemo(() => deviceSummary(guests), [guests]);
  const nameOf = useMemo(() => nameLookup(guests), [guests]);
  // Room needs, with "rooms with" both ways (set on this guest or on the other one).
  const needsOf = (g: GuestRecord) => guestNeedsText({ ...g, roomsWith: sharesWith(g, guests) }, nameOf);
  const shown = useMemo(() => filterGuests(guests, filters, timeZone), [guests, filters, timeZone]);
  const withoutRooms = useMemo(() => (view === "rooms" ? partiesWithoutRooms(guests, partyRooms) : []), [view, guests, partyRooms]);
  const groups = useMemo(() => (view === "parties" ? filterGroups(guests, filters, timeZone) : []), [view, guests, filters, timeZone]);
  const setFilter = <K extends keyof GuestFilters>(k: K, v: GuestFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  async function remove(g: GuestRecord) {
    if (!window.confirm(`Remove ${g.firstName} ${g.lastName}?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/guests/${encodeURIComponent(g.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not remove guest"));
      onRemoved?.(g);
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    }
  }

  const missingGuests = missing.reduce((n, p) => n + p.guests.length, 0);
  const filtered = filters.query.trim() !== "" || filters.onlyMissingArrival || filters.onlyNoDevices || !!filters.invitation;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl">
          Guests <span className="text-base text-ink-soft">({guests.length})</span>
        </h2>
        <label className="field w-full sm:w-64">
          <span className="sr-only">Search guests</span>
          <input className="input" type="search" placeholder="Search guests" value={filters.query} onChange={(e) => setFilter("query", e.target.value)} />
        </label>
      </div>

      <div className="card grid gap-3 p-4 text-sm sm:p-5" data-testid="guest-overview">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p data-testid="arrival-missing-count" data-count={missing.length}>
            {missing.length === 0
              ? "Every party has added arrival details."
              : `${missing.length} ${missing.length === 1 ? "party hasn't" : "parties haven't"} added arrival details (${missingGuests} guest${missingGuests === 1 ? "" : "s"}).`}
          </p>
          {reminderDefaults ? <ArrivalReminder missingParties={missing.length} defaults={reminderDefaults} /> : null}
        </div>
        <p data-testid="device-summary" data-with-devices={devices.withDevices} data-total={devices.total}>
          {devices.withDevices} of {devices.total} guest{devices.total === 1 ? " has" : "s have"} notifications on.
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="check">
            <input type="checkbox" checked={filters.onlyMissingArrival} onChange={(e) => setFilter("onlyMissingArrival", e.target.checked)} />
            Show only missing arrival
          </label>
          <label className="check">
            <input type="checkbox" checked={filters.onlyNoDevices} onChange={(e) => setFilter("onlyNoDevices", e.target.checked)} />
            Show only guests with no devices
          </label>
          <label className="field">
            <span className="sr-only">Invitation</span>
            <select className="input py-1" aria-label="Invitation" value={filters.invitation ?? ""} onChange={(e) => setFilter("invitation", e.target.value)}>
              <option value="">Any invitation</option>
              {invitations.map((i) => (
                <option key={i.key} value={i.key}>
                  {i.label}
                </option>
              ))}
              <option value={NO_INVITATION}>{NO_INVITATION_LABEL}</option>
            </select>
          </label>
        </div>
        <div role="group" aria-label="View" className="flex flex-wrap gap-2">
          <button type="button" className={`btn btn-sm ${view === "guests" ? "btn-gold" : "btn-outline"}`} aria-pressed={view === "guests"} onClick={() => setView("guests")}>
            Guests
          </button>
          <button type="button" className={`btn btn-sm ${view === "parties" ? "btn-gold" : "btn-outline"}`} aria-pressed={view === "parties"} onClick={() => setView("parties")}>
            By party
          </button>
          <button type="button" className={`btn btn-sm ${view === "rooms" ? "btn-gold" : "btn-outline"}`} aria-pressed={view === "rooms"} onClick={() => setView("rooms")}>
            Room list
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}

      {view === "guests" ? (
        <ul className="card divide-y divide-[var(--line-soft)]" aria-label="Guest list">
          {shown.length === 0 ? <li className="p-5 text-ink-soft italic">{filtered ? "No guests match." : "No guests yet."}</li> : null}
          {shown.map((g) => {
            const party = partyLabel(g.partyName, g.partySize, { adults: g.partyAdults, kids: g.partyKids });
            const arrival = arrivalLine(g, guests, timeZone);
            return (
              <li key={g.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-lg leading-snug">
                    {g.firstName} {g.lastName}
                    {g.role === "admin" ? <span className="chip chip-wedding ml-2 align-middle">Admin</span> : null}
                    {g.role === "manager" ? <span className="chip ml-2 align-middle">Manager</span> : null}
                  </p>
                  <p className="text-sm text-ink-soft">
                    {g.phone ? readOnly ? <span data-testid="guest-can-login">Can log in</span> : <span className="tabular-nums">{g.phone}</span> : <span data-testid="guest-no-login">No login</span>}
                    {g.accommodation.hotelName ? ` · ${g.accommodation.hotelName}` : ""}
                    {g.accommodation.roomNumber ? ` #${g.accommodation.roomNumber}` : ""}
                    {` · ${devicesLabel(g.pushSubscriptions)}`}
                    {g.phone ? (
                      <span data-testid="guest-last-login">
                        {" · "}
                        {g.lastLoginAt ? `last login ${formatDateTimeShort(g.lastLoginAt, timeZone)} ${tzAbbreviation(g.lastLoginAt, timeZone)}` : "never logged in"}
                      </span>
                    ) : null}
                  </p>
                  <InvitationChips guest={g} invitations={invitations} />
                  {party || g.accommodation.extraBed ? (
                    <p className="text-sm text-ink-soft">
                      {party ? `Party: ${party}` : ""}
                      {party && g.accommodation.extraBed ? " · " : ""}
                      {g.accommodation.extraBed ? "Extra bed" : ""}
                    </p>
                  ) : null}
                  {needsOf(g) ? (
                    <p className="text-sm" data-testid="guest-room-needs">
                      Room needs: {needsOf(g)}
                    </p>
                  ) : null}
                  <p
                    className={arrival.status !== "missing" ? "text-sm text-ink-soft" : "text-sm text-ink-soft italic"}
                    data-testid="guest-arrival"
                    data-filled={arrival.status !== "missing"}
                    data-arrival={arrival.status}
                  >
                    {arrival.text}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2 self-start sm:self-center">
                  {onEdit ? (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => onEdit(g)} aria-label={`Edit ${g.firstName} ${g.lastName}`}>
                      Edit
                    </button>
                  ) : null}
                  {readOnly ? null : (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(g)} aria-label={`Remove ${g.firstName} ${g.lastName}`}>
                      Remove
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : view === "rooms" ? (
        <RoomList list={roomLinks.list} query={filters.query} withoutRooms={withoutRooms} />
      ) : (
        <ul className="grid gap-4" aria-label="Parties">
          {groups.length === 0 ? <li className="card p-5 text-ink-soft italic">{filtered ? "No parties match." : "No guests yet."}</li> : null}
          {groups.map((p) => (
            <PartyCard
              key={p.key}
              party={p}
              onEdit={onEdit}
              invitations={invitations}
              rooms={(p.partyName && partyRooms[partyKey(p.partyName)!]) || []}
              shares={(p.partyName && roomLinks.shares[partyKey(p.partyName)!]) || []}
              nameOf={nameOf}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One party in the "By party" view: members, size vs. members on the list, extra beds, rooms, arrival, notifications. */
function PartyCard({
  party: p,
  onEdit,
  invitations,
  rooms,
  shares,
  nameOf,
}: {
  party: PartyGroup;
  onEdit?: (g: GuestRecord) => void;
  invitations: readonly Invitation[];
  rooms: PartyRoom[];
  shares: RoomShare[][];
  nameOf: NameOf;
}) {
  const title = p.partyName ?? `${p.members[0].firstName} ${p.members[0].lastName}`;
  const n = p.members.length;
  return (
    <li className="card p-4 sm:p-5" data-testid="party-group" data-party={p.partyName ?? ""} data-arrival={p.arrival.status} data-rooms={rooms.length}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xl">
          {title}
          {p.partyName ? null : <span className="ml-2 text-sm text-ink-soft">(no party name)</span>}
        </h3>
        <span className="text-sm text-ink-soft" data-testid="party-size" data-mismatch={p.sizeMismatch ? "true" : undefined}>
          {n} on the list
          {p.declaredSizes.length ? ` · party size ${p.declaredSizes.join(" / ")}` : ""}
          {p.declaredSplits.length ? <span data-testid="party-split">{` (${p.declaredSplits.join(" / ")})`}</span> : null}
          {p.sizeMismatch ? <span className="chip chip-wedding ml-2 align-middle">size differs</span> : null}
        </span>
      </div>
      <ul className="mt-2 text-sm">
        {p.members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <span>
              {m.firstName} {m.lastName}
              <span className="text-ink-soft"> · {devicesLabel(m.pushSubscriptions)}</span>
              {m.accommodation.extraBed ? <span className="text-ink-soft"> · extra bed</span> : null}
              <InvitationChips guest={m} invitations={invitations} />
            </span>
            {onEdit ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(m)} aria-label={`Edit ${m.firstName} ${m.lastName}`}>
                Edit
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {p.partyName ? <PartyRooms partyName={p.partyName} rooms={rooms} members={p.members} shares={shares} nameOf={nameOf} /> : null}
      <p className={`mt-2 text-sm ${p.arrival.status === "missing" ? "text-ink-soft italic" : "text-ink-soft"}`} data-testid="party-arrival">
        {p.arrival.text}
      </p>
      <p className="text-sm text-ink-soft" data-testid="party-devices" data-with-devices={p.withDevices}>
        Notifications on: {p.withDevices} of {n}
        {p.extraBeds ? ` · Extra bed${p.extraBeds === 1 ? "" : `s: ${p.extraBeds}`}` : ""}
      </p>
    </li>
  );
}

/**
 * A guest's invitations as chips (labels; the key in the tooltip). No invitation → "No invitation set → reception
 * only". Keys that are not on the invitation list (old free-form tags) are flagged: they are ignored.
 */
function InvitationChips({ guest, invitations }: { guest: Pick<GuestRecord, "invitations">; invitations: readonly Invitation[] }) {
  const keys = invitations.map((i) => i.key);
  const known = knownInvitations(guest.invitations, keys);
  const unknown = unknownInvitations(guest.invitations, keys);
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1 text-sm" data-testid="guest-invitations" data-invitations={known.join(",")}>
      <span className="sr-only">Invitation: </span>
      {hasNoInvitation(guest.invitations) ? (
        <span className="chip" data-testid="invitation-chip" data-invitation={NO_INVITATION}>
          {NO_INVITATION_NOTE}
        </span>
      ) : (
        known.map((k) => (
          <span key={k} className="chip" data-testid="invitation-chip" data-invitation={k} title={k}>
            {invitationLabel(k, invitations)}
          </span>
        ))
      )}
      {unknown.map((k) => (
        <span key={k} className="chip chip-logistics" title="Not on the invitation list — ignored. Edit the guest to remove it.">
          {k} (not an invitation)
        </span>
      ))}
    </span>
  );
}
