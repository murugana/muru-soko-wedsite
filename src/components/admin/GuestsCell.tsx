"use client";

import { useMemo, useState } from "react";
import { fullName } from "@/lib/room-needs";
import type { GuestRecord } from "@/lib/types";

const loose = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Guest table cell for "Rooms with": a dropdown of the guest list (tick guests; a filter narrows the list), so only real
 * guests can be chosen. The cell holds their full names, comma-separated (the same as the spreadsheet column); a pasted
 * name that isn't a guest shows in red and the server rejects it on preview.
 */
export function GuestsCell({
  value,
  onChange,
  guests,
  selfId,
  label,
  invalid,
  describedBy,
}: {
  value: string;
  onChange: (v: string) => void;
  guests: readonly GuestRecord[];
  selfId?: string;
  label: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [filter, setFilter] = useState("");
  const chosen = value.split(/[,;]/).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  const names = useMemo(
    () =>
      guests
        .filter((g) => g.id !== selfId)
        .map(fullName)
        .sort((a, b) => a.localeCompare(b)),
    [guests, selfId],
  );
  const known = new Set(names.map(loose));
  const isChosen = (n: string) => chosen.some((c) => loose(c) === loose(n));
  const toggle = (n: string) => onChange((isChosen(n) ? chosen.filter((c) => loose(c) !== loose(n)) : [...chosen, n]).join(", "));
  const shown = names.filter((n) => !filter.trim() || loose(n).includes(loose(filter)));

  return (
    <details className="relative" data-testid="guests-cell">
      <summary className="input cursor-pointer list-none" aria-invalid={invalid ? true : undefined} aria-describedby={describedBy}>
        {/* Named by its content (label + visible names), so the accessible name contains what's shown. */}
        <span className="sr-only">{label}: </span>
        {chosen.length ? (
          chosen.map((c) => (
            <span key={c} className={known.has(loose(c)) ? "mr-1 inline-block" : "mr-1 inline-block text-rose"} data-testid="guests-cell-name">
              {c}
              {chosen[chosen.length - 1] === c ? "" : ","}
            </span>
          ))
        ) : (
          <span className="text-ink-soft">Choose…</span>
        )}
      </summary>
      <div className="card absolute z-20 mt-1 grid max-h-72 w-72 gap-1 overflow-auto p-2 text-sm" role="group" aria-label={`${label}: guests`}>
        <input className="input" placeholder="Filter guests" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`${label}: filter`} />
        {shown.map((n) => (
          <label key={n} className="check">
            <input type="checkbox" checked={isChosen(n)} onChange={() => toggle(n)} />
            {n}
          </label>
        ))}
        {shown.length === 0 ? <p className="text-ink-soft italic">No guest matches.</p> : null}
      </div>
    </details>
  );
}
