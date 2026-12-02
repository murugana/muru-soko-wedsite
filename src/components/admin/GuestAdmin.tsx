"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage, buildGuestPayload, EMPTY_GUEST_FORM, type GuestFormValues } from "@/lib/admin-forms";
import { formatArrival, partyArrivalFor, partyLabel } from "@/lib/arrival";
import type { GuestRecord } from "@/lib/types";

export function GuestForm({ hotelNames = [] }: { hotelNames?: string[] }) {
  const router = useRouter();
  const [v, setV] = useState<GuestFormValues>(EMPTY_GUEST_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof GuestFormValues>(k: K, val: GuestFormValues[K]) => setV((s) => ({ ...s, [k]: val }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const { payload, errors: errs } = buildGuestPayload(v);
    setErrors(errs);
    if (!payload) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/guests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return setMsg({ kind: "error", text: await apiErrorMessage(res, "Could not add guest") });
      setMsg({ kind: "ok", text: `Added ${payload.firstName} ${payload.lastName}.` });
      setV(EMPTY_GUEST_FORM);
      router.refresh();
    } catch {
      setMsg({ kind: "error", text: "Network error — please try again." });
    } finally {
      setSaving(false);
    }
  }

  const text = (k: keyof GuestFormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        name={k}
        value={v[k] as string}
        onChange={(e) => set(k, e.target.value as never)}
        aria-invalid={errors[k] ? true : undefined}
        {...props}
      />
      {errors[k] ? <span className="error-text">{errors[k]}</span> : null}
    </label>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5" aria-label="Add guest">
      <div className="grid gap-5 sm:grid-cols-2">
        {text("firstName", "First name")}
        {text("lastName", "Last name")}
        {text("phone", "Phone (with country code)", { type: "tel", inputMode: "tel" })}
        <label className="field">
          <span>Role</span>
          <select className="input" name="role" value={v.role} onChange={(e) => set("role", e.target.value as GuestFormValues["role"])}>
            <option value="guest">Guest</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        {text("tags", "Tags (comma separated)")}
        {text("partyName", "Party name (e.g. The Sharma family)")}
        {text("partySize", "Number of people in the party", { type: "number", inputMode: "numeric", min: 1, max: 50, step: 1 })}
        {text("hotelName", "Hotel", { list: "guest-hotel-names", autoComplete: "off" })}
        <datalist id="guest-hotel-names">
          {hotelNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        {text("roomNumber", "Room number")}
        {text("roommates", "Roommates")}
        {text("checkIn", "Check-in", { type: "date" })}
        {text("checkOut", "Check-out", { type: "date" })}
      </div>
      {text("notes", "Accommodation notes")}
      <label className="check">
        <input type="checkbox" checked={v.stayingOnProperty} onChange={(e) => set("stayingOnProperty", e.target.checked)} />
        Staying at the resort
      </label>
      <label className="check">
        <input type="checkbox" checked={v.extraBed} onChange={(e) => set("extraBed", e.target.checked)} />
        Extra bed
      </label>
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={saving}>
          {saving ? "Adding…" : "Add guest"}
        </button>
      </div>
    </form>
  );
}

export function GuestImport({ sampleHeader }: { sampleHeader: string }) {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; errors: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    if (!csv.trim()) return setError("Paste the CSV first.");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/guests/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      if (!res.ok) return setError(await apiErrorMessage(res, "Import failed"));
      const data = (await res.json()) as { created: number; updated: number; errors: string[] };
      setResult({ created: data.created ?? 0, updated: data.updated ?? 0, errors: data.errors ?? [] });
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-testid="admin-guest-import" onSubmit={onSubmit} noValidate className="grid gap-4" aria-label="Import guests from CSV">
      <label className="field">
        <span>Paste CSV</span>
        <textarea
          className="input font-mono text-sm"
          name="csv"
          rows={7}
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          placeholder={sampleHeader}
          spellCheck={false}
        />
      </label>
      <p className="text-sm text-ink-soft">
        Columns: <code className="text-xs break-all">{sampleHeader}</code>. Existing guests (same last name + phone) are updated.
      </p>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {result ? (
        <div role="status" className="text-ocean-deep">
          <p>
            {result.created} created · {result.updated} updated · {result.errors.length} error{result.errors.length === 1 ? "" : "s"}
          </p>
          {result.errors.length ? (
            <ul className="error-text mt-2 list-disc pl-5 text-sm">
              {result.errors.map((er, i) => (
                <li key={i}>{er}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={busy}>
          {busy ? "Importing…" : "Import guests"}
        </button>
      </div>
    </form>
  );
}

/** Arrival line for the admin list: own details, details from another party member, or missing. */
function arrivalSummary(g: GuestRecord, all: GuestRecord[], timeZone: string): { text: string; filled: boolean } {
  const party = partyArrivalFor(g, all);
  if (!party.filledBy) return { text: "Arrival: not entered yet", filled: false };
  const via = party.filledBy.guestId === g.id ? "" : ` (entered by ${party.filledBy.firstName} ${party.filledBy.lastName})`;
  return { text: `Arrival: ${formatArrival(party.filledBy.arrival, timeZone)}${via}`, filled: true };
}

export function GuestList({ guests, timeZone = "Asia/Kolkata" }: { guests: GuestRecord[]; timeZone?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  async function remove(g: GuestRecord) {
    if (!window.confirm(`Remove ${g.firstName} ${g.lastName}?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/guests/${encodeURIComponent(g.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not remove guest"));
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    }
  }

  const q = query.trim().toLowerCase();
  const shown = q
    ? guests.filter((g) =>
        `${g.firstName} ${g.lastName} ${g.phone} ${g.tags.join(" ")} ${g.accommodation.hotelName ?? ""} ${g.partyName ?? ""} ${g.arrival?.flightNumber ?? ""}`
          .toLowerCase()
          .includes(q),
      )
    : guests;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl">
          Guests <span className="text-base text-ink-soft">({guests.length})</span>
        </h2>
        <label className="field w-full sm:w-64">
          <span className="sr-only">Search guests</span>
          <input className="input" type="search" placeholder="Search guests" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      <ul className="card divide-y divide-[var(--line-soft)]">
        {shown.length === 0 ? <li className="p-5 text-ink-soft italic">No guests yet.</li> : null}
        {shown.map((g) => {
          const party = partyLabel(g.partyName, g.partySize);
          const arrival = arrivalSummary(g, guests, timeZone);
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
                  {` · ${g.pushSubscriptions} device${g.pushSubscriptions === 1 ? "" : "s"}`}
                  {g.lastLoginAt ? " · signed in" : ""}
                </p>
                {party || g.accommodation.extraBed ? (
                  <p className="text-sm text-ink-soft">
                    {party ? `Party: ${party}` : ""}
                    {party && g.accommodation.extraBed ? " · " : ""}
                    {g.accommodation.extraBed ? "Extra bed" : ""}
                  </p>
                ) : null}
                <p className={arrival.filled ? "text-sm text-ink-soft" : "text-sm text-ink-soft italic"} data-testid="guest-arrival" data-filled={arrival.filled}>
                  {arrival.text}
                </p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm self-start sm:self-center" onClick={() => remove(g)} aria-label={`Remove ${g.firstName} ${g.lastName}`}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
