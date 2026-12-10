/**
 * Treasure hunt (Dec 2026): printed QR codes in a fixed order, each opening /hunt/<token>. Each logged-in guest has
 * their own progress (hunt_progress.found = codes found, in order); the rules are in src/lib/hunt.ts.
 *
 * - The hunt is closed until an admin opens it (hunt_settings.open). While closed, guests' scans change nothing
 *   ("starts soon"); admins and managers can still play, to test the printed codes.
 * - A scan only moves a player on when it's the next code. The update is conditional on the current `found`, so two
 *   quick scans can't skip a code or count twice.
 * - Finding the last code sets finished_at and tells every admin + manager ("hunt-finished"), except the player.
 * - Admins add codes at the end only (Admin → Hunt), so printed codes keep their place; only the last code can be
 *   deleted, and only while nobody has found it. Clues can be written or changed any time.
 * Nothing here is cached (cached()), so no data_versions trigger is needed.
 */
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { fill, getUi } from "@/lib/content";
import { formatDuration, huntStatus, leaderboardName, scanOutcome } from "@/lib/hunt";
import type { GuestProfile, HuntAdminView, HuntLeader, HuntPlayer, HuntScanResult, HuntStep, HuntView } from "@/lib/types";
import { isStaff } from "./auth";
import { getDb } from "./db";
import { guests, huntProgress, huntSettings, huntSteps, signupCodes, type HuntProgressRow } from "./db/schema";
import { staffIds } from "./guest-change-notify";
import { HttpError } from "./http";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Where the "hunt-finished" notice links to. */
export const HUNT_ADMIN_URL = "/admin#hunt";
/** Most codes one "Add codes" can make. */
export const MAX_NEW_STEPS = 50;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const nameOf = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/** 16 URL-safe characters (96 bits): can't be guessed from another code. */
export const newHuntToken = () => randomBytes(12).toString("base64url");

export async function getHuntSettings(): Promise<{ open: boolean; signupCodeId: string | null }> {
  const db = await getDb();
  const [row] = await db.select().from(huntSettings).where(eq(huntSettings.id, 1)).limit(1);
  return { open: !!row?.open, signupCodeId: row?.signupCodeId ?? null };
}

async function countSteps(): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(huntSteps);
  return row?.n ?? 0;
}

async function progressOf(guestId: string): Promise<HuntProgressRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(huntProgress).where(eq(huntProgress.guestId, guestId)).limit(1);
  return row ?? null;
}

type RankedPlayer = HuntPlayer & { firstName: string; lastName: string };

/** Everyone who has started, ranked: finished first (fastest first), then most codes found, then who started first. */
async function rankedPlayers(total: number): Promise<RankedPlayer[]> {
  const db = await getDb();
  const rows = await db
    .select({ p: huntProgress, firstName: guests.firstName, lastName: guests.lastName, partyName: guests.partyName })
    .from(huntProgress)
    .innerJoin(guests, eq(guests.id, huntProgress.guestId));
  const players: RankedPlayer[] = rows.map((r) => {
    const status = huntStatus(r.p.found, total);
    return {
      guestId: r.p.guestId,
      name: nameOf(r),
      firstName: r.firstName,
      lastName: r.lastName,
      partyName: r.partyName,
      found: Math.min(r.p.found, total),
      status,
      startedAt: r.p.startedAt.toISOString(),
      finishedAt: status === "finished" ? iso(r.p.finishedAt) : null,
    };
  });
  const playTime = (p: HuntPlayer) => (p.finishedAt ? Date.parse(p.finishedAt) - Date.parse(p.startedAt) : Infinity);
  players.sort((a, b) => playTime(a) - playTime(b) || b.found - a.found || a.startedAt.localeCompare(b.startedAt) || a.name.localeCompare(b.name));
  return players;
}

/** The guests' leaderboard: short names only (leaderboardName), and which row is the viewer. */
function leaderboardFor(players: RankedPlayer[], viewerId: string): HuntLeader[] {
  return players.map((p) => ({
    name: leaderboardName(p.firstName, p.lastName),
    found: p.found,
    status: p.status,
    durationMs: p.finishedAt ? Date.parse(p.finishedAt) - Date.parse(p.startedAt) : null,
    you: p.guestId === viewerId,
  }));
}

