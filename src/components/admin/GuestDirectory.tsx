"use client";

import { useMemo, useState } from "react";
import { directoryTotals, extraBedLabel, filterDirectory, floorText, groupDirectory, transportText, type DirectoryRow, type DirectoryView } from "@/lib/guest-directory";

const VIEWS: [DirectoryView, string][] = [
  ["party", "By party"],
  ["room", "By room"],
  ["hotel", "By hotel"],
  ["arrival", "By arrival"],
  ["departure", "By departure"],
  ["transport", "By transport"],
];

/** Leave-by time and return flight. */
function DepartureCell({ row: r, text }: { row: DirectoryRow; text: string }) {
  return (
    <td className="py-2 pr-3 whitespace-nowrap" data-testid="directory-departure">
      {r.departureSort ? text : <span className="text-ink-soft italic">{text}</span>}
    </td>
  );
}

/** The guest's (party's) arrival; "entered by …" when another member of the party entered it. */
function ArrivalCell({ row: r, text }: { row: DirectoryRow; text: string }) {
  return (
    <td className="py-2 pr-3 whitespace-nowrap" data-testid="directory-arrival" data-status={r.arrivalStatus}>
      {r.arrivalStatus === "missing" ? <span className="text-ink-soft italic">{text}</span> : text}
      {r.arrivalBy ? <span className="block text-xs whitespace-normal text-ink-soft">entered by {r.arrivalBy}</span> : null}
    </td>
  );
}

/**
 * Admin → Directory: every guest in one place (read-only). Group by party / room / hotel / arrival (landing day +
 * hour) / departure (leave-by day + hour) / transport (both ways, there only, back only, none), search on any field,
 * "Needs transport back" narrows to those who need a ride heading back. Totals (of the guests shown): how many are
 * coming to each event, need transport each way, and gave a leave-by time / return flight.
 * Rows are built on the server (`buildDirectory`) from the cached guest list and rooms.
 */
