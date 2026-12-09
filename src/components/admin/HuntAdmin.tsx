"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDuration, huntPath } from "@/lib/hunt";
import type { HuntAdminView, HuntStep, SignupCode } from "@/lib/types";
import { HuntQr } from "../HuntQr";
import { useReadOnly } from "./ReadOnly";

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: string; issues?: Record<string, string> } | null;
    return Object.values(data?.issues ?? {})[0] ?? data?.error ?? `Failed (${res.status})`;
  } catch {
    return "Couldn't reach the server";
  }
}

const duration = (from: string, to: string | null) => (to ? formatDuration(new Date(to).getTime() - new Date(from).getTime()) : null);

/** One code: its QR, link and clue (the clue leads to the *next* code; it can be written after the codes are printed). */
function StepRow({ step, isLast, total, busy, act }: { step: HuntStep; isLast: boolean; total: number; busy: boolean; act: (run: () => Promise<string | null>) => Promise<boolean> }) {
  const readOnly = useReadOnly();
  const [question, setQuestion] = useState(step.question ?? "");
  const [copied, setCopied] = useState(false);
  const dirty = question.trim() !== (step.question ?? "");
  const finalCode = step.position === total;

  async function copy() {
    const link = `${window.location.origin}${huntPath(step.token)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      window.prompt("Copy this link", link);
    }
  }

  return (
    <li className="grid gap-4 border-t border-[var(--line-soft)] py-5 sm:grid-cols-[7rem_1fr]" data-testid="hunt-step" data-position={step.position}>
      <div className="flex flex-col items-center gap-2">
        <HuntQr token={step.token} className="w-28" label={`QR code ${step.position}`} />
        <p className="eyebrow text-[0.68rem]">{step.position === 1 ? "Start · code 1" : `Code ${step.position}`}</p>
      </div>
      <div className="grid min-w-0 gap-2">
        <label className="label" htmlFor={`hunt-q-${step.id}`}>
          {finalCode ? "Message on the final code (optional)" : `Clue to code ${step.position + 1}`}
        </label>
        <textarea
          id={`hunt-q-${step.id}`}
          className="input min-h-20"
          value={question}
          maxLength={2000}
          readOnly={readOnly}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={readOnly ? "" : finalCode ? "A last word for whoever finds it…" : "Write the riddle that leads to the next code…"}
          data-testid="hunt-question"
        />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {!readOnly ? (
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={busy || !dirty}
              onClick={() => act(() => send(`/api/admin/hunt/steps/${step.id}`, "PATCH", { question }))}
              data-testid="hunt-question-save"
            >
              Save clue
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>
            {copied ? "Copied" : "Copy link"}
          </button>
          <span className="text-ink-soft" data-testid="hunt-found-by">
            Found by {step.foundBy}
          </span>
          {!readOnly && isLast && step.foundBy === 0 ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm ml-auto"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Delete code ${step.position}? Only do this if it hasn't been printed.`)) void act(() => send(`/api/admin/hunt/steps/${step.id}`, "DELETE"));
              }}
              data-testid="hunt-step-delete"
            >
              Delete
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * Admin → Hunt: open/close the hunt, pick the sign-up code offered to scanners who aren't on the guest list, make the
 * codes (in order; new ones are added at the end, so printed codes never change), write each code's clue, print them,
 * and see who's playing. Managers see it read-only.
 */
