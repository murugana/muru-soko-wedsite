/**
 * Sign-up codes and /join (Release 3). An admin makes a code (Admin → Guests → Sign-up codes) and shares the
 * `/join?code=…` link. Anyone with an active code adds themselves to the guest list with a NEW party (no approval),
 * gets the code's invitations (none = reception only) and is logged in straight away, with the welcome questions
 * pending (/welcome). Each guest remembers the code they joined with (guests.signup_code_id) — also members they then
 * add from /party — so Admin can see who signed up with which code. The new guest goes through the upsert procedure;
 * admins + managers get one "guest-signup" notice instead of the generic "guest-change".
 */
import { randomInt } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { partyKey } from "@/lib/arrival";
import { fill, getUi } from "@/lib/content";
import type { GuestProfile, SignupCode } from "@/lib/types";
import { isLoginRateLimited, normalizeLastName, recordLoginAttempt } from "./auth";
import { getDb } from "./db";
import { guests, signupCodes, type SignupCodeRow } from "./db/schema";
import { upsertGuests } from "./guest-upsert";
import { staffIds } from "./guest-change-notify";
import { getHotelByName } from "./hotels";
import { HttpError } from "./http";
import { toGuestProfile } from "./mappers";
import { recordNotification } from "./notifications";
import { digitsOnly } from "./normalize";
import { sendToGuests } from "./push";
import { signSession } from "./session-token";
import type { JoinInput, SignupCodeCreate, SignupCodePatch } from "./validation";

/** No 0/O or 1/I/L, so a code read aloud or off a phone screen is typed right. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const GENERATED_LENGTH = 6;
/** Failed code attempts are rate-limited like logins, under this pseudo last name. */
const JOIN_ATTEMPT = "(join code)";
export const SIGNUP_NOTICE_URL = "/admin#guests";

export const normalizeCode = (code: string) => code.replace(/[\s-]+/g, "").toUpperCase();

export function generateCode(length = GENERATED_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export function toSignupCode(r: SignupCodeRow): SignupCode {
  return { id: r.id, code: r.code, label: r.label, invitations: r.invitations ?? [], active: r.active, createdAt: r.createdAt.toISOString() };
}

export async function listSignupCodes(): Promise<SignupCode[]> {
  const db = await getDb();
  return (await db.select().from(signupCodes).orderBy(asc(signupCodes.createdAt), asc(signupCodes.code))).map(toSignupCode);
}

export async function createSignupCode(input: SignupCodeCreate, actorId: string | null): Promise<SignupCode> {
  const db = await getDb();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = input.code ?? generateCode();
    const [taken] = await db.select({ id: signupCodes.id }).from(signupCodes).where(eq(signupCodes.code, code)).limit(1);
    if (taken) {
      if (input.code) throw new HttpError(409, `The code ${code} already exists`, { code: "That code already exists" });
      continue;
    }
    const [row] = await db
      .insert(signupCodes)
      .values({ code, label: input.label ?? null, invitations: input.invitations ?? [], createdBy: actorId })
      .returning();
    return toSignupCode(row);
  }
  throw new HttpError(500, "Could not make a unique code — please try again");
}

export async function updateSignupCode(id: string, patch: SignupCodePatch): Promise<SignupCode> {
  const db = await getDb();
  const set: Partial<SignupCodeRow> = {};
  if (patch.label !== undefined) set.label = patch.label;
  if (patch.invitations !== undefined) set.invitations = patch.invitations;
  if (patch.active !== undefined) set.active = patch.active;
  const [row] = Object.keys(set).length
    ? await db.update(signupCodes).set(set).where(eq(signupCodes.id, id)).returning()
    : await db.select().from(signupCodes).where(eq(signupCodes.id, id));
  if (!row) throw new HttpError(404, "No such sign-up code");
  return toSignupCode(row);
}

/** Only a code nobody joined with can be deleted (switch it off instead, so who joined with it stays visible). */
export async function deleteSignupCode(id: string): Promise<void> {
  const db = await getDb();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(guests).where(eq(guests.signupCodeId, id));
  if (Number(n) > 0) throw new HttpError(409, "Guests have signed up with this code — switch it off instead");
  const deleted = await db.delete(signupCodes).where(eq(signupCodes.id, id)).returning({ id: signupCodes.id });
  if (!deleted.length) throw new HttpError(404, "No such sign-up code");
}