export function GuestDirectory({ rows, eventTitles = [] }: { rows: DirectoryRow[]; eventTitles?: string[] }) {
  const [view, setView] = useState<DirectoryView>("party");
  const [query, setQuery] = useState("");
  const [backOnly, setBackOnly] = useState(false);
  const shown = useMemo(() => filterDirectory(rows, query, { returnTransportOnly: backOnly }), [rows, query, backOnly]);
  const narrowed = !!query.trim() || backOnly;
  const totals = useMemo(() => directoryTotals(shown, eventTitles), [shown, eventTitles]);
  const groups = useMemo(() => groupDirectory(shown, view), [shown, view]);

  return (
    <div className="grid gap-4" data-testid="guest-directory" data-view={view}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl">
          Directory <span className="text-base text-ink-soft">({rows.length})</span>
        </h2>
        <label className="field w-full sm:w-64">
          <span className="sr-only">Search the directory</span>
          <input className="input" type="search" placeholder="Search name, party, room, hotel, flight…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm sm:p-5">
        <div role="group" aria-label="Group by" className="flex flex-wrap gap-2">
          {VIEWS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`btn btn-sm ${view === v ? "btn-gold" : "btn-outline"}`}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={backOnly} onChange={(e) => setBackOnly(e.target.checked)} data-testid="directory-back-only" />
          <span>Needs transport back</span>
        </label>
        <p className="text-ink-soft" data-testid="directory-count" data-count={shown.length}>
          {narrowed ? `${shown.length} of ${rows.length} guests match` : `${rows.length} guests`}
        </p>
      </div>

      <dl className="card grid gap-x-6 gap-y-1 p-4 text-sm sm:grid-cols-2 sm:p-5" data-testid="directory-totals">
        <div>
          <dt className="text-[0.7rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Coming to</dt>
          <dd data-testid="directory-totals-events">
            {totals.events.map((e) => `${e.title} ${e.coming}`).join(" · ") || "No events"}
            {totals.eventsNotAnswered ? <span className="text-ink-soft"> · not answered {totals.eventsNotAnswered}</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-[0.7rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Transport</dt>
          <dd data-testid="directory-totals-transport">
            Getting there {totals.transport.yes} · no {totals.transport.no}
            {totals.transport.notAnswered ? <span className="text-ink-soft"> · not answered {totals.transport.notAnswered}</span> : null}
          </dd>
          <dd data-testid="directory-totals-return-transport">
            Heading back {totals.returnTransport.yes} · no {totals.returnTransport.no}
            {totals.returnTransport.notAnswered ? <span className="text-ink-soft"> · not answered {totals.returnTransport.notAnswered}</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-[0.7rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Departures</dt>
          <dd data-testid="directory-totals-departures">
            Leave-by times {totals.departures.leaveBy} · return flights {totals.departures.flights}
          </dd>
        </div>
      </dl>

      {groups.length === 0 ? <p className="card p-5 text-sm text-ink-soft italic">{rows.length ? "No guests match." : "No guests yet."}</p> : null}

      {groups.map((g) => (
        <section key={g.key} className="card min-w-0 p-4 sm:p-5" aria-label={g.title} data-testid="directory-group" data-group={g.title}>
          <h3 className="mb-3 text-lg">
            {g.title}
            {g.subtitle ? (
              <span className="text-base text-ink-soft" data-testid="directory-party-count">
                {" "}
                · {g.subtitle}
              </span>
            ) : null}{" "}
            <span className="text-sm text-ink-soft">({g.rows.length})</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem] text-left text-sm">
              <thead className="text-[0.7rem] tracking-[0.12em] text-ink-soft uppercase">
                <tr>
                  {view !== "party" ? <th className="py-1 pr-3 font-semibold">Party</th> : null}
                  <th className="py-1 pr-3 font-semibold">Guest</th>
                  {view === "arrival" ? <th className="py-1 pr-3 font-semibold">Lands</th> : null}
                  {view === "departure" ? <th className="py-1 pr-3 font-semibold">Leaves</th> : null}
                  {view !== "room" ? <th className="py-1 pr-3 font-semibold">Room</th> : null}
                  <th className="py-1 pr-3 font-semibold">Shared</th>
                  <th className="py-1 pr-3 font-semibold">Extra bed</th>
                  <th className="py-1 pr-3 font-semibold">Floor</th>
                  {view !== "hotel" ? <th className="py-1 pr-3 font-semibold">Hotel</th> : null}
                  {view !== "arrival" ? <th className="py-1 pr-3 font-semibold">Arrival</th> : null}
                  {view !== "departure" ? <th className="py-1 pr-3 font-semibold">Departure</th> : null}
                  <th className="py-1 pr-3 font-semibold">Coming to</th>
                  <th className="py-1 font-semibold">Transport</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-soft)]">
                {g.rows.map((r) => (
                  <tr key={r.guestId} data-testid="directory-row" data-guest-id={r.guestId} data-first-floor={r.floor === 1 ? "true" : "false"}>
                    {view !== "party" ? (
                      <td className="py-2 pr-3">
                        {r.partyName ?? <span className="text-ink-soft italic">—</span>}
                        {r.partyCount ? <span className="block text-xs text-ink-soft">{r.partyCount}</span> : null}
                      </td>
                    ) : null}
                    <td className="py-2 pr-3 font-medium">{r.name}</td>
                    {view === "arrival" ? <ArrivalCell row={r} text={r.arrivalShort} /> : null}
                    {view === "departure" ? <DepartureCell row={r} text={r.departureShort} /> : null}
                    {view !== "room" ? (
                      <td className="py-2 pr-3">{r.roomText ?? <span className="text-ink-soft italic">Not assigned</span>}</td>
                    ) : null}
                    <td className="py-2 pr-3">{r.shared ? <span title={r.sharedWith ?? undefined}>Shared · {r.sharedWith}</span> : "No"}</td>
                    <td className="py-2 pr-3" data-testid="directory-extra-bed">{extraBedLabel(r.extraBed)}</td>
                    <td className="py-2 pr-3">
                      {r.floor === 1 ? (
                        <span className="chip chip-wedding">First floor</span>
                      ) : r.floor == null ? (
                        <span className="text-ink-soft">Not known</span>
                      ) : (
                        floorText(r.floor)
                      )}
                    </td>
                    {view !== "hotel" ? <td className="py-2 pr-3">{r.hotel}</td> : null}
                    {view !== "arrival" ? <ArrivalCell row={r} text={r.arrivalText} /> : null}
                    {view !== "departure" ? <DepartureCell row={r} text={r.departureText} /> : null}
                    <td className="py-2 pr-3" data-testid="directory-events">
                      {r.events == null ? <span className="text-ink-soft italic">{r.eventsText}</span> : r.eventsText}
                    </td>
                    <td className="py-2 whitespace-nowrap" data-testid="directory-transport" data-there={String(r.transport)} data-back={String(r.returnTransport)}>
                      {r.transport == null && r.returnTransport == null ? <span className="text-ink-soft italic">{transportText(r)}</span> : transportText(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
