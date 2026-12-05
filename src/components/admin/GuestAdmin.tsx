"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { apiErrorMessage, buildGuestUpsert, EMPTY_GUEST_FORM, guestToForm, partySizeFromCounts, type GuestFormValues } from "@/lib/admin-forms";
import { partyHint, partyOptions, type PartyOption } from "@/lib/guest-groups";
import type { GuestRecord, GuestUpsertInput, GuestUpsertResponse, PartyRoom, RoomListEntry, RoomShares } from "@/lib/types";
import type { ReminderDefaults } from "./ArrivalReminder";
import { GuestList } from "./GuestList";
import { InvitationPicker } from "./InvitationPicker";
import { useReadOnly } from "./ReadOnly";
import { INVITATIONS, type Invitation } from "@/lib/invitations";

export { GuestList };

/** POST the upsert procedure. `data` is the procedure's response (also on 400 with per-row errors). */
export async function callUpsert(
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
export function GuestManager({
  guests,
  invitations = INVITATIONS,
  hotelNames = [],
  timeZone = "Asia/Kolkata",
  reminderDefaults,
  partyRooms,
  roomLinks,
}: {
  guests: GuestRecord[];
  /** The invitation list (content/invitations.json). */
  invitations?: readonly Invitation[];
  hotelNames?: string[];
  timeZone?: string;
  /** Default title / message of "Remind missing guests" (content/ui.json). */
  reminderDefaults?: ReminderDefaults;
  /** Every party's rooms by party key ("By party" view). */
  partyRooms?: Record<string, PartyRoom[]>;
  /** Rooms linked across parties: shared-room badges ("By party") and the "Room list" view. */
  roomLinks?: { list: RoomListEntry[]; shares: RoomShares };
}) {
  // null = the form adds a new guest; otherwise it edits this one.
  const [editing, setEditing] = useState<GuestRecord | null>(null);
  const readOnly = useReadOnly();
  if (readOnly) {
    return <GuestList guests={guests} invitations={invitations} timeZone={timeZone} reminderDefaults={reminderDefaults} partyRooms={partyRooms} roomLinks={roomLinks} />;
  }
  return (
    <>
      <GuestList
        guests={guests}
        invitations={invitations}
        timeZone={timeZone}
        reminderDefaults={reminderDefaults}
        partyRooms={partyRooms}
        roomLinks={roomLinks}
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
        <GuestForm key={editing ? editing.id : "new"} hotelNames={hotelNames} guest={editing} guests={guests} invitations={invitations} />
      </section>
    </>
  );
}

/** Add a guest, or edit one (`guest`): both go through the upsert procedure; editing sends only changed fields. */
export function GuestForm({
  hotelNames = [],
  guest = null,
  guests = [],
  invitations = INVITATIONS,
}: {
  hotelNames?: string[];
  /** The invitation list (content/invitations.json): one checkbox each. */
  invitations?: readonly Invitation[];
  guest?: GuestRecord | null;
  /** All guests: the party name field suggests their parties and says whether a name joins one or starts a new one. */
  guests?: GuestRecord[];
}) {
  const router = useRouter();
  const parties = useMemo(() => partyOptions(guests, guest?.id), [guests, guest?.id]);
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

  // Adults / kids: typing one keeps "Number of people" equal to adults + kids (partySizeFromCounts).
  const countField = (k: "partyAdults" | "partyKids", label: string) =>
    text(k, label, {
      type: "number",
      inputMode: "numeric",
      min: 0,
      max: 50,
      step: 1,
      onChange: (e) => {
        const val = e.target.value;
        setV((s) => {
          const next = { ...s, [k]: val };
          return { ...next, partySize: partySizeFromCounts(next) };
        });
      },
    });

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
        {text("phone", "Phone (with country code)", { type: "tel", inputMode: "tel", placeholder: "Empty = no login (e.g. a child)" })}
        <label className="field">
          <span>Role</span>
          <select className="input" name="role" value={v.role} onChange={(e) => set("role", e.target.value as GuestFormValues["role"])}>
            <option value="guest">Guest</option>
            <option value="manager">Manager (sees admin, helps with support requests)</option>
            <option value="admin">Admin</option>
          </select>
          {errors.role ? <span className="error-text">{errors.role}</span> : null}
        </label>
        <PartyNameField
          value={v.partyName}
          onChange={(val) => set("partyName", val)}
          error={errors.partyName}
          parties={parties}
          currentPartyName={original ? original.values.partyName : null}
        />
        {text("partySize", "Number of people in the party", { type: "number", inputMode: "numeric", min: 1, max: 50, step: 1 })}
        <div className="grid grid-cols-2 gap-5 sm:col-span-2" data-testid="party-counts">
          {countField("partyAdults", "Adults in the party")}
          {countField("partyKids", "Kids in the party")}
        </div>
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
      <InvitationPicker
        legend="Invitation"
        name="guest"
        kind="guest"
        invitations={invitations}
        selected={v.invitations}
        onChange={(keys) => set("invitations", keys)}
        error={errors.invitations ?? errors.tags}
      />
      <label className="check">
        <input type="checkbox" checked={v.stayingOnProperty} onChange={(e) => set("stayingOnProperty", e.target.checked)} />
        Staying at the resort
      </label>
      <label className="check">
        <input type="checkbox" checked={v.extraBed} onChange={(e) => set("extraBed", e.target.checked)} />
        Extra bed
      </label>
      <label className="check">
        <input type="checkbox" name="kid" checked={v.kid} onChange={(e) => set("kid", e.target.checked)} />
        Kid (counted as a child in rooms and the party)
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

/**
 * Party name with suggestions of existing parties (native datalist, "The Sharma family (2)") and a hint under it:
 * "New party" when the name matches no other guest's party (typos stand out), or "Joins The Sharma family (2 guests)"
 * — when only the capitalisation / spacing differs, the procedure saves the existing spelling.
 */
export function PartyNameField({
  value,
  onChange,
  error,
  parties,
  currentPartyName = null,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
  parties: PartyOption[];
  currentPartyName?: string | null;
}) {
  const hint = partyHint(value, parties, currentPartyName);
  return (
    <label className="field">
      <span>Party name (e.g. The Sharma family)</span>
      <input
        className="input"
        name="partyName"
        value={value}
        list="guest-party-names"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint.kind !== "none" ? "guest-party-hint" : undefined}
      />
      <datalist id="guest-party-names">
        {parties.map((p) => (
          <option key={p.key} value={p.name} label={`${p.name} (${p.members})`} />
        ))}
      </datalist>
      {hint.kind === "new" ? (
        <span id="guest-party-hint" data-testid="party-hint" data-kind="new" className="text-sm text-rose">
          New party — no other guest is in “{hint.name}”. Check the spelling if they should join an existing party.
        </span>
      ) : hint.kind === "existing" ? (
        <span id="guest-party-hint" data-testid="party-hint" data-kind="existing" className="text-sm text-ocean-deep">
          {hint.respelled ? "Will join" : "Joins"} {hint.name} ({hint.members} guest{hint.members === 1 ? "" : "s"})
        </span>
      ) : null}
      {error ? <span className="error-text">{error}</span> : null}
    </label>
  );
}
