"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage, buildGuestUpsert, EMPTY_GUEST_FORM, guestToForm, type GuestFormValues } from "@/lib/admin-forms";
import { formatArrival, partyArrivalFor, partyLabel } from "@/lib/arrival";
import { displayValue, GUEST_TSV_HEADER, parseGuestTsv } from "@/lib/guest-tsv";
import type { GuestRecord, GuestUpsertField, GuestUpsertInput, GuestUpsertResponse, GuestUpsertResult } from "@/lib/types";

/** POST the upsert procedure. `data` is the procedure's response (also on 400 with per-row errors). */
async function callUpsert(
  guests: GuestUpsertInput[],
  dryRun: boolean,
): Promise<{ data: GuestUpsertResponse | null; message: string | null }> {
  const res = await fetch("/api/admin/guests/upsert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dryRun ? { guests, dryRun: true } : { guests }),
  });
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as (GuestUpsertResponse & { issues?: unknown }) | null;
  if (body && Array.isArray(body.results)) return { data: body, message: res.ok ? null : body.error ?? null };
  return { data: null, message: await apiErrorMessage(res, "Could not save") };
}

/** Guest list + the add / edit form (Edit on a row loads that guest into the form). */
export function GuestManager({ guests, hotelNames = [], timeZone = "Asia/Kolkata" }: { guests: GuestRecord[]; hotelNames?: string[]; timeZone?: string }) {
  // null = the form adds a new guest; otherwise it edits this one.
  const [editing, setEditing] = useState<GuestRecord | null>(null);
  return (
    <>
      <GuestList
        guests={guests}
        timeZone={timeZone}
        onEdit={(g) => {
          setEditing(g);
          document.getElementById("guest-form-section")?.scrollIntoView?.();
        }}
        onRemoved={(g) => {
          if (editing?.id === g.id) setEditing(null);
        }}
      />
      <section id="guest-form-section" className="card p-5 sm:p-8" aria-labelledby="add-guest-title">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 id="add-guest-title" className="text-2xl">
            {editing ? `Edit ${editing.firstName} ${editing.lastName}` : "Add a guest"}
          </h2>
          {editing ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              + Add instead
            </button>
          ) : null}
        </div>
        <GuestForm key={editing ? editing.id : "new"} hotelNames={hotelNames} guest={editing} />
      </section>
    </>
  );
}

