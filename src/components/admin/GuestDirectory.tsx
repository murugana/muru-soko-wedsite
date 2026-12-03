"use client";

import { useMemo, useState } from "react";
import { filterDirectory, floorText, groupDirectory, type DirectoryRow, type DirectoryView } from "@/lib/guest-directory";

const VIEWS: [DirectoryView, string][] = [
  ["party", "By party"],
  ["room", "By room"],
  ["hotel", "By hotel"],
];

const yesNo = (v: boolean | null) => (v == null ? "Not known" : v ? "Yes" : "No");

/**
 * Admin → Directory: every guest in one place (read-only). Group by party / room / hotel, search on any field.
 * Rows are built on the server (`buildDirectory`) from the cached guest list and rooms.
 */
export function GuestDirectory({ rows }: { rows: DirectoryRow[] }) {
  const [view, setView] = useState<DirectoryView>("party");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterDirectory(rows, query), [rows, query]);
  const groups = useMemo(() => groupDirectory(shown, view), [shown, view]);

  return (
    <div className="grid gap-4" data-testid="guest-directory" data-view={view}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl">
          Directory <span className="text-base text-ink-soft">({rows.length})</span>
        </h2>
        <label className="field w-full sm:w-64">
          <span className="sr-only">Search the directory</span>
          <input className="input" type="search" placeholder="Search name, party, room, hotel…" value={query} onChange={(e) => setQuery(e.target.value)} />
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
        <p className="text-ink-soft" data-testid="directory-count" data-count={shown.length}>
          {query.trim() ? `${shown.length} of ${rows.length} guests match` : `${rows.length} guests`}
        </p>
      </div>

      {groups.length === 0 ? <p className="card p-5 text-sm text-ink-soft italic">{rows.length ? "No guests match." : "No guests yet."}</p> : null}

      {groups.map((g) => (
        <section key={g.key} className="card min-w-0 p-4 sm:p-5" aria-label={g.title} data-testid="directory-group" data-group={g.title}>
          <h3 className="mb-3 text-lg">
            {g.title} <span className="text-sm text-ink-soft">({g.rows.length})</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-[0.7rem] tracking-[0.12em] text-ink-soft uppercase">
                <tr>
                  {view !== "party" ? <th className="py-1 pr-3 font-semibold">Party</th> : null}
                  <th className="py-1 pr-3 font-semibold">Guest</th>
                  {view !== "room" ? <th className="py-1 pr-3 font-semibold">Room</th> : null}
                  <th className="py-1 pr-3 font-semibold">Shared</th>
                  <th className="py-1 pr-3 font-semibold">Extra bed</th>
                  <th className="py-1 pr-3 font-semibold">Floor</th>
                  {view !== "hotel" ? <th className="py-1 font-semibold">Hotel</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-soft)]">
                {g.rows.map((r) => (
                  <tr key={r.guestId} data-testid="directory-row" data-guest-id={r.guestId} data-first-floor={r.floor === 1 ? "true" : "false"}>
                    {view !== "party" ? <td className="py-2 pr-3">{r.partyName ?? <span className="text-ink-soft italic">—</span>}</td> : null}
                    <td className="py-2 pr-3 font-medium">{r.name}</td>
                    {view !== "room" ? (
                      <td className="py-2 pr-3">{r.roomText ?? <span className="text-ink-soft italic">{r.partyRoomsNote ?? "Not assigned"}</span>}</td>
                    ) : null}
                    <td className="py-2 pr-3">{r.shared ? <span title={r.sharedWith ?? undefined}>Shared · {r.sharedWith}</span> : "No"}</td>
                    <td className="py-2 pr-3">{yesNo(r.extraBed)}</td>
                    <td className="py-2 pr-3">
                      {r.floor === 1 ? (
                        <span className="chip chip-wedding">First floor</span>
                      ) : r.floor == null ? (
                        <span className="text-ink-soft">Not known</span>
                      ) : (
                        floorText(r.floor)
                      )}
                    </td>
                    {view !== "hotel" ? <td className="py-2">{r.hotel}</td> : null}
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
