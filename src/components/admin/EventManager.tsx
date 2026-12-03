"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage, EMPTY_INVITATION_OPTIONS, type InvitationOptions } from "@/lib/admin-forms";
import { invitationLabel } from "@/lib/invitations";
import { formatDateTimeShort } from "@/lib/time";
import { CATEGORY_LABEL, type WeddingEvent } from "@/lib/types";
import { EventForm } from "./EventForm";
import { useReadOnly } from "./ReadOnly";

/** Admin list of all events (incl. unpublished) with create / edit / delete. */
export function EventManager({
  events,
  timeZone,
  invitationOptions = EMPTY_INVITATION_OPTIONS,
}: {
  events: WeddingEvent[];
  timeZone: string;
  /** The invitation list + guest counts for the event form's Invitations picker. */
  invitationOptions?: InvitationOptions;
}) {
  const router = useRouter();
  // null = the form creates a new event; otherwise it edits this one.
  const [editing, setEditing] = useState<WeddingEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readOnly = useReadOnly();

  async function remove(e: WeddingEvent) {
    if (!window.confirm(`Delete “${e.title}”? This cannot be undone.`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/events/${encodeURIComponent(e.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not delete the event"));
      if (editing?.id === e.id) setEditing(null);
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    }
  }

  return (
    <div className="grid gap-6">
      {readOnly ? null : (
      <section className="card p-5 sm:p-8" aria-labelledby="event-form-title">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 id="event-form-title" className="text-2xl">
            {editing ? `Edit “${editing.title}”` : "New event"}
          </h2>
          {editing ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              + New instead
            </button>
          ) : null}
        </div>
        <EventForm
          key={editing ? editing.id + editing.updatedAt : "new"}
          event={editing}
          timeZone={timeZone}
          invitationOptions={invitationOptions}
          onDone={editing ? () => setEditing(null) : undefined}
        />
      </section>
      )}

      <h2 className="mt-4 text-2xl">
        All events <span className="text-base text-ink-soft">({events.length})</span>
      </h2>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}

      <ul className="card divide-y divide-[var(--line-soft)]">
        {events.length === 0 ? <li className="p-5 text-ink-soft italic">No events yet.</li> : null}
        {events.map((e) => (
          <li key={e.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="min-w-0">
              <p className="text-lg leading-snug">
                {e.title}{" "}
                {!e.published ? <span className="chip chip-logistics ml-1 align-middle">Draft</span> : null}
              </p>
              <p className="text-sm text-ink-soft">
                {formatDateTimeShort(e.startsAt, timeZone)} IST · {CATEGORY_LABEL[e.category]} · {e.venueName}
                {` · ${e.audience.length ? e.audience.map((k) => invitationLabel(k, invitationOptions.invitations)).join(", ") : "no invitation (only “all”)"}`}
              </p>
            </div>
            {readOnly ? null : (
            <div className="flex shrink-0 gap-2">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => {
                  setEditing(e);
                  // No explicit behavior: follow the CSS scroll-behavior (smooth, but instant with prefers-reduced-motion).
                  window.scrollTo({ top: 0 });
                }} aria-label={`Edit ${e.title}`}>
                Edit
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(e)} aria-label={`Delete ${e.title}`}>
                Delete
              </button>
            </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
