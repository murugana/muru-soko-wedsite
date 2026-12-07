"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { PartyView } from "@/lib/types";
import { ArrivalForm, type ArrivalCopy } from "./ArrivalForm";
import { AddMember, contextFor } from "./PartyManager";
import { bodyFor, PROFILE_ORDER, PROFILE_QUESTIONS, QuestionEditor, sameValue, valuesOf, type ProfileKey, type ProfileValues } from "./profile-questions";

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/** One step per profile question (src/components/profile-questions.tsx, in order), then the flight, then the party. */
export const WELCOME_STEPS = [...PROFILE_ORDER, "arrival", "party"] as const;
type Step = ProfileKey | "arrival" | "party";

/**
 * /welcome, one question per step: every profile question (the same forms as on /party) → their flight (the /travel
 * form) → add their party (with "Same as …" for each question) → home. Answers are saved as they go (PATCH
 * /api/me/party/:id); every step can be skipped. Finishing clears the pending flag (POST /api/me/welcome).
 */
export function WelcomeSteps({ initial, copy, party: partyCopy, arrival, timeZone }: { initial: PartyView; copy: UiCopy["welcome"]; party: UiCopy["party"]; arrival: ArrivalCopy; timeZone: string }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const me = view.members.find((m) => m.you)!;
  const [index, setIndex] = useState(0);
  const step = WELCOME_STEPS[index] as Step;
  const [values, setValues] = useState<ProfileValues>(() => {
    const v = valuesOf(me);
    // Not answered yet: start with every event ticked (most guests come to all of theirs).
    return v.attending === null ? { ...v, attending: me.events.map((e) => e.id) } : v;
  });
  const setValue = <K extends ProfileKey>(k: K, v: ProfileValues[K]) => setValues((x) => ({ ...x, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    // Move focus to the new question (not on first render).
    if (moved.current) headingRef.current?.focus();
    moved.current = true;
  }, [index]);
  const isQuestion = (s: Step): s is ProfileKey => (PROFILE_ORDER as string[]).includes(s);

  async function save(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/me/party/${me.guestId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError((data as { error?: string } | null)?.error ?? partyCopy.error);
        return false;
      }
      setView(data as PartyView);
      return true;
    } catch {
      setError(partyCopy.error);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      await fetch("/api/me/welcome", { method: "POST" });
    } catch {
      // Not fatal: they'll see the questions again next time.
    }
    router.replace("/");
    router.refresh();
  }

  const next = () => (index === WELCOME_STEPS.length - 1 ? void finish() : setIndex(index + 1));

  async function saveAndNext() {
    if (isQuestion(step)) {
      const saved = valuesOf(me);
      const v = values[step];
      // "Not answered" stays unsaved; anything else that differs from what's stored is saved.
      const blank = v === null || v === "";
      if (!blank && !sameValue(step, v as never, saved[step] as never) && !(await save(bodyFor(step, v as never)))) return;
    }
    next();
  }

  const title = isQuestion(step) ? PROFILE_QUESTIONS[step].welcomeTitle(copy) : step === "arrival" ? copy.arrivalTitle : copy.partyTitle;
  const help = step === "needsTransport" ? copy.transportHelp : null;

  return (
    <div className="grid gap-6" data-testid="welcome" data-step={step} data-hydrated={hydrated ? "true" : undefined}>
      <section className="card px-6 py-7 sm:px-9 sm:py-8" aria-labelledby="welcome-step-title">
        <p className="eyebrow" data-testid="welcome-progress">
          {fill(copy.step, { n: String(index + 1), total: String(WELCOME_STEPS.length) })}
        </p>
        <h2 id="welcome-step-title" ref={headingRef} tabIndex={-1} className="mt-2 text-2xl font-normal outline-none">
          {title}
        </h2>
        {help ? <p className="mt-1 text-sm text-ink-soft">{help}</p> : null}

        <div className="mt-5">
          {isQuestion(step) ? <QuestionEditor k={step} values={values} setValue={setValue} ctx={contextFor(me, view, "welcome")} copy={partyCopy} /> : null}
          {step === "arrival" ? <ArrivalForm copy={arrival} timeZone={timeZone} /> : null}
          {step === "party" ? (
            <div className="grid gap-4">
              <p className="text-ink-soft italic">{copy.partyIntro}</p>
              {added.length ? (
                <ul className="grid gap-1" data-testid="welcome-added">
                  {added.map((n) => (
                    <li key={n}>{fill(copy.added, { name: n })}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="error-text mt-4">
            {error}
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {step === "party" ? (
            <button type="button" className="btn btn-gold" disabled={!hydrated || busy} onClick={finish}>
              {copy.finish}
            </button>
          ) : (
            <button type="button" className="btn btn-gold" disabled={!hydrated || busy} onClick={saveAndNext}>
              {copy.next}
            </button>
          )}
          {index > 0 ? (
            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => setIndex(index - 1)}>
              {copy.back}
            </button>
          ) : null}
          {isQuestion(step) ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={next}>
              {copy.skip}
            </button>
          ) : null}
        </div>
      </section>

      {step === "party" ? (
        <AddMember
          party={view}
          copy={partyCopy}
          hydrated={hydrated}
          onAdded={(p) => {
            const before = new Set(view.members.map((m) => m.guestId));
            const fresh = p.members.filter((m) => !before.has(m.guestId)).map((m) => `${m.firstName} ${m.lastName}`);
            setAdded((a) => [...a, ...fresh]);
            setView(p);
          }}
        />
      ) : null}
    </div>
  );
}
