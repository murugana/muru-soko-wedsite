"use client";

import { useEffect, useState } from "react";

export interface ArrivalBannerCopy {
  bannerTitle: string;
  bannerBody: string;
  bannerCta: string;
  bannerSelfCta: string;
  bannerSelfDone: string;
}

/** How long the "noted, you'll make your own way" confirmation stays before the banner is gone. */
export const SELF_DONE_MS = 6000;

/**
 * Home-page reminder shown while nobody in the guest's party has added arrival details: links to the /travel form,
 * or "We'll get there ourselves" saves `{ selfArranged: true }` at once (PUT /api/me/arrival), shows a brief
 * confirmation and then disappears. The server stops rendering it once the party is done.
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
        body: JSON.stringify({ selfArranged: true }),
      });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "gone") return null;
  if (state === "done")
    return (
      <p data-testid="arrival-banner-done" role="status" className="card p-6 text-ocean-deep sm:p-7">
        {copy.bannerSelfDone}
      </p>
    );

  return (
    <aside
      data-testid="arrival-banner"
      data-hydrated={hydrated ? "true" : undefined}
      aria-labelledby="arrival-banner-title"
      className="card p-6 sm:p-7"
    >
      <p id="arrival-banner-title" className="eyebrow">
        {copy.bannerTitle}
      </p>
      <p className="mt-3 text-ink-soft">{copy.bannerBody}</p>
      <p className="mt-4 flex flex-wrap gap-3">
        <a href="/travel#arrival" className="btn btn-gold">
          {copy.bannerCta}
        </a>
        <button type="button" className="btn btn-outline" disabled={!hydrated || state === "saving"} onClick={selfArranged}>
          {copy.bannerSelfCta}
        </button>
      </p>
      {state === "error" ? (
        <p role="alert" className="error-text mt-3">
          We couldn&apos;t save that. Please check your connection and try again.
        </p>
      ) : null}
    </aside>
  );
}
