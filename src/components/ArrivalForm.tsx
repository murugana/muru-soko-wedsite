"use client";

import { useEffect, useRef, useState } from "react";
import { arrivalToFormValues, buildArrivalPayload, type ArrivalFormErrors, type ArrivalFormValues } from "@/lib/arrival";
import { arrivalSummary } from "@/lib/arrival-summary";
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
  /** Summary byline "Added by {name} · {when}" / "Added by {name}", and its buttons. */
  summaryBy: string;
  summaryByNoDate: string;
  summaryEdit: string;
  summaryAddOwn: string;
  summaryCancel: string;
}

type Load = { kind: "loading" } | { kind: "ready"; data: ArrivalResponse } | { kind: "error" };
type FocusTarget = "summary" | "edit" | "flight" | null;
const EMPTY: ArrivalFormValues = { flightNumber: "", date: "", time: "" };

/**
 * Guest's own flight + landing time at Chennai (on the static /travel page): loads and saves through
 * GET/PUT /api/me/arrival, so the page itself stays pre-built. Times are entered and shown in IST.
 *
 * Once the party has an arrival answer it's shown as a settled, read-only summary (flight, landing time, who added it
 * and when) with "Edit" (→ the form, pre-filled; "Cancel" goes back without saving) — or "Undo" for "own way". With
 * nothing entered yet the empty form is shown. Confirmations go to a polite live region.
 */
export function ArrivalForm({ copy, timeZone }: { copy: ArrivalCopy; timeZone: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [v, setV] = useState<ArrivalFormValues>(EMPTY);
  const [errors, setErrors] = useState<ArrivalFormErrors>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<FocusTarget>(null);
  // Until hydrated, a submit would fall back to a native GET.
  const [hydrated, setHydrated] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const flightRef = useRef<HTMLInputElement>(null);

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

  // Move focus once the view has switched (summary ↔ form).
  useEffect(() => {
    if (!focus) return;
    const el = focus === "summary" ? summaryRef.current : focus === "edit" ? editRef.current : flightRef.current;
    el?.focus();
    setFocus(null);
  }, [focus]);

  const data = load.kind === "ready" ? load.data : null;
  const summary = data ? arrivalSummary(data, timeZone, copy) : null;
  const showSummary = !!summary && !editing;

  const set = <K extends keyof ArrivalFormValues>(k: K, val: string) => setV((s) => ({ ...s, [k]: val }));

  function startEditing() {
    setMsg(null);
    setErrors({});
    // Editing the guest's own flight starts from it; otherwise (own way, or another member answered) from blank.
    setV(arrivalToFormValues(data?.arrival ?? null, timeZone));
    setEditing(true);
    setFocus("flight");
  }

  function cancelEditing() {
    setMsg(null);
    setErrors({});
    setEditing(false);
    setFocus("edit");
  }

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
      setEditing(false);
      setMsg({ kind: "ok", text: copy.saved });
      setFocus("summary");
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
      const data = (await res.json()) as ArrivalResponse;
      setLoad({ kind: "ready", data });
      setV(arrivalToFormValues(data.arrival, timeZone));
      setEditing(false);
      setMsg({ kind: "ok", text: copy.selfArrangedUndone });
      setFocus("flight");
    } catch {
      setMsg({ kind: "error", text: "We couldn't reach the server. Please check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  const field = (
    k: keyof ArrivalFormValues,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement>,
    ref?: React.Ref<HTMLInputElement>,
  ) => (
    <label className="field">
      <span>{label}</span>
      <input
        ref={ref}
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
      {showSummary && summary ? (
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="group"
          aria-label="Saved arrival details"
          data-testid="arrival-summary"
          data-kind={summary.kind}
          data-by={summary.by}
          data-hydrated={hydrated ? "true" : undefined}
          className="mt-6 border-t border-[var(--line-soft)] pt-5 outline-none"
        >
          {summary.by === "party" ? (
            <p className="text-ocean-deep" data-testid="arrival-party-done">
              {summary.text}
            </p>
          ) : summary.kind === "self" ? (
            <p className="text-ocean-deep" data-testid="arrival-self-arranged">
              {summary.text}
            </p>
          ) : (
            <p className="text-2xl" data-testid="arrival-summary-flight">
              {summary.text}
            </p>
          )}
          {summary.byline ? (
            <p className="mt-1 text-sm text-ink-soft" data-testid="arrival-summary-by">
              {summary.byline}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button ref={editRef} type="button" className="btn btn-outline btn-sm" disabled={!hydrated || saving} onClick={startEditing}>
              {summary.by === "party" ? copy.summaryAddOwn : copy.summaryEdit}
            </button>
            {summary.by === "you" && summary.kind === "self" ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={!hydrated || saving} onClick={undoSelfArranged}>
                {copy.selfArrangedUndo}
              </button>
            ) : null}
          </div>
          {msg?.kind === "error" ? (
            <p role="alert" className="error-text mt-3">
              {msg.text}
            </p>
          ) : null}
        </div>
      ) : null}
      {load.kind === "error" ? (
        <p role="alert" className="error-text mt-4">
          We couldn&apos;t load your arrival details. Please refresh the page.
        </p>
      ) : null}
      {showSummary ? null : (
        <form
          onSubmit={onSubmit}
          method="post"
          noValidate
          className="mt-6 grid gap-5"
          aria-label="Arrival details"
          data-hydrated={hydrated && load.kind !== "loading" ? "true" : undefined}
        >
          <div className="grid gap-5 sm:grid-cols-3">
            {field(
              "flightNumber",
              "Flight number",
              { type: "text", autoCapitalize: "characters", autoComplete: "off", spellCheck: false, placeholder: "EK 544" },
              flightRef,
            )}
            {field("date", "Arrival date", { type: "date" })}
            {field("time", "Landing time (IST)", { type: "time" })}
          </div>
          {msg?.kind === "error" ? (
            <p role="alert" className="error-text">
              {msg.text}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn btn-gold" disabled={!hydrated || saving || load.kind !== "ready"}>
              {saving ? "Saving…" : "Save arrival details"}
            </button>
            {editing && summary ? (
              <button type="button" className="btn btn-ghost" disabled={saving} onClick={cancelEditing}>
                {copy.summaryCancel}
              </button>
            ) : null}
          </div>
        </form>
      )}
      {/* Always in the DOM so screen readers announce confirmations (saved / undone) when the view switches. */}
      <p role="status" aria-live="polite" data-testid="arrival-status" className={msg?.kind === "ok" ? "mt-4 text-ocean-deep" : "sr-only"}>
        {msg?.kind === "ok" ? msg.text : ""}
      </p>
    </section>
  );
}
