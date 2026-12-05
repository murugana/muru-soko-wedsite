"use client";

import { useId, useMemo, useState } from "react";
import { fullName } from "@/lib/room-needs";
import type { GuestRecord } from "@/lib/types";

/**
 * "Shares a room with": other guests as chips (stored as guest ids). Guests are picked from the guest list — a typed
 * name that isn't exactly one guest is not added. Two guests with the same name are told apart by their party.
 */
export function RoomsWithPicker({
  value,
  onChange,
  guests,
  selfId,
  error,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  guests: readonly GuestRecord[];
  selfId?: string;
  error?: string;
}) {
  const listId = useId();
  const inputId = useId();
  const [text, setText] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  // Option label → guest id (a name shared by several guests gets the party name added).
  const options = useMemo(() => {
    const others = guests.filter((g) => g.id !== selfId);
    const count = new Map<string, number>();
    for (const g of others) count.set(fullName(g).toLowerCase(), (count.get(fullName(g).toLowerCase()) ?? 0) + 1);
    return others.map((g) => {
      const name = fullName(g);
      const label = (count.get(name.toLowerCase()) ?? 0) > 1 ? `${name} (${g.partyName ?? "no party"})` : name;
      return { id: g.id, label };
    });
  }, [guests, selfId]);
  const nameOf = (id: string) => {
    const g = guests.find((x) => x.id === id);
    return g ? fullName(g) : "Removed guest";
  };

  const tryAdd = (raw: string, explicit: boolean) => {
    const want = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (!want) return false;
    const found = options.filter((o) => o.label.toLowerCase() === want);
    if (found.length !== 1) {
      if (explicit) setHint("Pick a guest from the list");
      return false;
    }
    if (!value.includes(found[0].id)) onChange([...value, found[0].id]);
    setText("");
    setHint(null);
    return true;
  };

  return (
    <div className="field" data-testid="rooms-with-picker">
      <label htmlFor={inputId}>Shares a room with (other guests)</label>
      {value.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Shares a room with">
          {value.map((id) => (
            <li key={id} className="chip" data-testid="rooms-with-chip">
              {nameOf(id)}
              <button type="button" className="text-ink-soft hover:text-ink" aria-label={`Remove ${nameOf(id)}`} onClick={() => onChange(value.filter((x) => x !== id))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        id={inputId}
        className="input"
        list={listId}
        autoComplete="off"
        placeholder="Start typing a guest's name"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setHint(null);
          // Picking from the suggestions fills the whole name: add it straight away.
          tryAdd(e.target.value, false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            tryAdd(text, true);
          }
        }}
        onBlur={() => {
          if (text.trim() && !tryAdd(text, true)) return;
        }}
        aria-invalid={hint || error ? true : undefined}
      />
      <datalist id={listId}>
        {options
          .filter((o) => !value.includes(o.id))
          .map((o) => (
            <option key={o.id} value={o.label} />
          ))}
      </datalist>
      {hint || error ? <span className="error-text">{hint ?? error}</span> : null}
    </div>
  );
}
