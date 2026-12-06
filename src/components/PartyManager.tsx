"use client";

import { useEffect, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { PartyMemberView, PartyView, StayChoice } from "@/lib/types";

type Copy = UiCopy["party"];

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
const nameOf = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();

/** The "Staying at" select's value: "" (not answered), "resort", "none" or "hotel:<name>". */
const stayValue = (m: Pick<PartyMemberView, "stay" | "hotelName">) => (m.stay === "hotel" ? `hotel:${m.hotelName}` : (m.stay ?? ""));

/** The same answer: both "not answered" (null) or the same events in any order. */
const sameEvents = (a: string[] | null, b: string[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((x) => b.includes(x)));

async function call(url: string, method: string, body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string | null }> {
  try {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data };
    return { ok: false, error: (data as { error?: string } | null)?.error ?? null };
  } catch {
    return { ok: false, error: null };
  }
}

/**
 * /party: one card per member (the guest first) with where they're staying, which of their events they're coming to
 * and "we need transport", saved per member (PATCH /api/me/party/:id; anyone in the party can answer for anyone).
 * Members who can't log in can have their name / "kid" corrected and be removed. Below: add someone to the party
 * (POST /api/me/party; no phone = no login). Flights stay on Getting There.
 */
export function PartyManager({ initial, copy }: { initial: PartyView; copy: Copy }) {
  const [party, setParty] = useState(initial);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const [arrivalBefore, arrivalAfter] = copy.arrivalNote.split("{page}");

  return (
    <div className="grid gap-8" data-testid="party-manager" data-hydrated={hydrated ? "true" : undefined}>
      {party.members.map((m) => (
        <MemberCard key={m.guestId} member={m} party={party} copy={copy} hydrated={hydrated} onSaved={setParty} />
      ))}
      <p className="text-center text-sm text-ink-soft">
        {arrivalBefore}
        {arrivalAfter !== undefined ? (
          <>
            <a href="/travel#arrival" className="link">
              {copy.arrivalPage}
            </a>
            {arrivalAfter}
          </>
        ) : null}
      </p>
      <AddMember copy={copy} hydrated={hydrated} onAdded={setParty} />
    </div>
  );
}

function MemberCard({
  member: m,
  party,
  copy,
  hydrated,
  onSaved,
}: {
  member: PartyMemberView;
  party: PartyView;
  copy: Copy;
  hydrated: boolean;
  onSaved: (p: PartyView) => void;
}) {
  const [stay, setStay] = useState(stayValue(m));
  const [attending, setAttending] = useState<string[] | null>(m.attending);
  const [transport, setTransport] = useState<boolean | null>(m.needsTransport);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [first, setFirst] = useState(m.firstName);
  const [last, setLast] = useState(m.lastName);
  const [kid, setKid] = useState(m.kid);
  const name = nameOf(m);
  const id = `party-member-${m.guestId}`;

  // What the server has now (after a save, or someone else's change on refresh). Keyed on the values, so saving one
  // card doesn't throw away unsaved edits on another.
  const serverKey = JSON.stringify([m.stay, m.hotelName, m.attending, m.needsTransport, m.firstName, m.lastName, m.kid]);
  useEffect(() => {
    setStay(stayValue(m));
    setAttending(m.attending);
    setTransport(m.needsTransport);
    setFirst(m.firstName);
    setLast(m.lastName);
    setKid(m.kid);
  }, [serverKey]);

  const eventsChanged = !sameEvents(attending, m.attending);
  const dirty = stay !== stayValue(m) || eventsChanged || transport !== m.needsTransport;

  async function save(body: Record<string, unknown>, okText: string) {
    setSaving(true);
    setMsg(null);
    const r = await call(`/api/me/party/${m.guestId}`, "PATCH", body);
    setSaving(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.error ?? copy.error });
    onSaved(r.data as PartyView);
    setMsg({ kind: "ok", text: okText });
  }

  function saveAnswers(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    if (stay !== stayValue(m)) {
      if (stay.startsWith("hotel:")) Object.assign(body, { stay: "hotel", hotelName: stay.slice(6) });
      else body.stay = (stay || null) as StayChoice;
    }
    if (eventsChanged) body.attending = attending;
    if (transport !== m.needsTransport) body.needsTransport = transport;
    void save(body, m.you ? copy.saved : fill(copy.savedFor, { name: m.firstName }));
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    await save({ firstName: first, lastName: last, kid }, copy.saved);
    setEditingName(false);
  }

  async function remove() {
    if (!window.confirm(fill(copy.removeConfirm, { name }))) return;
    setSaving(true);
    const r = await call(`/api/me/party/${m.guestId}`, "DELETE");
    setSaving(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.error ?? copy.error });
    onSaved(r.data as PartyView);
  }

  const toggleEvent = (eventId: string, on: boolean) =>
    setAttending((a) => {
      const now = a ?? [];
      return on ? [...now.filter((x) => x !== eventId), eventId] : now.filter((x) => x !== eventId);
    });

  return (
    <section className="card px-6 py-7 sm:px-9 sm:py-8" aria-labelledby={`${id}-name`} data-testid="party-member" data-guest-id={m.guestId} data-you={m.you ? "true" : undefined}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={`${id}-name`} className="text-2xl font-normal">
          {name}
        </h2>
        {m.you ? <span className="chip">{copy.you}</span> : null}
        {m.kid ? <span className="chip chip-games">{copy.kid}</span> : null}
        {!m.canLogin && !m.you ? <span className="text-sm text-ink-soft">{copy.noLogin}</span> : null}
      </div>

      {editingName ? (
        <form onSubmit={saveName} className="mt-5 grid gap-4 sm:grid-cols-2" aria-label={`${copy.editName}: ${name}`}>
          <label className="field">
            <span>{copy.firstName}</span>
            <input className="input" value={first} onChange={(e) => setFirst(e.target.value)} required maxLength={100} />
          </label>
          <label className="field">
            <span>{copy.lastName}</span>
            <input className="input" value={last} onChange={(e) => setLast(e.target.value)} required maxLength={100} />
          </label>
          <label className="check sm:col-span-2">
            <input type="checkbox" checked={kid} onChange={(e) => setKid(e.target.checked)} />
            <span>{copy.kidLabel}</span>
          </label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="submit" className="btn btn-gold btn-sm" disabled={saving || !first.trim() || !last.trim()}>
              {copy.saveName}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => setEditingName(false)}>
              {copy.cancel}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={saveAnswers} className="mt-5 grid gap-5" aria-label={`${name}: ${copy.stayLabel}, ${copy.eventsLabel}, ${copy.transportLabel}`}>
          <label className="field">
            <span>{copy.stayLabel}</span>
            <select className="input" value={stay} onChange={(e) => setStay(e.target.value)} data-testid="party-stay">
              <option value="">{copy.stayNotAnswered}</option>
              <option value="resort">{fill(copy.stayResort, { resort: party.resortName })}</option>
              {party.hotels.map((h) => (
                <option key={h} value={`hotel:${h}`}>
                  {h}
                </option>
              ))}
              {m.stay === "hotel" && m.hotelName && !party.hotels.includes(m.hotelName) ? <option value={`hotel:${m.hotelName}`}>{m.hotelName}</option> : null}
              <option value="none">{copy.stayNone}</option>
            </select>
          </label>

          <fieldset className="grid gap-2" data-testid="party-events">
            <legend className="mb-1 font-medium">{copy.eventsLabel}</legend>
            {m.events.length === 0 ? <p className="text-sm text-ink-soft italic">{copy.eventsNone}</p> : null}
            {m.events.map((ev) => (
              <label key={ev.id} className="check">
                <input type="checkbox" checked={!!attending?.includes(ev.id)} onChange={(e) => toggleEvent(ev.id, e.target.checked)} />
                <span>{ev.title}</span>
              </label>
            ))}
          </fieldset>

          <fieldset className="grid gap-2" data-testid="party-transport">
            <legend className="mb-1 font-medium">{copy.transportLabel}</legend>
            <div className="flex flex-wrap gap-5">
              <label className="check">
                <input type="radio" name={`${id}-transport`} checked={transport === true} onChange={() => setTransport(true)} />
                <span>{copy.transportYes}</span>
              </label>
              <label className="check">
                <input type="radio" name={`${id}-transport`} checked={transport === false} onChange={() => setTransport(false)} />
                <span>{copy.transportNo}</span>
              </label>
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn btn-gold" disabled={!hydrated || saving || !dirty}>
              {saving ? copy.saving : copy.save}
            </button>
            {m.editable ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!hydrated || saving} onClick={() => setEditingName(true)}>
                  {copy.editName}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!hydrated || saving} onClick={remove}>
                  {copy.remove}
                </button>
              </>
            ) : null}
          </div>
        </form>
      )}
      {msg?.kind === "error" ? (
        <p role="alert" className="error-text mt-3">
          {msg.text}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className={msg?.kind === "ok" ? "mt-3 text-ocean-deep" : "sr-only"} data-testid="party-member-status">
        {msg?.kind === "ok" ? msg.text : ""}
      </p>
    </section>
  );
}