/** The player's view: progress, the clue on the last code they found, and the leaderboard. */
export async function getHuntView(guest: Pick<GuestProfile, "id" | "role">): Promise<HuntView> {
  const db = await getDb();
  const [settings, total, progress] = await Promise.all([getHuntSettings(), countSteps(), progressOf(guest.id)]);
  const players = await rankedPlayers(total);
  const found = progress?.found ?? 0;
  let clue: string | null = null;
  if (found > 0) {
    const [step] = await db.select({ question: huntSteps.question }).from(huntSteps).where(eq(huntSteps.position, found)).limit(1);
    clue = step?.question?.trim() || null;
  }
  return {
    open: settings.open || isStaff(guest.role),
    preview: !settings.open && isStaff(guest.role),
    total,
    found,
    status: huntStatus(found, total),
    clue,
    startedAt: iso(progress?.startedAt),
    finishedAt: huntStatus(found, total) === "finished" ? iso(progress?.finishedAt) : null,
    leaderboard: leaderboardFor(players, guest.id),
  };
}

/** The hunt's sign-up code (only while it's switched on), offered on the sign-in page to people not on the list. */
export async function getHuntSignupCode(): Promise<string | null> {
  const { signupCodeId } = await getHuntSettings();
  if (!signupCodeId) return null;
  const db = await getDb();
  const [c] = await db.select({ code: signupCodes.code, active: signupCodes.active }).from(signupCodes).where(eq(signupCodes.id, signupCodeId)).limit(1);
  return c?.active ? c.code : null;
}

/**
 * The state machine: `guest` scanned the code with `token`. Moves them on only when it's the next code in order
 * (see scanOutcome in src/lib/hunt.ts); every other case leaves their progress as it was.
 */
export async function scanHuntCode(guest: Pick<GuestProfile, "id" | "role" | "firstName" | "lastName">, token: string): Promise<HuntScanResult> {
  const db = await getDb();
  const [step] = await db.select().from(huntSteps).where(eq(huntSteps.token, token)).limit(1);
  if (!step) return { outcome: "unknown", view: await getHuntView(guest) };
  const settings = await getHuntSettings();
  if (!settings.open && !isStaff(guest.role)) return { outcome: "closed", view: await getHuntView(guest) };

  const total = await countSteps();
  const found = (await progressOf(guest.id))?.found ?? 0;
  const outcome = scanOutcome(found, step.position, total);
  if (outcome === "already-found" || outcome === "out-of-order") return { outcome, view: await getHuntView(guest) };

  const now = new Date();
  const finishing = outcome === "finished";
  let moved: boolean;
  if (step.position === 1) {
    const inserted = await db
      .insert(huntProgress)
      .values({ guestId: guest.id, found: 1, startedAt: now, updatedAt: now, finishedAt: finishing ? now : null })
      .onConflictDoNothing()
      .returning({ guestId: huntProgress.guestId });
    moved = inserted.length > 0;
  } else {
    const updated = await db
      .update(huntProgress)
      .set({ found: step.position, updatedAt: now, ...(finishing ? { finishedAt: now } : {}) })
      .where(and(eq(huntProgress.guestId, guest.id), eq(huntProgress.found, step.position - 1)))
      .returning({ startedAt: huntProgress.startedAt });
    moved = updated.length > 0;
  }
  // Another scan got there first: report what this scan is now (e.g. "already found").
  if (!moved) {
    const again = (await progressOf(guest.id))?.found ?? 0;
    return { outcome: scanOutcome(again, step.position, total), view: await getHuntView(guest) };
  }
  const view = await getHuntView(guest);
  if (finishing) await notifyFinished(guest, total, view.startedAt ? now.getTime() - Date.parse(view.startedAt) : 0);
  return { outcome, view };
}

/** "Priya Sharma finished the treasure hunt": every admin + manager except the player. Never throws. */
async function notifyFinished(guest: Pick<GuestProfile, "id" | "firstName" | "lastName">, total: number, ms: number): Promise<void> {
  try {
    const ui = await getUi();
    const recipients = (await staffIds()).filter((id) => id !== guest.id);
    if (recipients.length === 0) return;
    const vars = { name: nameOf(guest), total: String(total), duration: formatDuration(ms) };
    const title = fill(ui.hunt.finishedNoticeTitle, vars);
    const body = fill(ui.hunt.finishedNoticeBody, vars);
    let reached = 0;
    try {
      reached = (await sendToGuests(recipients, { title, body, url: HUNT_ADMIN_URL, tag: `hunt-finished-${guest.id}` })).guests;
    } catch (err) {
      console.error("[hunt] push failed:", (err as Error)?.message ?? err);
    }
    await recordNotification({ title, body, url: HUNT_ADMIN_URL, kind: "hunt-finished", recipientGuestIds: recipients, recipients: reached });
  } catch (err) {
    console.error("[hunt] finished notice failed:", (err as Error)?.message ?? err);
  }
}

