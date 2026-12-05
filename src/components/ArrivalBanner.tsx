"use client";

import { useEffect, useState } from "react";

export interface ArrivalBannerCopy {
  bannerImportant: string;
  bannerTitle: string;
  bannerBody: string;
  bannerCta: string;
  bannerSelfCta: string;
  /** May contain `{page}`, replaced by a link to the arrival form on the Getting There page. */
  bannerSelfDone: string;
  bannerSelfDoneLink?: string;
}

/** The confirmation text, with `{page}` turned into a link to the arrival form (/travel#arrival). */
function SelfDoneText({ text, linkText }: { text: string; linkText?: string }) {
  const [before, after] = text.split("{page}");
  if (after === undefined) return <>{text}</>;
  return (
    <>
      {before}
      <a href="/travel#arrival" className="link">
        {linkText ?? "Getting There page"}
      </a>
      {after}
    </>
  );
}

/** How long the "noted, you'll make your own way" confirmation stays before the banner is gone. */
export const SELF_DONE_MS = 6000;

/** The strip's placement: first thing in <main>, full width of the page column (gutters on phones). */
const STRIP = "notice-banner anim-fade mx-4 mt-4 px-5 py-5 sm:mx-6 sm:mt-6 sm:px-7 sm:py-6 md:mx-auto md:max-w-3xl";

/**
 * Important banner at the very top of the home page, shown while the guest has no arrival answer: links to the /travel
 * form, or "We'll get there ourselves" saves `{ selfArranged: true, applyTo: "unanswered" }` at once (the guest and
 * every party member without an answer yet; PUT /api/me/arrival), shows a brief confirmation and then disappears. The
 * server stops rendering it once the guest has an answer.
 */
export function ArrivalBanner({ copy }: { copy: ArrivalBannerCopy }) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "gone" | "error">("idle");
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (state !== "done") return;
    const t = setTimeout(() => setState("gone"), SELF_DONE_MS);
    return () => clearTimeout(t);
  }, [state]);

  async function selfArranged() {
    setState("saving");
    try {
      const res = await fetch("/api/me/arrival", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selfArranged: true, applyTo: "unanswered" }),
      });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "gone") return null;
  if (state === "done")
    return (
      <p data-testid="arrival-banner-done" role="status" className={`${STRIP} text-ink`}>
        <SelfDoneText text={copy.bannerSelfDone} linkText={copy.bannerSelfDoneLink} />
      </p>
    );

  return (
    <section
      data-testid="arrival-banner"
      data-hydrated={hydrated ? "true" : undefined}
      role="region"
      aria-labelledby="arrival-banner-badge arrival-banner-title"
      className={STRIP}
    >
      <p id="arrival-banner-badge" className="notice-badge">
        <span className="notice-badge-icon" aria-hidden="true">
          !
        </span>
        {copy.bannerImportant}
      </p>
      <p id="arrival-banner-title" className="mt-2 text-[1.65rem] leading-tight text-ink sm:text-3xl">
        {copy.bannerTitle}
      </p>
      <p className="mt-2 text-ink-soft">{copy.bannerBody}</p>
      <div data-testid="arrival-banner-actions" className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <a href="/travel#arrival" className="btn btn-gold w-full text-center sm:w-auto">
          {copy.bannerCta}
        </a>
        <button
          type="button"
          className="btn btn-outline w-full text-center sm:w-auto"
          disabled={!hydrated || state === "saving"}
          onClick={selfArranged}
        >
          {copy.bannerSelfCta}
        </button>
      </div>
      {state === "error" ? (
        <p role="alert" className="error-text mt-3">
          We couldn&apos;t save that. Please check your connection and try again.
        </p>
      ) : null}
    </section>
  );
}