export function AddMember({ copy, hydrated, onAdded }: { copy: Copy; hydrated: boolean; onAdded: (p: PartyView) => void }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [phone, setPhone] = useState("");
  const [kid, setKid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    const r = await call("/api/me/party", "POST", { firstName: first, lastName: last, kid, phone: phone.trim() || null });
    setSaving(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.error ?? copy.error });
    onAdded((r.data as { party: PartyView }).party);
    setMsg({ kind: "ok", text: fill(copy.added, { name: `${first.trim()} ${last.trim()}` }) });
    setFirst("");
    setLast("");
    setPhone("");
    setKid(false);
  }

  return (
    <section className="card card-framed px-6 py-7 sm:px-9 sm:py-8" aria-labelledby="party-add-title" data-testid="party-add">
      <h2 id="party-add-title" className="text-2xl font-normal">
        {copy.addTitle}
      </h2>
      <p className="mt-2 text-ink-soft italic">{copy.addIntro}</p>
      <form onSubmit={add} className="mt-5 grid gap-4 sm:grid-cols-2" aria-label={copy.addTitle}>
        <label className="field">
          <span>{copy.firstName}</span>
          <input className="input" name="firstName" value={first} onChange={(e) => setFirst(e.target.value)} required maxLength={100} autoComplete="off" />
        </label>
        <label className="field">
          <span>{copy.lastName}</span>
          <input className="input" name="lastName" value={last} onChange={(e) => setLast(e.target.value)} required maxLength={100} autoComplete="off" />
        </label>
        <label className="field sm:col-span-2">
          <span>{copy.phone}</span>
          <input className="input" name="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} autoComplete="off" aria-describedby="party-add-phone-help" />
          <span id="party-add-phone-help" className="text-sm text-ink-soft">
            {copy.phoneHelp}
          </span>
        </label>
        <label className="check sm:col-span-2">
          <input type="checkbox" checked={kid} onChange={(e) => setKid(e.target.checked)} />
          <span>{copy.kidLabel}</span>
        </label>
        <div className="sm:col-span-2">
          <button type="submit" className="btn btn-gold" disabled={!hydrated || saving || !first.trim() || !last.trim()}>
            {saving ? copy.saving : copy.add}
          </button>
        </div>
      </form>
      {msg?.kind === "error" ? (
        <p role="alert" className="error-text mt-3">
          {msg.text}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className={msg?.kind === "ok" ? "mt-3 text-ocean-deep" : "sr-only"} data-testid="party-add-status">
        {msg?.kind === "ok" ? msg.text : ""}
      </p>
    </section>
  );
}