// ---------------------------------------------------------------------------------------------
// Admin

export async function getHuntAdminView(): Promise<HuntAdminView> {
  const db = await getDb();
  const settings = await getHuntSettings();
  const [steps, code] = await Promise.all([
    db.select().from(huntSteps).orderBy(asc(huntSteps.position)),
    settings.signupCodeId ? db.select().from(signupCodes).where(eq(signupCodes.id, settings.signupCodeId)).limit(1) : Promise.resolve([]),
  ]);
  const total = steps.length;
  const ranked = await rankedPlayers(total);
  const players: HuntPlayer[] = ranked.map(({ firstName: _f, lastName: _l, ...p }) => p);
  const stepViews: HuntStep[] = steps.map((s) => ({
    id: s.id,
    position: s.position,
    token: s.token,
    question: s.question,
    foundBy: ranked.filter((p) => p.found >= s.position).length,
  }));
  const c = code[0];
  return { open: settings.open, signupCode: c ? { id: c.id, code: c.code, label: c.label, active: c.active } : null, steps: stepViews, players };
}

export async function updateHuntSettings(patch: { open?: boolean; signupCodeId?: string | null }): Promise<HuntAdminView> {
  const db = await getDb();
  if (patch.signupCodeId) {
    const [c] = await db.select({ id: signupCodes.id }).from(signupCodes).where(eq(signupCodes.id, patch.signupCodeId)).limit(1);
    if (!c) throw new HttpError(400, "Unknown sign-up code", { signupCodeId: "Unknown sign-up code" });
  }
  const set: Partial<typeof huntSettings.$inferInsert> = { updatedAt: new Date() };
  if (patch.open !== undefined) set.open = patch.open;
  if (patch.signupCodeId !== undefined) set.signupCodeId = patch.signupCodeId;
  await db
    .insert(huntSettings)
    .values({ id: 1, open: patch.open ?? false, signupCodeId: patch.signupCodeId ?? null })
    .onConflictDoUpdate({ target: huntSettings.id, set });
  return getHuntAdminView();
}

/** Add `count` codes at the end, with no clue yet (printed codes never move). */
export async function addHuntSteps(count: number): Promise<HuntAdminView> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    // One adder at a time, so two admins adding together can't take the same positions.
    await tx.execute(sql`lock table hunt_steps in share row exclusive mode`);
    const [row] = await tx.select({ max: sql<number>`coalesce(max(${huntSteps.position}), 0)::int` }).from(huntSteps);
    const start = (row?.max ?? 0) + 1;
    await tx.insert(huntSteps).values(Array.from({ length: count }, (_, i) => ({ position: start + i, token: newHuntToken() })));
  });
  return getHuntAdminView();
}

export async function setHuntQuestion(stepId: string, question: string | null): Promise<HuntAdminView> {
  const db = await getDb();
  const updated = await db.update(huntSteps).set({ question, updatedAt: new Date() }).where(eq(huntSteps.id, stepId)).returning({ id: huntSteps.id });
  if (updated.length === 0) throw new HttpError(404, "That code doesn't exist");
  return getHuntAdminView();
}

/** Delete the last code — only while nobody has found it (codes in the middle would leave a gap in the printed order). */
export async function deleteHuntStep(stepId: string): Promise<HuntAdminView> {
  const db = await getDb();
  const [step] = await db.select().from(huntSteps).where(eq(huntSteps.id, stepId)).limit(1);
  if (!step) throw new HttpError(404, "That code doesn't exist");
  const [last] = await db.select({ position: huntSteps.position }).from(huntSteps).orderBy(desc(huntSteps.position)).limit(1);
  if (last && last.position !== step.position) throw new HttpError(409, "Only the last code can be deleted, so the printed codes keep their order");
  const [someone] = await db.select({ id: huntProgress.guestId }).from(huntProgress).where(gte(huntProgress.found, step.position)).limit(1);
  if (someone) throw new HttpError(409, "Someone has already found this code, so it can't be deleted");
  await db.delete(huntSteps).where(eq(huntSteps.id, stepId));
  return getHuntAdminView();
}

/** Start a player over (e.g. an admin after testing): their progress is removed. */
export async function resetHuntPlayer(guestId: string): Promise<HuntAdminView> {
  const db = await getDb();
  await db.delete(huntProgress).where(eq(huntProgress.guestId, guestId));
  return getHuntAdminView();
}
