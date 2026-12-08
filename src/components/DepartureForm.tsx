"use client";

import { useState } from "react";
import type { UiCopy } from "@/lib/content";
import { formatDateTimeShort, utcIsoToZonedLocal } from "@/lib/time";
import type { Departure, PartyMemberView, PartyView } from "@/lib/types";

type Copy = UiCopy["profile"];
const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

interface Values {
  leaveDate: string;
  leaveTime: string;
  flightNumber: string;
  flightDate: string;
  flightTime: string;
}
type Errors = Partial<Record<keyof Values, string>>;

/** "2026-12-11T10:15" (IST) → ["2026-12-11", "10:15"]. */
const split = (iso: string | null, timeZone: string): [string, string] => {
  const local = iso ? utcIsoToZonedLocal(iso, timeZone) : "";
  return local ? [local.slice(0, 10), local.slice(11, 16)] : ["", ""];
};
function valuesOf(d: Departure | null, timeZone: string): Values {
  const [leaveDate, leaveTime] = split(d?.leaveAt ?? null, timeZone);
  const [flightDate, flightTime] = split(d?.departureAt ?? null, timeZone);
  return { leaveDate, leaveTime, flightNumber: d?.flightNumber ?? "", flightDate, flightTime };
}

/** One line per departure: "Leaving Fri, Dec 11, 7:00 AM · Flight EK 545, departs …"; null = nothing given. */
export function departureSummary(d: Departure | null, timeZone: string, copy: Copy): string | null {
  if (!d) return null;
  const parts: string[] = [];
  if (d.leaveAt) parts.push(fill(copy.summaryLeave, { when: formatDateTimeShort(d.leaveAt, timeZone) }));
  if (d.flightNumber && d.departureAt) parts.push(fill(copy.summaryFlight, { flight: d.flightNumber, when: formatDateTimeShort(d.departureAt, timeZone) }));
  return parts.length ? parts.join(" · ") : null;
}

/** Ticked by default: the guest and members who haven't said when they leave. */
const defaultWhoFor = (members: readonly PartyMemberView[]) => members.filter((m) => m.you || !m.departure).map((m) => m.guestId);

/**
 * "Heading back" on /profile: when the guest needs to leave and, optionally, their return flight (times in IST),
 * saved through PUT /api/me/departure for them and anyone ticked under "Who is this for?". Shows a summary with
 * "Edit" once given.
 */
