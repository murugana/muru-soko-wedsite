"use client";

import { useId } from "react";
import { eventReach, guestCount, notifyReach, type InvitationOptions } from "@/lib/admin-forms";
import { NO_INVITATION, NO_INVITATION_LABEL, NO_INVITATION_NOTE, type Invitation } from "@/lib/invitations";

/**
 * Invitation checkboxes (native checkboxes in a fieldset: VoiceOver/TalkBack, keyboard, big touch targets via `.check`).
 * - `event`: who sees an event — every invitation; reach = guests who can see it.
 * - `notify`: who a notification goes to — every invitation plus "No invitation set"; exact match, with the number of
 *   guests holding each; reach = guests it goes to. Nothing ticked = nothing to send.
 * - `guest`: a guest's own invitations (no counts), with a "Select all" button; none ticked = reception only.
 */
export function InvitationPicker({
  legend,
  name,
  kind,
  invitations,
  options,
  selected,
  onChange,
  error,
}: {
  legend: string;
  /** Prefix for input names / test ids (one picker per form). */
  name: string;
  kind: "event" | "notify" | "guest";
  invitations: readonly Invitation[];
  /** Guest counts (event / notify pickers). */
  options?: InvitationOptions;
  selected: string[];
  onChange: (keys: string[]) => void;
  error?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const choices: { key: string; label: string; description: string }[] = [
    ...invitations,
    ...(kind === "notify" ? [{ key: NO_INVITATION, label: NO_INVITATION_LABEL, description: "Guests with no invitation set (they see the reception only)." }] : []),
  ];
  // Keep the list order whatever order the boxes were ticked in.
  const order = (keys: string[]) => choices.map((c) => c.key).filter((k) => keys.includes(k)).concat(keys.filter((k) => !choices.some((c) => c.key === k)));
  const toggle = (key: string, on: boolean) => onChange(order(on ? [...selected.filter((k) => k !== key), key] : selected.filter((k) => k !== key)));

  let hint: string;
  if (kind === "guest") hint = selected.length === 0 ? NO_INVITATION_NOTE + "." : "Guests see the events for any of their invitations.";
  else if (kind === "event") hint = selected.length === 0 ? "Tick at least one invitation." : `Seen by ${guestCount(options ? eventReach(options, selected) : 0)}.`;
  else hint = selected.length === 0 ? "Tick at least one invitation to send to." : `Reaches ${guestCount(options ? notifyReach(options, selected) : 0)}.`;

  return (
    <fieldset className="grid gap-1" data-testid={`${name}-invitations`} aria-describedby={[hintId, error ? errorId : ""].filter(Boolean).join(" ")}>
      <legend className="mb-1 text-[0.72rem] font-semibold tracking-[0.18em] text-ink-soft uppercase">{legend}</legend>
      <ul className="grid gap-x-4 sm:grid-cols-2" aria-label={`${legend}: invitations`}>
        {choices.map((c) => (
          <li key={c.key}>
            <label className="check" title={c.description || undefined}>
              <input type="checkbox" name={`${name}-invitation`} value={c.key} checked={selected.includes(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
              <span className="min-w-0 break-words">
                {c.label}
                {kind === "notify" && options ? ` (${guestCount(options.counts[c.key] ?? 0)})` : ""}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {kind === "guest" ? (
        <div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid={`${name}-invitations-select-all`}
            disabled={choices.every((c) => selected.includes(c.key))}
            onClick={() => onChange(order([...selected, ...choices.map((c) => c.key).filter((k) => !selected.includes(k))]))}
          >
            Select all
          </button>
        </div>
      ) : null}
      <p id={hintId} className="text-sm text-ink-soft">
        <span data-testid={`${name}-invitation-reach`}>{hint}</span>
      </p>
      {error ? (
        <span id={errorId} className="error-text">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}