export type JoinResult = { guest: GuestProfile; token: string };

/**
 * /join. Errors (HttpError): 429 too many attempts; 400 `issues.code` unknown / switched-off code; 409 `loginInstead`
 * when this name + phone is already on the list; 409 `issues.partyName` when that party already exists.
 */
export async function joinWithCode(input: JoinInput, ip: string, now = new Date()): Promise<JoinResult> {
  const ui = await getUi();
  const copy = ui.join;
  if (await isLoginRateLimited(ip, JOIN_ATTEMPT, now)) throw new HttpError(429, copy.tooMany);
  const db = await getDb();
  const [code] = await db
    .select()
    .from(signupCodes)
    .where(and(eq(signupCodes.code, normalizeCode(input.code)), eq(signupCodes.active, true)))
    .limit(1);
  if (!code) {
    await recordLoginAttempt(ip, JOIN_ATTEMPT, false, now);
    throw new HttpError(400, copy.badCode, { code: copy.badCode });
  }

  // Already on the list (same login key: last name + phone ending) → log in instead. Only told to code holders.
  const last4 = digitsOnly(input.phone).slice(-4);
  const [existing] = await db
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.lastNameNormalized, normalizeLastName(input.lastName)), eq(guests.phoneLast4, last4)))
    .limit(1);
  if (existing) throw new HttpError(409, copy.loginInstead, { loginInstead: "true" });

  // Always a new party.
  const key = partyKey(input.partyName);
  const [partyTaken] = await db
    .select({ id: guests.id })
    .from(guests)
    .where(sql`lower(regexp_replace(btrim(${guests.partyName}), '\\s+', ' ', 'g')) = ${key}`)
    .limit(1);
  if (partyTaken) throw new HttpError(409, copy.partyTaken, { partyName: copy.partyTaken });

  const { response } = await upsertGuests(
    [{ firstName: input.firstName, lastName: input.lastName, phone: input.phone, partyName: input.partyName, invitations: code.invitations ?? [] }],
    { createOnly: true, notifyStaff: false },
  );
  const r = response.results[0];
  if (r.action !== "create" || !r.guestId) {
    const message = Object.values(r.errors ?? {})[0] ?? "Invalid input";
    throw new HttpError(/already exists/i.test(message) ? 409 : 400, message, r.errors);
  }
  const [row] = await db
    .update(guests)
    .set({ signupCodeId: code.id, welcomePending: true, lastLoginAt: now })
    .where(eq(guests.id, r.guestId))
    .returning();
  await recordLoginAttempt(ip, JOIN_ATTEMPT, true, now);
  await notifyStaffOfSignup(row.id, `${row.firstName} ${row.lastName}`, row.partyName ?? input.partyName, code);
  const token = await signSession({ sub: row.id, role: row.role, tv: row.tokenVersion }, { now });
  return { guest: toGuestProfile(row, await getHotelByName(row.hotelName)), token };
}

/** "New sign-up": one push + inbox entry to every admin and manager. Never fails the join. */
async function notifyStaffOfSignup(guestId: string, name: string, party: string, code: SignupCodeRow): Promise<void> {
  try {
    const copy = (await getUi()).join;
    const recipients = (await staffIds()).filter((id) => id !== guestId);
    if (recipients.length === 0) return;
    const notice = {
      title: copy.noticeTitle,
      body: fill(code.label ? copy.noticeBodyLabel : copy.noticeBody, { name, party, code: code.code, label: code.label ?? "" }),
    };
    let reached = 0;
    try {
      reached = (await sendToGuests(recipients, { ...notice, url: SIGNUP_NOTICE_URL, tag: `guest-signup-${guestId}` })).guests;
    } catch (err) {
      console.error("[guest-signup] push failed:", (err as Error)?.message ?? err);
    }
    await recordNotification({ ...notice, url: SIGNUP_NOTICE_URL, kind: "guest-signup", recipientGuestIds: recipients, recipients: reached });
  } catch (err) {
    console.error("[guest-signup] notification failed:", (err as Error)?.message ?? err);
  }
}

/** The welcome questions are done (or skipped). */
export async function finishWelcome(guestId: string): Promise<void> {
  const db = await getDb();
  await db.update(guests).set({ welcomePending: false }).where(eq(guests.id, guestId));
}