export function DepartureForm({ party, copy, timeZone, onSaved }: { party: PartyView; copy: Copy; timeZone: string; onSaved: (p: PartyView) => void }) {
  const me = party.members.find((m) => m.you) ?? party.members[0];
  const summary = departureSummary(me?.departure ?? null, timeZone, copy);
  const [editing, setEditing] = useState(!summary);
  const [v, setV] = useState<Values>(() => valuesOf(me?.departure ?? null, timeZone));
  const [errors, setErrors] = useState<Errors>({});
  const [whoFor, setWhoFor] = useState<string[]>(() => defaultWhoFor(party.members));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const set = (k: keyof Values, val: string) => setV((s) => ({ ...s, [k]: val }));

  function startEditing() {
    setV(valuesOf(me?.departure ?? null, timeZone));
    setWhoFor(defaultWhoFor(party.members));
    setErrors({});
    setMsg(null);
    setEditing(true);
  }

  async function send(body: Record<string, unknown>) {
    const applyTo = party.members.length > 1 ? whoFor : null;
    if (applyTo && applyTo.length === 0) return setMsg({ kind: "error", text: copy.whoForPickOne });
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/me/departure", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(applyTo ? { ...body, applyTo } : body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const issues = (data as { issues?: Record<string, string> } | null)?.issues ?? {};
        setErrors({ leaveDate: issues.leaveAt, flightNumber: issues.departureFlight, flightDate: issues.departureAt });
        return setMsg({ kind: "error", text: (data as { error?: string } | null)?.error ?? copy.error });
      }
      onSaved(data as PartyView);
      setEditing(false);
      setMsg({ kind: "ok", text: copy.saved });
    } catch {
      setMsg({ kind: "error", text: copy.error });
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Errors = {};
    const hasLeave = !!(v.leaveDate || v.leaveTime);
    if (hasLeave && !(v.leaveDate && v.leaveTime)) errs.leaveDate = copy.leaveNeeded;
    const hasFlight = !!(v.flightNumber.trim() || v.flightDate || v.flightTime);
    if (hasFlight && !v.flightNumber.trim()) errs.flightNumber = copy.flightNeedsNumber;
    if (hasFlight && !(v.flightDate && v.flightTime)) errs.flightDate = copy.flightNeedsTime;
    if (!hasLeave && !hasFlight) errs.leaveDate = copy.leaveNeeded;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    void send({
      leaveAt: hasLeave ? `${v.leaveDate}T${v.leaveTime}` : null,
      departureFlight: hasFlight ? v.flightNumber.trim() : null,
      departureAt: hasFlight ? `${v.flightDate}T${v.flightTime}` : null,
    });
  }

  const field = (k: keyof Values, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        name={k}
        value={v[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={errors[k] ? `departure-${k}-error` : undefined}
        {...props}
      />
      {errors[k] ? (
        <span id={`departure-${k}-error`} className="error-text">
          {errors[k]}
        </span>
      ) : null}
    </label>
  );

  return (
    <section id="departure" data-testid="departure-details" aria-labelledby="departure-title" className="card scroll-mt-24 px-6 py-8 sm:px-10 sm:py-10">
      <h2 id="departure-title" className="text-3xl font-normal">
        {copy.departureTitle}
      </h2>
      <p className="mt-2 text-ink-soft italic">{copy.departureIntro}</p>
      {!editing ? (
        <div className="mt-5 grid gap-3" data-testid="departure-summary">
          <p className="text-lg">{summary ?? copy.summaryNone}</p>
          <div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={startEditing}>
              {copy.edit}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-6 grid gap-5" aria-label={copy.departureTitle} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("leaveDate", copy.leaveDate, { type: "date" })}
            {field("leaveTime", copy.leaveTime, { type: "time" })}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {field("flightNumber", copy.flightNumber, { type: "text", autoComplete: "off", placeholder: "EK 545", maxLength: 40 })}
            {field("flightDate", copy.flightDate, { type: "date" })}
            {field("flightTime", copy.flightTime, { type: "time" })}
          </div>
          {party.members.length > 1 ? (
            <fieldset className="grid gap-2" data-testid="departure-who-for">
              <legend className="mb-1 font-medium">{copy.whoFor}</legend>
              {party.members.map((m) => (
                <label key={m.guestId} className="check">
                  <input
                    type="checkbox"
                    name="applyTo"
                    value={m.guestId}
                    checked={whoFor.includes(m.guestId)}
                    onChange={(e) => setWhoFor((w) => (e.target.checked ? [...w, m.guestId] : w.filter((id) => id !== m.guestId)))}
                  />
                  <span>
                    {m.you ? copy.whoForYou : `${m.firstName} ${m.lastName}`}
                    {m.you ? null : <span className="text-sm text-ink-soft"> · {departureSummary(m.departure, timeZone, copy) ?? copy.summaryNone}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn btn-gold" disabled={saving}>
              {saving ? copy.saving : copy.save}
            </button>
            {summary ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => void send({ leaveAt: null, departureFlight: null, departureAt: null })}>
                  {copy.clear}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => setEditing(false)}>
                  {copy.cancel}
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
      <p role="status" aria-live="polite" className={msg?.kind === "ok" ? "mt-3 text-ocean-deep" : "sr-only"} data-testid="departure-status">
        {msg?.kind === "ok" ? msg.text : ""}
      </p>
    </section>
  );
}
