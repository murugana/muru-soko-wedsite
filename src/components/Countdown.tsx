"use client";

import { useEffect, useState } from "react";
import { countdown, pad2 } from "@/lib/time";

const UNITS = [
  { key: "days", label: "Days" },
  { key: "hours", label: "Hours" },
  { key: "minutes", label: "Minutes" },
  { key: "seconds", label: "Seconds" },
] as const;

/**
 * Live countdown to `startsAt`. Hydration-safe: the server (and first client render) shows
 * placeholders in fixed-width cells, then ticks every second — no layout shift.
 * While `startsAt <= now < endsAt` it shows the "happening now" state.
 */
export function Countdown({
  startsAt,
  endsAt,
  happeningNowLabel = "Happening now",
}: {
  startsAt: string;
  /** End of the event (endsAt ?? startsAt + 2h), ISO */
  endsAt: string;
  happeningNowLabel?: string;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  const live = now !== null && now >= start && now < end;
  const over = now !== null && now >= end;
  const parts = now === null ? null : countdown(start, now);

  if (live || over) {
    return (
      <div data-testid="countdown" data-state={live ? "live" : "over"} className="flex min-h-[5.25rem] items-center justify-center" role="status">
        <p className="flex items-center gap-3 text-2xl text-gold-deep italic">
          {live ? (
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold opacity-50 motion-reduce:hidden" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gold-deep" />
            </span>
          ) : null}
          {live ? happeningNowLabel : null}
        </p>
      </div>
    );
  }

  const srText = parts
    ? `${parts.days} days, ${parts.hours} hours, ${parts.minutes} minutes to go`
    : "Counting down";

  return (
    <div data-testid="countdown" data-state={parts ? "counting" : "pending"} className="min-h-[5.25rem]">
      <p className="sr-only" aria-live="off">
        {srText}
      </p>
      <ol className="grid grid-cols-4 gap-1 sm:gap-3" aria-hidden="true">
        {UNITS.map((u, i) => (
          <li key={u.key} className="relative flex flex-col items-center">
            {i > 0 ? (
              <span className="absolute top-4 -left-1 h-6 w-px bg-[var(--line)] sm:-left-2" />
            ) : null}
            <span
              className="text-[2.6rem] leading-none font-medium text-ink tabular-nums sm:text-5xl"
              style={{ fontVariantNumeric: "lining-nums tabular-nums" }}
              data-unit={u.key}
            >
              {parts ? (u.key === "days" ? String(parts.days) : pad2(parts[u.key])) : "–"}
            </span>
            <span className="mt-2 text-[0.62rem] font-semibold tracking-[0.24em] text-ink-soft uppercase">{u.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
