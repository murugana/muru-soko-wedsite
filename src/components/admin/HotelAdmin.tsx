"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage, buildHotelPayload, EMPTY_HOTEL_FORM, hotelToForm, type HotelFormValues } from "@/lib/admin-forms";
import { hotelMapLink } from "@/lib/hotels";
import type { HotelRecord } from "@/lib/types";
import { useReadOnly } from "./ReadOnly";

/** Admin list of hotels with create / edit / delete (admin page → Hotels tab). */
export function HotelManager({ hotels }: { hotels: HotelRecord[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<HotelRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readOnly = useReadOnly();

  async function remove(h: HotelRecord) {
    const linked = h.guests ? ` ${h.guests} guest${h.guests === 1 ? "" : "s"} will no longer have a hotel.` : "";
    if (!window.confirm(`Delete “${h.name}”?${linked}`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/hotels/${encodeURIComponent(h.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not delete the hotel"));
      if (editing?.id === h.id) setEditing(null);
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    }
  }

  return (
    <div className="grid gap-6">
      {readOnly ? null : (
      <section className="card p-5 sm:p-8" aria-labelledby="hotel-form-title">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 id="hotel-form-title" className="text-2xl">
            {editing ? `Edit “${editing.name}”` : "New hotel"}
          </h2>
          {editing ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              + New instead
            </button>
          ) : null}
        </div>
        <HotelForm key={editing ? editing.id : "new"} hotel={editing} onDone={editing ? () => setEditing(null) : undefined} />
      </section>
      )}

      <h2 className="mt-4 text-2xl">
        All hotels <span className="text-base text-ink-soft">({hotels.length})</span>
      </h2>
      <p className="-mt-3 text-sm text-ink-soft">
        Guests are linked by the hotel name on their record (Guests tab, one at a time or many). A new name there adds a hotel here for you to
        fill in.
      </p>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      <ul className="card divide-y divide-[var(--line-soft)]">
        {hotels.length === 0 ? <li className="p-5 text-ink-soft italic">No hotels yet.</li> : null}
        {hotels.map((h) => {
          const link = hotelMapLink(h);
          return (
            <li key={h.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="min-w-0">
                <p className="text-lg leading-snug">{h.name}</p>
                <p className="text-sm text-ink-soft">
                  {h.address ?? <span className="italic">No address yet</span>}
                  {` · ${h.guests} guest${h.guests === 1 ? "" : "s"}`}
                  {link ? (
                    <>
                      {" · "}
                      <a className="link" href={link} target="_blank" rel="noopener noreferrer">
                        Map
                      </a>
                    </>
                  ) : null}
                </p>
              </div>
              {readOnly ? null : (
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setEditing(h);
                    // No explicit behavior: follow the CSS scroll-behavior (smooth, but instant with prefers-reduced-motion).
                    window.scrollTo({ top: 0 });
                  }}
                  aria-label={`Edit ${h.name}`}
                >
                  Edit
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(h)} aria-label={`Delete ${h.name}`}>
                  Delete
                </button>
              </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function HotelForm({ hotel, onDone }: { hotel: HotelRecord | null; onDone?: () => void }) {
  const router = useRouter();
  const [v, setV] = useState<HotelFormValues>(hotel ? hotelToForm(hotel) : EMPTY_HOTEL_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // Typing before hydration is lost when React takes over the inputs; mark when the form is live.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const set = (k: keyof HotelFormValues, val: string) => setV((s) => ({ ...s, [k]: val }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const { payload, errors: errs } = buildHotelPayload(v);
    setErrors(errs);
    if (!payload) return;
    setSaving(true);
    try {
      const res = await fetch(hotel ? `/api/admin/hotels/${encodeURIComponent(hotel.id)}` : "/api/admin/hotels", {
        method: hotel ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return setMsg({ kind: "error", text: await apiErrorMessage(res, "Could not save the hotel") });
      setMsg({ kind: "ok", text: hotel ? "Hotel saved." : `Added ${payload.name}.` });
      if (!hotel) setV(EMPTY_HOTEL_FORM);
      router.refresh();
      onDone?.();
    } catch {
      setMsg({ kind: "error", text: "Network error — please try again." });
    } finally {
      setSaving(false);
    }
  }

  const field = (k: keyof HotelFormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        name={k}
        value={v[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={errors[k] ? true : undefined}
        {...props}
      />
      {errors[k] ? <span className="error-text">{errors[k]}</span> : null}
    </label>
  );

  return (
    <form data-testid="admin-hotel-form" data-hydrated={hydrated ? "true" : undefined} onSubmit={onSubmit} noValidate className="grid gap-5" aria-label={hotel ? `Edit ${hotel.name}` : "New hotel"}>
      {field("name", "Name")}
      {field("address", "Address")}
      {field("mapUrl", "Google Maps link", { type: "url", inputMode: "url", placeholder: "https://maps.app.goo.gl/…" })}
      <div className="grid gap-5 sm:grid-cols-2">
        {field("latitude", "Latitude", { inputMode: "decimal", placeholder: "12.7924 (or paste “12.79, 80.24”)" })}
        {field("longitude", "Longitude", { inputMode: "decimal", placeholder: "80.2408" })}
      </div>
      {field("phone", "Phone", { type: "tel", inputMode: "tel" })}
      <p className="-mb-2 text-sm text-ink-soft">For hotels away from the wedding venue (guests there see a “Getting to the venue” section):</p>
      {field("venueTravel", "Getting to the venue", { placeholder: "3 km away, about 7–10 minutes depending on traffic" })}
      {field("venueDirectionsUrl", "Directions to the venue (Google Maps link)", { type: "url", inputMode: "url", placeholder: "https://maps.app.goo.gl/…" })}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={saving || !hydrated}>
          {saving ? "Saving…" : hotel ? "Save hotel" : "Add hotel"}
        </button>
      </div>
    </form>
  );
}