export function HuntAdmin({ hunt, codes }: { hunt: HuntAdminView; codes: Pick<SignupCode, "id" | "code" | "label" | "active">[] }) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState(false);
  // Where the last failure happened, so it shows next to the control that failed.
  const [error, setError] = useState<{ at: "settings" | "codes" | "players"; message: string } | null>(null);
  const total = hunt.steps.length;
  const finished = hunt.players.filter((p) => p.status === "finished").length;

  function actIn(at: "settings" | "codes" | "players") {
    return async (run: () => Promise<string | null>) => {
      setBusy(true);
      setError(null);
      const err = await run();
      setBusy(false);
      if (err) setError({ at, message: err });
      else router.refresh();
      return !err;
    };
  }
  const settingsAct = actIn("settings");
  const codesAct = actIn("codes");
  const playersAct = actIn("players");
  const errorIn = (at: "settings" | "codes" | "players") =>
    error?.at === at ? (
      <p className="error-text mt-3" role="alert" data-testid="hunt-error">
        {error.message}
      </p>
    ) : null;

  return (
    <div className="grid gap-10" data-testid="hunt-admin">
      <section className="card p-5 sm:p-8" aria-labelledby="hunt-settings-title">
        <h2 id="hunt-settings-title" className="text-2xl">
          Treasure hunt
        </h2>
        <p className="mt-2 text-sm text-ink-soft">
          Guests scan the codes in order. Each code shows the clue you write for it, which leads to the next code. Scanning a code out of order tells them to keep looking. While the hunt is closed, guests see &ldquo;starts soon&rdquo;; admins and managers can still play it to test.
        </p>
        <div className="mt-5 grid gap-4">
          <label className="check">
            <input
              type="checkbox"
              checked={hunt.open}
              disabled={readOnly || busy}
              onChange={(e) => settingsAct(() => send("/api/admin/hunt", "PATCH", { open: e.target.checked }))}
              data-testid="hunt-open"
            />
            <span>{hunt.open ? "Open: guests can play" : "Closed: guests see “starts soon”"}</span>
          </label>
          <div className="field">
            <label className="label" htmlFor="hunt-signup-code">
              Sign-up code for scanners not on the guest list
            </label>
            <select
              id="hunt-signup-code"
              className="input"
              value={hunt.signupCode?.id ?? ""}
              disabled={readOnly || busy}
              onChange={(e) => settingsAct(() => send("/api/admin/hunt", "PATCH", { signupCodeId: e.target.value || null }))}
              data-testid="hunt-signup-code"
            >
              <option value="">None: sign in only</option>
              {codes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}
                  {c.label ? ` · ${c.label}` : ""}
                  {c.active ? "" : " (off)"}
                </option>
              ))}
            </select>
            {hunt.signupCode && !hunt.signupCode.active ? <p className="error-text">This code is switched off, so the sign-in page won&apos;t offer it.</p> : null}
          </div>
        </div>
        {errorIn("settings")}
      </section>

      <section className="card p-5 sm:p-8" aria-labelledby="hunt-codes-title">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="hunt-codes-title" className="text-2xl">
            Codes <span className="text-base text-ink-soft">({total})</span>
          </h2>
          {total > 0 ? (
            <a className="btn btn-outline btn-sm" href="/hunt-codes" target="_blank" rel="noopener" data-testid="hunt-print">
              Print codes
            </a>
          ) : null}
        </div>
        <p className="mt-2 text-sm text-ink-soft">Code 1 is the starting code. Print them now and write the clues any time, even after they&apos;re printed.</p>
        {!readOnly ? (
          <form
            className="mt-5 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void codesAct(() => send("/api/admin/hunt/steps", "POST", { count }));
            }}
          >
            <div className="field">
              <label className="label" htmlFor="hunt-add-count">
                {total === 0 ? "How many codes" : "Add more codes"}
              </label>
              <input id="hunt-add-count" className="input w-24" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} data-testid="hunt-add-count" />
            </div>
            <button type="submit" className="btn btn-gold" disabled={busy || !(count >= 1 && count <= 50)} data-testid="hunt-add">
              {total === 0 ? "Make codes" : "Add codes"}
            </button>
          </form>
        ) : null}
        {errorIn("codes")}
        {total > 0 ? (
          <ol className="mt-5" data-testid="hunt-steps">
            {hunt.steps.map((s) => (
              <StepRow key={`${s.id}:${s.question ?? ""}`} step={s} isLast={s.position === total} total={total} busy={busy} act={codesAct} />
            ))}
          </ol>
        ) : null}
      </section>

      <section className="card p-5 sm:p-8" aria-labelledby="hunt-players-title" data-testid="hunt-players">
        <h2 id="hunt-players-title" className="text-2xl">
          Leaderboard <span className="text-base text-ink-soft">({finished} finished of {hunt.players.length} playing)</span>
        </h2>
        {hunt.players.length === 0 ? (
          <p className="mt-4 text-ink-soft italic">Nobody has found the starting code yet.</p>
        ) : (
          <ol className="mt-4 grid gap-2">
            {hunt.players.map((p, i) => (
              <li key={p.guestId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-[var(--line-soft)] pt-2" data-testid="hunt-player">
                <span className="w-6 text-ink-soft">{i + 1}.</span>
                <span className="min-w-0 flex-1">
                  {p.name}
                  {p.partyName ? <span className="text-sm text-ink-soft"> · {p.partyName}</span> : null}
                </span>
                <span className="text-sm">{p.status === "finished" ? `Finished in ${duration(p.startedAt, p.finishedAt)}` : `${p.found} of ${total} found`}</span>
                {!readOnly ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Reset ${p.name}'s hunt? They'll start again from the starting code.`)) void playersAct(() => send(`/api/admin/hunt/players/${p.guestId}`, "DELETE"));
                    }}
                    data-testid="hunt-player-reset"
                  >
                    Reset
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {errorIn("players")}
      </section>
    </div>
  );
}