/** Add a guest, or edit one (`guest`): both go through the upsert procedure; editing sends only changed fields. */
export function GuestForm({ hotelNames = [], guest = null }: { hotelNames?: string[]; guest?: GuestRecord | null }) {
  const router = useRouter();
  const [original, setOriginal] = useState<{ id: string; values: GuestFormValues } | null>(guest ? { id: guest.id, values: guestToForm(guest) } : null);
  const [v, setV] = useState<GuestFormValues>(() => (guest ? guestToForm(guest) : EMPTY_GUEST_FORM));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const set = <K extends keyof GuestFormValues>(k: K, val: GuestFormValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const editing = !!original;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const { item, errors: errs } = buildGuestUpsert(v, original ?? undefined);
    setErrors(errs);
    if (!item) return;
    if (editing && Object.keys(item).length === 1) return setMsg({ kind: "ok", text: "No changes to save." });
    setSaving(true);
    try {
      const { data, message } = await callUpsert([item], false);
      const r = data?.results[0];
      if (!r || r.action === "error") {
        const fieldErrors = { ...(r?.errors ?? {}) };
        setErrors(fieldErrors);
        const general = [fieldErrors._, fieldErrors.id].filter(Boolean).join(" ");
        return setMsg({ kind: "error", text: general || message || "Could not save the guest — check the fields above." });
      }
      const name = `${v.firstName.trim()} ${v.lastName.trim()}`;
      if (editing) {
        setMsg({ kind: "ok", text: r.action === "unchanged" ? "No changes to save." : `Saved ${name}.` });
        setOriginal({ id: original!.id, values: v });
      } else {
        setMsg({
          kind: "ok",
          text: r.action === "create" ? `Added ${name}.` : r.action === "update" ? `Updated ${name} (already on the guest list).` : `${name} is already on the guest list.`,
        });
        setV(EMPTY_GUEST_FORM);
      }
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
    <form
      data-testid="admin-guest-form"
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
      noValidate
      className="grid gap-5"
      aria-label={guest ? `Edit ${guest.firstName} ${guest.lastName}` : "Add guest"}
    >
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
          {errors.role ? <span className="error-text">{errors.role}</span> : null}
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
      {editing ? <p className="text-sm text-ink-soft">Changing the last name or phone ending signs this guest out on their devices.</p> : null}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={saving || !hydrated}>
          {editing ? (saving ? "Saving…" : "Save changes") : saving ? "Adding…" : "Add guest"}
        </button>
      </div>
    </form>
  );
}

const ACTION_LABEL: Record<GuestUpsertResult["action"], string> = { create: "New", update: "Update", unchanged: "No change", error: "Error" };

/**
 * "Add or update many guests": rows pasted from a spreadsheet (TAB-separated, header row = parameter names) →
 * a dry-run preview of exactly what would change → "Save N guests" sends the same parameters for real.
 */
export function GuestBulk({ example = "" }: { example?: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ fields: GuestUpsertField[]; guests: GuestUpsertInput[]; response: GuestUpsertResponse } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  async function onPreview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPreview(null);
    const parsed = parseGuestTsv(text);
    if (parsed.error) return setError(parsed.error);
    if (parsed.guests.length > 500) return setError("At most 500 guests at a time — split the list.");
    setBusy(true);
    try {
      const { data, message } = await callUpsert(parsed.guests, true);
      if (!data) return setError(message ?? "Could not preview");
      setPreview({ fields: parsed.fields, guests: parsed.guests, response: data });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const { data, message } = await callUpsert(preview.guests, false);
      if (!data) return setError(message ?? "Could not save");
      if (data.summary.errors > 0) {
        // Something changed since the preview: show the new problems; nothing was saved.
        setPreview({ ...preview, response: data });
        return setError(data.error ?? "Nothing was saved.");
      }
      const { created, updated, unchanged } = data.summary;
      setNotice(`Saved: ${created} added · ${updated} updated · ${unchanged} unchanged.`);
      setPreview(null);
      setText("");
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyHeader() {
    try {
      await navigator.clipboard.writeText(GUEST_TSV_HEADER + "\n");
      setNotice("Header row copied — paste it into the first row of your spreadsheet.");
    } catch {
      setNotice(`Copy this header row: ${GUEST_TSV_HEADER.replace(/\t/g, " ⇥ ")}`);
    }
  }

  const summary = preview?.response.summary;
  const toSave = summary ? summary.created + summary.updated : 0;

  return (
    <form data-testid="admin-guest-bulk" data-hydrated={hydrated ? "true" : undefined} onSubmit={onPreview} noValidate className="grid gap-4" aria-label="Add or update many guests">
      <p className="text-ink-soft">
        Copy rows from a spreadsheet (Google Sheets, Excel, Numbers) and paste them here, with the header row on top. Existing guests
        (same last name + phone ending) are updated: only the columns you include change, an empty cell leaves that field as it is, and a
        cell with just <code>-</code> clears it. Tags are separated by <code>;</code> or <code>,</code>; yes/no columns take yes, no,
        true or false.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-outline btn-sm" onClick={copyHeader}>
          Copy header row
        </button>
      </div>
      {example ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-ink-soft">Example</summary>
          <pre className="mt-2 overflow-x-auto text-xs leading-relaxed">{example.replace(/\t/g, "  ⇥  ")}</pre>
        </details>
      ) : null}
      <label className="field">
        <span>Paste rows from a spreadsheet</span>
        <textarea
          className="input font-mono text-sm"
          name="rows"
          rows={7}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPreview(null);
          }}
          placeholder={GUEST_TSV_HEADER.replace(/\t/g, "  ")}
          spellCheck={false}
        />
      </label>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-ocean-deep">
          {notice}
        </p>
      ) : null}
      {preview ? <UpsertPreview fields={preview.fields} guests={preview.guests} response={preview.response} /> : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-outline" disabled={busy || !hydrated}>
          {busy && !preview ? "Checking…" : "Preview changes"}
        </button>
        {preview ? (
          <button type="button" className="btn btn-gold" disabled={busy || summary!.errors > 0 || toSave === 0} onClick={onSave}>
            {busy ? "Saving…" : toSave === 0 ? "Nothing to save" : `Save ${toSave} guest${toSave === 1 ? "" : "s"}`}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** The dry-run result as a table: one row per guest, one column per pasted field, changed cells highlighted. */
export function UpsertPreview({ fields, guests, response }: { fields: GuestUpsertField[]; guests: GuestUpsertInput[]; response: GuestUpsertResponse }) {
  const s = response.summary;
  return (
    <div className="grid gap-3">
      <p role="status" data-testid="guest-preview-summary" className="text-ocean-deep">
        Preview: {s.created} new · {s.updated} to update · {s.unchanged} unchanged · {s.errors} with errors
        {s.errors > 0 ? " — fix the rows marked Error and preview again." : ""}
      </p>
      <div className="card max-w-full overflow-x-auto">
        <table data-testid="guest-preview" className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">Preview of the changes</caption>
          <thead>
            <tr className="border-b border-[var(--line)]">
              <th scope="col" className="p-2 font-semibold">
                Row
              </th>
              <th scope="col" className="p-2 font-semibold">
                Action
              </th>
              {fields.map((f) => (
                <th key={f} scope="col" className="p-2 font-semibold whitespace-nowrap">
                  {f}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {response.results.map((r) => {
              const g = guests[r.index] as Record<string, unknown>;
              return (
                <PreviewRow key={r.index} result={r} values={g} fields={fields} />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PreviewRow({ result: r, values, fields }: { result: GuestUpsertResult; values: Record<string, unknown>; fields: GuestUpsertField[] }) {
  const errors = r.errors ?? {};
  return (
    <>
      <tr data-testid="guest-preview-row" data-action={r.action} className="border-b border-[var(--line-soft)] align-top">
        <td className="p-2 tabular-nums">{r.index + 1}</td>
        <td className="p-2">
          <span className={r.action === "error" ? "chip chip-wedding" : r.action === "unchanged" ? "chip chip-logistics" : "chip"}>{ACTION_LABEL[r.action]}</span>
        </td>
        {fields.map((f) => {
          const change = r.changes?.[f];
          const bad = errors[f];
          let shown = displayValue(values[f]);
          if (f === "hotelName" && r.hotel) shown = `${r.hotel.name}${r.hotel.status === "new" ? " (new hotel)" : ""}`;
          return (
            <td
              key={f}
              data-field={f}
              data-changed={change ? "true" : undefined}
              title={change && r.action === "update" ? `was: ${displayValue(change.from) || "(empty)"}` : undefined}
              className={`p-2 ${change ? "bg-gold-pale/45 font-semibold" : ""} ${bad ? "text-rose" : ""}`}
            >
              {shown}
              {change && r.action === "update" ? <span className="block text-xs font-normal text-ink-soft">was: {displayValue(change.from) || "(empty)"}</span> : null}
            </td>
          );
        })}
      </tr>
      {Object.keys(errors).length ? (
        <tr data-testid="guest-preview-errors" className="border-b border-[var(--line-soft)]">
          <td />
          <td colSpan={fields.length + 1} className="error-text p-2 pt-0 text-sm">
            {Object.entries(errors)
              .map(([k, m]) => (k === "_" ? m : `${k}: ${m}`))
              .join(" · ")}
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** Arrival line for the admin list: own details, details from another party member, or missing. */
function arrivalSummary(g: GuestRecord, all: GuestRecord[], timeZone: string): { text: string; filled: boolean } {
  const party = partyArrivalFor(g, all);
  if (!party.filledBy) return { text: "Arrival: not entered yet", filled: false };
  const via = party.filledBy.guestId === g.id ? "" : ` (entered by ${party.filledBy.firstName} ${party.filledBy.lastName})`;
  return { text: `Arrival: ${formatArrival(party.filledBy.arrival, timeZone)}${via}`, filled: true };
}

export function GuestList({
  guests,
  timeZone = "Asia/Kolkata",
  onEdit,
  onRemoved,
}: {
  guests: GuestRecord[];
  timeZone?: string;
  onEdit?: (g: GuestRecord) => void;
  onRemoved?: (g: GuestRecord) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  async function remove(g: GuestRecord) {
    if (!window.confirm(`Remove ${g.firstName} ${g.lastName}?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/guests/${encodeURIComponent(g.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not remove guest"));
      onRemoved?.(g);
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
              <div className="flex shrink-0 gap-2 self-start sm:self-center">
                {onEdit ? (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => onEdit(g)} aria-label={`Edit ${g.firstName} ${g.lastName}`}>
                    Edit
                  </button>
                ) : null}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(g)} aria-label={`Remove ${g.firstName} ${g.lastName}`}>
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
