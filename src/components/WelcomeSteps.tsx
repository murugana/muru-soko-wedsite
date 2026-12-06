"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { PartyView } from "@/lib/types";
import { ArrivalForm, type ArrivalCopy } from "./ArrivalForm";
import { AddMember } from "./PartyManager";

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
const STEPS = ["stay", "events", "transport", "arrival", "party"] as const;
type Step = (typeof STEPS)[number];

/**
 * /welcome, one question per step: where they're staying → which events → transport → their flight (the /travel
 * form) → add their party → home. Answers are saved as they go (PATCH /api/me/party/:id, the same as /party); every
 * step can be skipped. Finishing (or skipping the last step) clears the pending flag (POST /api/me/welcome).
 */
export function WelcomeSteps({ initial, copy, party: partyCopy, arrival, timeZone }: { initial: PartyView; copy: UiCopy["welcome"]; party: UiCopy["party"]; arrival: ArrivalCopy; timeZone: string }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const me = view.members.find((m) => m.you)!;
  const [index, setIndex] = useState(0);
  const step: Step = STEPS[index];
  const [stay, setStay] = useState(me.stay === "hotel" ? `hotel:${me.hotelName}` : (me.stay ?? ""));
  const [attending, setAttending] = useState<string[]>(me.attending ?? me.events.map((e) => e.id));
  const [transport, setTransport] = useState<boolean | null>(me.needsTransport);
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

  const next = () => (index === STEPS.length - 1 ? void finish() : setIndex(index + 1));

  async function saveAndNext() {
    let body: Record<string, unknown> | null = null;
    if (step === "stay" && stay) body = stay.startsWith("hotel:") ? { stay: "hotel", hotelName: stay.slice(6) } : { stay };
    if (step === "events") body = { attending };
    if (step === "transport" && transport !== null) body = { needsTransport: transport };
    if (body && !(await save(body))) return;
    next();
  }

  const title = { stay: copy.stayTitle, events: copy.eventsTitle, transport: copy.transportTitle, arrival: copy.arrivalTitle, party: copy.partyTitle }[step];

  return (
    <div className="grid gap-6" data-testid="welcome" data-step={step} data-hydrated={hydrated ? "true" : undefined}>
      <section className="card px-6 py-7 sm:px-9 sm:py-8" aria-labelledby="welcome-step-title">
        <p className="eyebrow" data-testid="welcome-progress">
          {fill(copy.step, { n: String(index + 1), total: String(STEPS.length) })}
        </p>
        <h2 id="welcome-step-title" ref={headingRef} tabIndex={-1} className="mt-2 text-2xl font-normal outline-none">
          {title}
        </h2>

        <div className="mt-5">
          {step === "stay" ? (
            <fieldset className="grid gap-2">
              <legend className="sr-only">{title}</legend>
              {[
                { value: "resort", label: fill(partyCopy.stayResort, { resort: view.resortName }) },
                ...view.hotels.map((h) => ({ value: `hotel:${h}`, label: h })),
                { value: "none", label: partyCopy.stayNone },
              ].map((o) => (
                <label key={o.value} className="check">
                  <input type="radio" name="welcome-stay" checked={stay === o.value} onChange={() => setStay(o.value)} />
                  <span>{o.label}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {step === "events" ? (
            <fieldset className="grid gap-2">
              <legend className="sr-only">{title}</legend>
              {me.events.length === 0 ? <p className="text-sm text-ink-soft italic">{partyCopy.eventsNone}</p> : null}
              {me.events.map((ev) => (
                <label key={ev.id} className="check">
                  <input
                    type="checkbox"
                    checked={attending.includes(ev.id)}
                    onChange={(e) => setAttending((a) => (e.target.checked ? [...a.filter((x) => x !== ev.id), ev.id] : a.filter((x) => x !== ev.id)))}
                  />
                  <span>{ev.title}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {step === "transport" ? (
            <fieldset className="grid gap-2">
              <legend className="sr-only">{title}</legend>
              <p className="mb-1 text-sm text-ink-soft">{copy.transportHelp}</p>
              <div className="flex flex-wrap gap-5">
                <label className="check">
                  <input type="radio" name="welcome-transport" checked={transport === true} onChange={() => setTransport(true)} />
                  <span>{partyCopy.transportYes}</span>
                </label>
                <label className="check">
                  <input type="radio" name="welcome-transport" checked={transport === false} onChange={() => setTransport(false)} />
                  <span>{partyCopy.transportNo}</span>
                </label>
              </div>
            </fieldset>
          ) : null}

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
          {step !== "party" && step !== "arrival" ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={next}>
              {copy.skip}
            </button>
          ) : null}
        </div>
      </section>

      {step === "party" ? (
        <AddMember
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
