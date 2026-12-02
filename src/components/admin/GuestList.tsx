"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { arrivalLine, missingArrivalParties, partyKey, partyLabel } from "@/lib/arrival";
import { deviceSummary, filterGroups, filterGuests, type GuestFilters, type PartyGroup } from "@/lib/guest-groups";
import type { GuestRecord, PartyRoom } from "@/lib/types";
import { ArrivalReminder, type ReminderDefaults } from "./ArrivalReminder";
import { PartyRooms } from "./PartyRooms";

const devicesLabel = (n: number) => `${n} device${n === 1 ? "" : "s"}`;

/**
 * Admin guest list: summary lines (parties missing arrival details + "Remind missing guests", guests with
 * notifications on), search + filters ("Show only missing arrival", "Show only guests with no devices"), and two
 * views — one row per guest, or "By party" (one card per party). All derived from the cached admin guest list.
 */
export function GuestList({
  guests,
  timeZone = "Asia/Kolkata",
  onEdit,
  onRemoved,
  reminderDefaults,
  partyRooms = {},
}: {
  guests: GuestRecord[];
  timeZone?: string;
  onEdit?: (g: GuestRecord) => void;
  onRemoved?: (g: GuestRecord) => void;
  reminderDefaults?: ReminderDefaults;
  /** Every party's rooms by party key (party rooms); shown and edited in the "By party" view. */
  partyRooms?: Record<string, PartyRoom[]>;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<GuestFilters>({ query: "", onlyMissingArrival: false, onlyNoDevices: false });
  const [view, setView] = useState<"guests" | "parties">("guests");

  const missing = useMemo(() => missingArrivalParties(guests), [guests]);
  const devices = useMemo(() => deviceSummary(guests), [guests]);
  const shown = useMemo(() => filterGuests(guests, filters, timeZone), [guests, filters, timeZone]);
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
  const filtered = filters.query.trim() !== "" || filters.onlyMissingArrival || filters.onlyNoDevices;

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
        </div>
        <div role="group" aria-label="View" className="flex flex-wrap gap-2">
          <button type="button" className={`btn btn-sm ${view === "guests" ? "btn-gold" : "btn-outline"}`} aria-pressed={view === "guests"} onClick={() => setView("guests")}>
            Guests
          </button>
          <button type="button" className={`btn btn-sm ${view === "parties" ? "btn-gold" : "btn-outline"}`} aria-pressed={view === "parties"} onClick={() => setView("parties")}>
            By party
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
            const party = partyLabel(g.partyName, g.partySize);
            const arrival = arrivalLine(g, guests, timeZone);
            return (
              <li key={g.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-lg leading-snug">
                    {g.firstName} {g.lastName}
                    {g.role === "admin" ? <span className="chip chip-wedding ml-2 align-middle">Admin</span> : null}
                  </p>
                  <p className="text-sm text-ink-soft">
                    <span className="tabular-nums">{g.phone}</span>
                    {g.tags.length ? ` · ${g.tags.join(", ")}` : ""}
                    {g.accommodation.hotelName ? ` · ${g.accommodation.hotelName}` : ""}
                    {g.accommodation.roomNumber ? ` #${g.accommodation.roomNumber}` : ""}
                    {` · ${devicesLabel(g.pushSubscriptions)}`}
                    {g.lastLoginAt ? " · signed in" : ""}
                  </p>
                  {party || g.accommodation.extraBed ? (
                    <p className="text-sm text-ink-soft">
                      {party ? `Party: ${party}` : ""}
                      {party && g.accommodation.extraBed ? " · " : ""}
                      {g.accommodation.extraBed ? "Extra bed" : ""}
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
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(g)} aria-label={`Remove ${g.firstName} ${g.lastName}`}>
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="grid gap-4" aria-label="Parties">
          {groups.length === 0 ? <li className="card p-5 text-ink-soft italic">{filtered ? "No parties match." : "No guests yet."}</li> : null}
          {groups.map((p) => (
            <PartyCard key={p.key} party={p} onEdit={onEdit} rooms={(p.partyName && partyRooms[partyKey(p.partyName)!]) || []} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One party in the "By party" view: members, size vs. members on the list, extra beds, rooms, arrival, notifications. */
function PartyCard({ party: p, onEdit, rooms }: { party: PartyGroup; onEdit?: (g: GuestRecord) => void; rooms: PartyRoom[] }) {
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
            </span>
            {onEdit ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(m)} aria-label={`Edit ${m.firstName} ${m.lastName}`}>
                Edit
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {p.partyName ? <PartyRooms partyName={p.partyName} rooms={rooms} members={p.members} /> : null}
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
