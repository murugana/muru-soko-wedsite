"use client";

import { useEffect, useRef, useState } from "react";
import type { UiCopy } from "@/lib/content";
import { formatDuration, huntProgress } from "@/lib/hunt";
import type { HuntScanOutcome, HuntScanResult, HuntView } from "@/lib/types";

type Copy = UiCopy["hunt"];

const fill = (t: string, vars: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (m, k: string) => String(vars[k] ?? m));

/** The banner after a scan: what happened, in the guest's words. */
function outcomeText(copy: Copy, outcome: HuntScanOutcome | "error", found: number): string | null {
  switch (outcome) {
    case "started":
      return copy.outcomeStarted;
    case "advanced":
      return fill(copy.outcomeAdvanced, { found });
    case "already-found":
      return copy.outcomeAlready;
    case "out-of-order":
      return copy.outcomeOutOfOrder;
    case "unknown":
      return copy.outcomeUnknown;
    case "error":
      return copy.outcomeError;
    default:
      return null; // "finished" shows the finish card; "closed" shows the closed note
  }
}

/**
 * The treasure hunt for one guest (/hunt). With `token` (/hunt/<token>, a scanned QR code) it first reports the scan
 * to POST /api/hunt/scan — the server decides whether it was the next code in order — then shows the result and
 * swaps the address to /hunt, so a reload doesn't scan again and the code's link isn't left in the history.
 */
export function HuntBoard({ initial, copy, token }: { initial: HuntView; copy: Copy; token?: string }) {
  const [view, setView] = useState(initial);
  const [outcome, setOutcome] = useState<HuntScanOutcome | "error" | null>(null);
  const [scanning, setScanning] = useState(Boolean(token));
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    (async () => {
      try {
        const res = await fetch("/api/hunt/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as HuntScanResult;
        setView(body.view);
        setOutcome(body.outcome);
      } catch {
        setOutcome("error");
      } finally {
        setScanning(false);
        window.history.replaceState(window.history.state, "", "/hunt");
      }
    })();
  }, [token]);

  const p = huntProgress(view.found, view.total);
  const banner = outcome ? outcomeText(copy, outcome, view.found) : null;
  const bad = outcome === "out-of-order" || outcome === "unknown" || outcome === "error";
  const duration =
    view.status === "finished" && view.startedAt && view.finishedAt
      ? formatDuration(new Date(view.finishedAt).getTime() - new Date(view.startedAt).getTime())
      : null;

  return (
    <div className="grid gap-6" data-testid="hunt-board" aria-busy={scanning}>
      {banner ? (
        <div role="status" className="notice-banner px-5 py-4" data-testid="hunt-outcome" data-outcome={outcome ?? undefined}>
          <p className={bad ? "text-rose" : "text-ink"}>{banner}</p>
        </div>
      ) : null}

      {view.preview ? (
        <p className="text-center text-sm text-ink-soft italic" data-testid="hunt-preview">
          {copy.staffPreview}
        </p>
      ) : null}

      {scanning ? (
        <section className="card min-h-32 px-6 py-8" data-testid="hunt-checking" />
      ) : !view.open ? (
        <section className="card px-6 py-8 text-center" data-testid="hunt-closed">
          <p className="text-ink-soft italic">{copy.closed}</p>
        </section>
      ) : view.status === "finished" ? (
        <section className="card px-6 py-8 text-center" data-testid="hunt-finished">
          <p className="eyebrow">{fill(copy.progress, { found: p.found, total: p.total })}</p>
          <h2 className="mt-3 text-3xl font-normal">{copy.finishedTitle}</h2>
          {duration ? <p className="mt-3 text-ink-soft italic">{fill(copy.finishedBody, { duration })}</p> : null}
        </section>
      ) : view.status === "not-started" || view.total === 0 ? (
        <section className="card px-6 py-8 text-center" data-testid="hunt-not-started">
          <p className="text-ink-soft italic">{copy.notStarted}</p>
        </section>
      ) : (
        <>
          <section className="card px-6 py-6" aria-label="Progress" data-testid="hunt-progress">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="eyebrow">{fill(copy.progress, { found: p.found, total: p.total })}</p>
              <p className="text-sm text-ink-soft">{fill(copy.remaining, { left: p.left })}</p>
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--line-soft)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={p.total}
              aria-valuenow={p.found}
              aria-label={fill(copy.complete, { percent: p.percent })}
            >
              <div className="h-full rounded-full bg-gold transition-[width] duration-500" style={{ width: `${p.percent}%` }} />
            </div>
            <p className="mt-2 text-right text-sm text-ink-soft italic" data-testid="hunt-percent">
              {fill(copy.complete, { percent: p.percent })}
            </p>
          </section>
          <section className="card px-6 py-6 text-center" data-testid="hunt-clue">
            <p className="eyebrow">{copy.clueTitle}</p>
            {view.clue ? (
              <p className="mt-3 text-xl leading-relaxed whitespace-pre-line">{view.clue}</p>
            ) : (
              <p className="mt-3 text-ink-soft italic">{copy.clueMissing}</p>
            )}
          </section>
        </>
      )}

      {scanning ? null : <Leaderboard view={view} copy={copy} />}
    </div>
  );
}

/** Everyone's progress, for every guest (short names only; Admin → Hunt has the full list). */
function Leaderboard({ view, copy }: { view: HuntView; copy: Copy }) {
  return (
    <section className="card px-6 py-6" aria-labelledby="hunt-leaderboard-title" data-testid="hunt-leaderboard">
      <h2 id="hunt-leaderboard-title" className="eyebrow text-center">
        {copy.leaderboardTitle}
      </h2>
      {view.leaderboard.length === 0 ? (
        <p className="mt-3 text-center text-ink-soft italic" data-testid="hunt-leaderboard-empty">
          {copy.leaderboardEmpty}
        </p>
      ) : (
        <ol className="mt-3 grid gap-2">
          {view.leaderboard.map((p, i) => (
            <li
              key={i}
              className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-[var(--line-soft)] pt-2 ${p.you ? "font-semibold" : ""}`}
              data-testid="hunt-leader"
              data-you={p.you ? "true" : undefined}
            >
              <span className="w-6 text-ink-soft">{i + 1}.</span>
              <span className="min-w-0 flex-1">
                {p.name}
                {p.you ? <span className="text-sm font-normal text-ink-soft italic"> ({copy.leaderboardYou})</span> : null}
              </span>
              <span className="text-sm">
                {p.status === "finished" && p.durationMs !== null
                  ? fill(copy.leaderboardFinished, { duration: formatDuration(p.durationMs) })
                  : fill(copy.leaderboardPlaying, { found: p.found, total: view.total })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
