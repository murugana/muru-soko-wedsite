"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { apiErrorMessage, buildGuestUpsert, EMPTY_GUEST_FORM, guestToForm, type GuestFormValues } from "@/lib/admin-forms";
import { partyHint, partyOptions, type PartyOption } from "@/lib/guest-groups";
import type { GuestRecord, GuestUpsertInput, GuestUpsertResponse, Room } from "@/lib/types";
import type { ReminderDefaults } from "./ArrivalReminder";
import { GuestList } from "./GuestList";
import { InvitationPicker } from "./InvitationPicker";
import { RoomsWithPicker } from "./RoomsWithPicker";
import { useReadOnly } from "./ReadOnly";
import { INVITATIONS, type Invitation } from "@/lib/invitations";
import { arrivalToAdminForm, buildArrivalUpsert, EMPTY_ARRIVAL_FORM, type ArrivalFormValues, type ArrivalMode } from "@/lib/admin-arrival-form";
import { answeredBy, arrivalLine, partyKey } from "@/lib/arrival";
import siteJson from "../../../content/site.json";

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
  rooms = [],
}: {
  guests: GuestRecord[];
  /** The invitation list (content/invitations.json). */
  invitations?: readonly Invitation[];
  hotelNames?: string[];
  timeZone?: string;
  /** Default title / message of "Remind missing guests" (content/ui.json). */
  reminderDefaults?: ReminderDefaults;
  /** The room list: the guest form's "Room" choice and the rooms shown on party cards. */
  rooms?: Room[];
}) {
  // null = the form adds a new guest; otherwise it edits this one.
  const [editing, setEditing] = useState<GuestRecord | null>(null);
  const readOnly = useReadOnly();
  if (readOnly) {
    return <GuestList guests={guests} invitations={invitations} timeZone={timeZone} reminderDefaults={reminderDefaults} rooms={rooms} />;
  }
  return (
    <>
      <GuestList
        guests={guests}
        invitations={invitations}
        timeZone={timeZone}
        reminderDefaults={reminderDefaults}
        rooms={rooms}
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
        <GuestForm key={editing ? editing.id : "new"} hotelNames={hotelNames} guest={editing} guests={guests} invitations={invitations} timeZone={timeZone} rooms={rooms} />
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
  timeZone = siteJson.timezone,
  rooms = [],
}: {
  hotelNames?: string[];
  /** The room list: "Room" offers its rooms (with who is already in each). */
  rooms?: Room[];
  /** The wedding's time zone: the landing time is typed and shown in it (IST). */
  timeZone?: string;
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
  // Arrival in Chennai: the guest's own answer (flight, own way or none yet), saved with the rest of the form.
  const [arr, setArr] = useState<ArrivalFormValues>(() => (guest ? arrivalToAdminForm(guest, timeZone) : EMPTY_ARRIVAL_FORM));
  const [arrOriginal, setArrOriginal] = useState<ArrivalFormValues | undefined>(() => (guest ? arrivalToAdminForm(guest, timeZone) : undefined));
  // "Also for": other members of the party who get the same answer (ticked by default: those without one yet). Only
  // sent when the answer changed or the admin changed the ticks.
  const partyMembers = useMemo(() => {
    const k = partyKey(v.partyName);
    return k ? guests.filter((g) => g.id !== guest?.id && partyKey(g.partyName) === k) : [];
  }, [guests, guest?.id, v.partyName]);
  const [alsoFor, setAlsoFor] = useState<string[] | null>(null);
  const alsoForIds = alsoFor ?? partyMembers.filter((m) => !m.arrival && !m.arrivalSelfArranged).map((m) => m.id);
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
    const { item: base, errors: guestErrs } = buildGuestUpsert(v, original ?? undefined);
    const { params: arrivalParams, errors: arrErrs } = buildArrivalUpsert(arr, timeZone, arrOriginal);
    setErrors({ ...guestErrs, ...arrErrs });
    if (!base || Object.keys(arrErrs).length) return;
    const also = alsoForIds.filter((id) => partyMembers.some((m) => m.id === id));
    const sendAlso = also.length > 0 && (Object.keys(arrivalParams).length > 0 || alsoFor !== null);
    const item: GuestUpsertInput = { ...base, ...arrivalParams, ...(sendAlso ? { arrivalAlsoFor: also } : {}) };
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
        setArrOriginal(arr);
        setAlsoFor(null);
      } else {
        setMsg({
          kind: "ok",
          text: r.action === "create" ? `Added ${name}.` : r.action === "update" ? `Updated ${name} (already on the guest list).` : `${name} is already on the guest list.`,
        });
        setV(EMPTY_GUEST_FORM);
        setArr(EMPTY_ARRIVAL_FORM);
        setAlsoFor(null);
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

  // Adults / kids: the party's size is their sum (saved on every member of the party).
  const countField = (k: "partyAdults" | "partyKids", label: string) => text(k, label, { type: "number", inputMode: "numeric", min: 0, max: 50, step: 1 });
  // Who is already in each room (not counting this guest), for the Room choice.
  const occupants = (label: string) => guests.filter((g) => g.id !== guest?.id && g.accommodation.room === label).map((g) => `${g.firstName} ${g.lastName}`);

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
        <label className="field">
          <span>Room</span>
          <select className="input" name="room" value={v.room} onChange={(e) => set("room", e.target.value)} aria-invalid={errors.room ? true : undefined}>
            <option value="">Not roomed yet</option>
            {v.room && !rooms.some((r) => r.label === v.room) ? <option value={v.room}>Room {v.room}</option> : null}
            {rooms.map((r) => {
              const who = occupants(r.label);
              return (
                <option key={r.label} value={r.label}>
                  {[`Room ${r.label}`, r.hotelName, r.roomNumber ? `hotel no. ${r.roomNumber}` : null, who.length ? `with ${who.join(", ")}` : "free"].filter(Boolean).join(" · ")}
                </option>
              );
            })}
          </select>
          {errors.room ? <span className="error-text">{errors.room}</span> : null}
        </label>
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
        <input type="checkbox" name="kid" checked={v.kid} onChange={(e) => set("kid", e.target.checked)} />
        Kid (counted as a child in rooms and the party)
      </label>
      <fieldset className="grid gap-3 border border-[var(--line-soft)] p-3" data-testid="guest-room-needs-form">
        <legend className="px-1">Room needs</legend>
        <p className="text-sm text-ink-soft">Only admins see these. The room views flag a room that doesn&rsquo;t fit.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="field">
            <span>Floor</span>
            <select className="input" name="floorNeed" value={v.floorNeed} onChange={(e) => set("floorNeed", e.target.value)}>
              <option value="">Any floor</option>
              <option value="first">First floor (one flight up)</option>
              <option value="ground">Ground floor (no stairs)</option>
            </select>
          </label>
        </div>
        <RoomsWithPicker value={v.roomsWith} onChange={(ids) => set("roomsWith", ids)} guests={guests} selfId={guest?.id} error={errors.roomsWith} />
        <label className="check">
          <input type="checkbox" name="separateBeds" checked={v.separateBeds} onChange={(e) => set("separateBeds", e.target.checked)} />
          Separate beds
        </label>
        <label className="check">
          <input type="checkbox" name="needsExtraBed" checked={v.needsExtraBed} onChange={(e) => set("needsExtraBed", e.target.checked)} />
          Extra bed in their room
        </label>
      </fieldset>
      <ArrivalFields
        value={arr}
        onChange={setArr}
        errors={errors}
        setBy={guest ? answeredBy(guest, guests) : null}
        members={partyMembers.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`, status: arrivalLine(m, guests, timeZone).text.replace(/^Arrival: /, "") }))}
        alsoFor={alsoForIds}
        onAlsoFor={setAlsoFor}
      />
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

const ARRIVAL_MODES: [ArrivalMode, string][] = [
  ["none", "Not entered yet"],
  ["flight", "Flight"],
  ["self", "Making their own way"],
];

/**
 * "Arrival in Chennai" in the guest form: the guest's answer. When another party member gave it (`setBy`), the fields
 * are locked with "Change theirs" to override. "Also for" lists the other members of the party: ticked ones get the
 * same answer (recorded as given by this guest).
 */
function ArrivalFields({
  value,
  onChange,
  errors,
  setBy,
  members,
  alsoFor,
  onAlsoFor,
}: {
  value: ArrivalFormValues;
  onChange: (v: ArrivalFormValues) => void;
  errors: Record<string, string>;
  setBy: { firstName: string; lastName: string } | null;
  members: { id: string; name: string; status: string }[];
  alsoFor: string[];
  onAlsoFor: (ids: string[]) => void;
}) {
  const [unlocked, setUnlocked] = useState(false);
  const locked = !!setBy && !unlocked;
  const set = <K extends keyof ArrivalFormValues>(k: K, val: ArrivalFormValues[K]) => onChange({ ...value, [k]: val });
  const err = (k: string) => errors[k] ?? errors[k === "flightNumber" ? "arrivalFlight" : k === "landsAt" ? "arrivalAt" : "arrivalSelfArranged"];
  return (
    <fieldset className="grid gap-3" data-testid="guest-arrival" data-mode={value.mode} data-locked={locked ? "true" : undefined}>
      <legend className="mb-1 text-[0.72rem] font-semibold tracking-[0.18em] text-ink-soft uppercase">Arrival in Chennai</legend>
      {setBy ? (
        <p className="text-sm text-ink-soft" data-testid="guest-arrival-set-by">
          Added by {setBy.firstName} {setBy.lastName} for them.{" "}
          {locked ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setUnlocked(true)}>
              Change theirs
            </button>
          ) : null}
        </p>
      ) : null}
      <fieldset disabled={locked} className="grid gap-3">
      <div role="radiogroup" aria-label="Arrival" className="flex flex-wrap gap-x-5 gap-y-1">
        {ARRIVAL_MODES.map(([mode, label]) => (
          <label key={mode} className="check">
            <input type="radio" name="arrivalMode" value={mode} checked={value.mode === mode} onChange={() => set("mode", mode)} />
            {label}
          </label>
        ))}
      </div>
      {value.mode === "flight" ? (
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="field">
            <span>Flight number</span>
            <input
              className="input"
              name="arrivalFlight"
              value={value.flightNumber}
              onChange={(e) => set("flightNumber", e.target.value)}
              placeholder="e.g. EK 544"
              autoCapitalize="characters"
              aria-invalid={err("flightNumber") ? true : undefined}
            />
            {err("flightNumber") ? <span className="error-text">{err("flightNumber")}</span> : null}
          </label>
          <label className="field">
            <span>Lands in Chennai (IST)</span>
            <input
              className="input"
              type="datetime-local"
              name="arrivalAt"
              value={value.landsAt}
              onChange={(e) => set("landsAt", e.target.value)}
              aria-invalid={err("landsAt") ? true : undefined}
            />
            {err("landsAt") ? <span className="error-text">{err("landsAt")}</span> : null}
          </label>
        </div>
      ) : null}
      {err("self") ? <span className="error-text">{err("self")}</span> : null}
      {members.length ? (
        <div className="grid gap-1" role="group" aria-label="Also for" data-testid="guest-arrival-also">
          <span className="text-sm">Also for (same answer):</span>
          {members.map((m) => (
            <label key={m.id} className="check">
              <input
                type="checkbox"
                name="arrivalAlsoFor"
                value={m.id}
                checked={alsoFor.includes(m.id)}
                onChange={(e) => onAlsoFor(e.target.checked ? [...alsoFor, m.id] : alsoFor.filter((id) => id !== m.id))}
              />
              {m.name} <span className="text-sm text-ink-soft">· {m.status}</span>
            </label>
          ))}
        </div>
      ) : null}
      {errors.arrivalAlsoFor ? <span className="error-text">{errors.arrivalAlsoFor}</span> : null}
      </fieldset>
    </fieldset>
  );
}
