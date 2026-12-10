/**
 * Treasure hunt helpers shared by the server and the pages (pure). The state machine itself is in
 * src/server/hunt.ts; this file holds the rules that both sides need to agree on.
 *
 * A player's state is one number, `found`: how many codes they've found, in order. With `total` codes:
 *   found = 0 (no row)       → not started: only the starting code (position 1) counts
 *   0 < found < total        → playing: code `found + 1` is the next one
 *   found >= total (> 0)     → finished
 * Scanning code `p`: p = found + 1 moves them on; p <= found was already found; p > found + 1 is out of order.
 */
import type { HuntScanOutcome, HuntStatus } from "./types";

export function huntStatus(found: number, total: number): HuntStatus {
  if (found <= 0) return "not-started";
  return total > 0 && found >= total ? "finished" : "playing";
}

/** What scanning the code at `position` does for a player who has found `found` of `total` codes. */
export function scanOutcome(found: number, position: number, total: number): Exclude<HuntScanOutcome, "closed" | "unknown"> {
  if (position <= found) return "already-found";
  if (position > found + 1) return "out-of-order";
  if (position >= total) return "finished";
  return position === 1 ? "started" : "advanced";
}

/** "{found} of {total}", what's left and the percentage, for the progress bar. */
export function huntProgress(found: number, total: number): { found: number; total: number; left: number; percent: number } {
  const done = Math.max(0, Math.min(found, total));
  return { found: done, total, left: Math.max(0, total - done), percent: total > 0 ? Math.round((done / total) * 100) : 0 };
}

/** A play time in words: "45 sec", "12 min", "1 hr 5 min". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} sec`;
  const totalMinutes = Math.round(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours} hr ${minutes} min` : `${hours} hr`;
}

/**
 * A player's name on the guests' leaderboard: the first name in full, then the initial of every other name
 * ("Vaisagh Vasudevan Thampi" → "Vaisagh V T"). Admins see full names in Admin → Hunt.
 */
export function leaderboardName(firstName: string, lastName: string): string {
  const [first = "", ...rest] = `${firstName} ${lastName}`.trim().split(/\s+/);
  return [first, ...rest.map((w) => w.charAt(0).toUpperCase())].filter(Boolean).join(" ");
}

/** The QR code's link: `${origin}/hunt/${token}`. */
export const huntPath = (token: string) => `/hunt/${token}`;

/** A /hunt/<token> path (where to go back to after signing in); anything else → null. */
export function safeHuntPath(next: string | null | undefined): string | null {
  return next && /^\/hunt\/[A-Za-z0-9_-]{8,64}$/.test(next) ? next : null;
}
