"use client";

import { useEffect, useState } from "react";
import {
  arrivalToFormValues,
  buildArrivalPayload,
  formatArrival,
  type ArrivalFormErrors,
  type ArrivalFormValues,
} from "@/lib/arrival";
import type { ArrivalResponse } from "@/lib/types";

export interface ArrivalCopy {
  title: string;
  intro: string;
  /** "{name} has already added your party's arrival: {flight}." */
  partyDone: string;
  /** "{name} told us your party will make its own way…" */
  partyDoneSelf: string;
  saved: string;
  /** Shown while the guest said they'll make their own way (+ undo button and the message after undoing). */
  selfArranged: string;
  selfArrangedUndo: string;
  selfArrangedUndone: string;
}

type Load = { kind: "loading" } | { kind: "ready"; data: ArrivalResponse } | { kind: "error" };

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/**
 * Guest's own flight + landing time at Chennai (on the static /travel page): loads and saves through
 * GET/PUT /api/me/arrival, so the page itself stays pre-built. Times are entered and shown in IST.
 */
export function ArrivalForm({ copy, timeZone }: { copy: ArrivalCopy; timeZone: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [v, setV] = useState<ArrivalFormValues>({ flightNumber: "", date: "", time: "" });
  const [errors, setErrors] = useState<ArrivalFormErrors>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // Until hydrated, a submit would fall back to a native GET.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
    let cancelled = false;
    fetch("/api/me/arrival", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as ArrivalResponse;
        if (cancelled) return;
        setLoad({ kind: "ready", data });
        setV(arrivalToFormValues(data.arrival, timeZone));
      })
      .catch(() => !cancelled && setLoad({ kind: "error" }));
    return () => {
      cancelled = true;
    };
  }, [timeZone]);

  const set = <K extends keyof ArrivalFormValues>(k: K, val: string) => setV((s) => ({ ...s, [k]: val }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const { payload, errors: errs } = buildArrivalPayload(v, timeZone);
    setErrors(errs);
    if (!payload) return;
    setSaving(true);
    try {
      const res = await fetch("/api/me/arrival", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; issues?: Record<string, string> };
        const issues = body.issues ?? {};
        setErrors({ flightNumber: issues.flightNumber, date: issues.arrivalAt });
        return setMsg({ kind: "error", text: res.status === 401 ? "Please log in again." : "Please check your details and try again." });
      }
      const data = (await res.json()) as ArrivalResponse;
      setLoad({ kind: "ready", data });
      setV(arrivalToFormValues(data.arrival, timeZone));
      setMsg({ kind: "ok", text: copy.saved });
    } catch {
      setMsg({ kind: "error", text: "We couldn't reach the server. Please check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  /** Undo "We'll get there ourselves". */
  async function undoSelfArranged() {
    setMsg(null);
    setSaving(true);
    try {
      const res = await fetch("/api/me/arrival", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selfArranged: false }),
      });
      if (!res.ok) return setMsg({ kind: "error", text: res.status === 401 ? "Please log in again." : "Something went wrong. Please try again." });
      setLoad({ kind: "ready", data: (await res.json()) as ArrivalResponse });
      setMsg({ kind: "ok", text: copy.selfArrangedUndone });
    } catch {
      setMsg({ kind: "error", text: "We couldn't reach the server. Please check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  const data = load.kind === "ready" ? load.data : null;
  const selfArranged = !!data?.selfArranged && !data.arrival;
  // Another party member already answered for the party (the guest can still add their own flight).
  const byOther = data && !data.arrival && !selfArranged ? data.party.filledBy : null;

  const field = (k: keyof ArrivalFormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        name={k}
        value={v[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={errors[k] ? `arrival-${k}-error` : undefined}
        {...props}
      />
      {errors[k] ? (
        <span id={`arrival-${k}-error`} className="error-text">
          {errors[k]}
        </span>
      ) : null}
    </label>
  );

  return (
    <section id="arrival" data-testid="arrival-details" data-state={load.kind} aria-labelledby="arrival-title" className="card scroll-mt-24 px-6 py-8 sm:px-10 sm:py-10">
      <h2 id="arrival-title" className="text-3xl font-normal">
        {copy.title}
      </h2>
      <p className="mt-2 text-ink-soft italic">{copy.intro}</p>
      {byOther ? (
        <p className="mt-4 text-ocean-deep" data-testid="arrival-party-done">
          {byOther.arrival
            ? fill(copy.partyDone, { name: `${byOther.firstName} ${byOther.lastName}`, flight: formatArrival(byOther.arrival, timeZone) })
            : fill(copy.partyDoneSelf, { name: `${byOther.firstName} ${byOther.lastName}` })}
        </p>
      ) : null}
      {selfArranged ? (
        <div className="mt-4 flex flex-wrap items-center gap-3" data-testid="arrival-self-arranged">
          <p className="text-ocean-deep">{copy.selfArranged}</p>
          <button type="button" className="btn btn-outline btn-sm" disabled={!hydrated || saving} onClick={undoSelfArranged}>
            {copy.selfArrangedUndo}
          </button>
        </div>
      ) : null}
      {load.kind === "error" ? (
        <p role="alert" className="error-text mt-4">
          We couldn&apos;t load your arrival details. Please refresh the page.
        </p>
      ) : null}
      <form
        onSubmit={onSubmit}
        method="post"
        noValidate
        className="mt-6 grid gap-5"
        aria-label="Arrival details"
        data-hydrated={hydrated && load.kind !== "loading" ? "true" : undefined}
      >
        <div className="grid gap-5 sm:grid-cols-3">
          {field("flightNumber", "Flight number", { type: "text", autoCapitalize: "characters", autoComplete: "off", spellCheck: false, placeholder: "EK 544" })}
          {field("date", "Arrival date", { type: "date" })}
          {field("time", "Landing time (IST)", { type: "time" })}
        </div>
        {msg ? (
          <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
            {msg.text}
          </p>
        ) : null}
        <div>
          <button type="submit" className="btn btn-gold" disabled={!hydrated || saving || load.kind !== "ready"}>
            {saving ? "Saving…" : "Save arrival details"}
          </button>
        </div>
      </form>
    </section>
  );
}
