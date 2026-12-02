"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  apiErrorMessage,
  buildEventPayload,
  EMPTY_EVENT_FORM,
  EMPTY_INVITATION_OPTIONS,
  eventToFormValues,
  REMINDER_OPTIONS,
  type EventFormValues,
  type InvitationOptions,
} from "@/lib/admin-forms";
import { CATEGORY_LABEL, EVENT_CATEGORIES, type EventCategory, type WeddingEvent } from "@/lib/types";
import { InvitationPicker } from "./InvitationPicker";
import { ADMIN_TEST_AUDIENCE } from "@/lib/invitations";

/** Create / edit an event. Times are entered in the wedding zone (IST) and sent as UTC ISO. */
export function EventForm({
  event,
  timeZone,
  onDone,
  invitationOptions = EMPTY_INVITATION_OPTIONS,
}: {
  /** Existing event to edit; omit to create. */
  event?: WeddingEvent | null;
  timeZone: string;
  onDone?: (saved: WeddingEvent | null) => void;
  /** The invitation list (content/invitations.json) + guest counts, from the server. */
  invitationOptions?: InvitationOptions;
}) {
  const router = useRouter();
  const [values, setValues] = useState<EventFormValues>(() =>
    event ? eventToFormValues(event, timeZone) : EMPTY_EVENT_FORM,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // Typing before hydration is lost when React takes over the inputs; mark when the form is live.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const { payload, errors: errs } = buildEventPayload(values, timeZone);
    setErrors(errs);
    if (!payload) return;
    setSaving(true);
    try {
      const res = await fetch(event ? `/api/admin/events/${encodeURIComponent(event.id)}` : "/api/admin/events", {
        method: event ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: await apiErrorMessage(res, "Could not save the event") });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { event?: WeddingEvent };
      setMessage({ kind: "ok", text: event ? "Event updated." : "Event created." });
      if (!event) setValues(EMPTY_EVENT_FORM);
      router.refresh();
      onDone?.(body.event ?? null);
    } catch {
      setMessage({ kind: "error", text: "Network error — please try again." });
    } finally {
      setSaving(false);
    }
  }

  const err = (k: string) =>
    errors[k] ? (
      <span id={`ev-${k}-error`} className="error-text">
        {errors[k]}
      </span>
    ) : null;
  const invalid = (k: string) => (errors[k] ? { "aria-invalid": true, "aria-describedby": `ev-${k}-error` } : {});

  return (
    <form data-testid="admin-event-form" data-hydrated={hydrated ? "true" : undefined} onSubmit={onSubmit} noValidate className="grid gap-5" aria-label={event ? `Edit ${event.title}` : "New event"}>
      <label className="field">
        <span>Title</span>
        <input className="input" name="title" value={values.title} onChange={(e) => set("title", e.target.value)} {...invalid("title")} />
        {err("title")}
      </label>
      <label className="field">
        <span>Description</span>
        <textarea className="input" name="description" value={values.description} onChange={(e) => set("description", e.target.value)} rows={3} />
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Category</span>
          <select className="input" name="category" value={values.category} onChange={(e) => set("category", e.target.value as EventCategory)}>
            {EVENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Dress code</span>
          <input className="input" name="dressCode" value={values.dressCode} onChange={(e) => set("dressCode", e.target.value)} />
        </label>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Starts (IST)</span>
          <input
            className="input"
            type="datetime-local"
            name="startsAt"
            value={values.startsAtLocal}
            onChange={(e) => set("startsAtLocal", e.target.value)}
            {...invalid("startsAt")}
          />
          {err("startsAt")}
        </label>
        <label className="field">
          <span>Ends (IST, optional)</span>
          <input
            className="input"
            type="datetime-local"
            name="endsAt"
            value={values.endsAtLocal}
            onChange={(e) => set("endsAtLocal", e.target.value)}
            {...invalid("endsAt")}
          />
          {err("endsAt")}
        </label>
      </div>
      <label className="field">
        <span>Venue</span>
        <input className="input" name="venueName" value={values.venueName} onChange={(e) => set("venueName", e.target.value)} {...invalid("venueName")} />
        {err("venueName")}
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Venue address</span>
          <input className="input" name="venueAddress" value={values.venueAddress} onChange={(e) => set("venueAddress", e.target.value)} />
        </label>
        <label className="field">
          <span>Map link</span>
          <input className="input" type="url" name="mapUrl" value={values.mapUrl} onChange={(e) => set("mapUrl", e.target.value)} {...invalid("mapUrl")} />
          {err("mapUrl")}
        </label>
      </div>
      <InvitationPicker
        legend="Invitations"
        name="event"
        kind="event"
        invitations={invitationOptions.invitations}
        options={invitationOptions}
        selected={values.audience}
        onChange={(audience) => setValues((v) => ({ ...v, audience }))}
        error={errors.audience}
      />
      {values.audience.includes(ADMIN_TEST_AUDIENCE) ? (
        <p className="-mt-3 text-sm text-ink-soft">Admin test event: only admins see it.</p>
      ) : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Reminder</span>
          <select
            className="input"
            name="reminderMinutesBefore"
            value={values.reminderMinutesBefore}
            onChange={(e) => set("reminderMinutesBefore", e.target.value)}
          >
            {REMINDER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-1 sm:grid-cols-3">
        <label className="check">
          <input type="checkbox" name="onProperty" checked={values.onProperty} onChange={(e) => set("onProperty", e.target.checked)} />
          At the resort
        </label>
        <label className="check">
          <input type="checkbox" name="published" checked={values.published} onChange={(e) => set("published", e.target.checked)} />
          Published
        </label>
        <label className="check">
          <input type="checkbox" name="notify" checked={values.notify} onChange={(e) => set("notify", e.target.checked)} />
          Notify guests about this change
        </label>
      </div>
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {message.text}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-gold" disabled={saving || !hydrated}>
          {saving ? "Saving…" : event ? "Save changes" : "Create event"}
        </button>
        {onDone ? (
          <button type="button" className="btn btn-ghost" onClick={() => onDone(null)}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
