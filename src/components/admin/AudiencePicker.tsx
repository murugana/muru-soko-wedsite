"use client";

import { useId, useState } from "react";
import { audienceReach, guestCount, type AudienceMode, type AudienceOptions } from "@/lib/admin-forms";

/** Show a filter box above the tag list once it gets this long. */
const FILTER_FROM = 8;

/**
 * "Who is this for?" — Everyone, or guests carrying one of the chosen tags. The tags are the ones that exist on
 * guests (from the server), each with the number of guests it reaches; tags already chosen but no longer on any
 * guest stay listed (0 guests) so editing never drops them silently. Native radios + checkboxes: works with
 * VoiceOver/TalkBack, the keyboard, and big touch targets via `.check`.
 */
export function AudiencePicker({
  legend,
  name,
  options,
  mode,
  tags,
  onChange,
  error,
}: {
  legend: string;
  /** Prefix for input names / ids (one picker per form). */
  name: string;
  options: AudienceOptions;
  mode: AudienceMode;
  tags: string[];
  onChange: (mode: AudienceMode, tags: string[]) => void;
  error?: string;
}) {
  const id = useId();
  const [filter, setFilter] = useState("");
  const known = new Map(options.tags.map((t) => [t.tag, t.guests]));
  const all = [...options.tags, ...tags.filter((t) => !known.has(t)).map((tag) => ({ tag, guests: 0 }))];
  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter((t) => t.tag.includes(q) || tags.includes(t.tag)) : all;
  const reach = mode === "everyone" ? options.total : audienceReach(options, tags);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  function toggle(tag: string, on: boolean) {
    const current = mode === "tags" ? tags : [];
    const next = on ? [...current.filter((t) => t !== tag), tag] : current.filter((t) => t !== tag);
    onChange("tags", next);
  }

  return (
    <fieldset
      className="grid gap-1"
      data-testid={`${name}-audience`}
      aria-describedby={[hintId, error ? errorId : ""].filter(Boolean).join(" ")}
    >
      <legend className="mb-1 text-[0.72rem] font-semibold tracking-[0.18em] text-ink-soft uppercase">{legend}</legend>
      <label className="check">
        <input type="radio" name={`${name}-audience-mode`} value="everyone" checked={mode === "everyone"} onChange={() => onChange("everyone", [])} />
        Everyone ({guestCount(options.total)})
      </label>
      <label className="check">
        <input type="radio" name={`${name}-audience-mode`} value="tags" checked={mode === "tags"} onChange={() => onChange("tags", tags)} />
        Only guests with these tags
      </label>
      {all.length === 0 ? (
        <p className="pl-7 text-sm text-ink-soft italic">No guest has a tag yet.</p>
      ) : (
        <div className="grid gap-1 pl-7">
          {all.length >= FILTER_FROM ? (
            <label className="field mb-1">
              <span>Find a tag</span>
              <input className="input" type="search" name={`${name}-tag-filter`} value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" />
            </label>
          ) : null}
          <ul className="grid gap-x-4 sm:grid-cols-2" aria-label={`${legend}: tags`}>
            {shown.map(({ tag, guests }) => (
              <li key={tag}>
                <label className="check">
                  <input type="checkbox" name={`${name}-audience`} value={tag} checked={mode === "tags" && tags.includes(tag)} onChange={(e) => toggle(tag, e.target.checked)} />
                  <span className="min-w-0 break-words">
                    {tag} ({guestCount(guests)})
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 ? <li className="text-sm text-ink-soft italic">No tag matches “{filter}”.</li> : null}
          </ul>
        </div>
      )}
      <p id={hintId} className="text-sm text-ink-soft">
        <span data-testid={`${name}-audience-reach`}>
          {mode === "tags" && tags.length === 0 ? "Tick at least one tag." : `Reaches ${guestCount(reach)}`}
          {mode === "tags" && tags.length > 0 ? ` tagged ${tags.join(" or ")}.` : mode === "everyone" ? "." : ""}
        </span>{" "}
        To make a new tag, add it to guests in the Guests tab (one at a time or "Add or update many guests"); it then appears here.
      </p>
      {error ? (
        <span id={errorId} className="error-text">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}
