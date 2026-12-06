/** Guest management (admin). Creating and updating go through the upsert procedure (./guest-upsert.ts). */
import { notifyStaffOfGuestChanges } from "./guest-change-notify";
import { asc, eq, sql } from "drizzle-orm";
import type { GuestRecord, GuestUpsertInput } from "@/lib/types";
import { getDb } from "./db";
import { guests, pushSubscriptions, type GuestRow } from "./db/schema";
import { toGuestRecord } from "./mappers";
import { getHotelByName, hotelsByName } from "./hotels";
import { HttpError } from "./http";
import { isUuid } from "./events";
import { upsertGuests, type UpsertErrorCode } from "./guest-upsert";
import type { GuestCreateInput, GuestPatchInput } from "./validation";

export async function listGuestsDb(): Promise<GuestRecord[]> {
  const db = await getDb();
  const rows = await db.select().from(guests).orderBy(asc(guests.lastName), asc(guests.firstName));
  const counts = await db
    .select({ guestId: pushSubscriptions.guestId, n: sql<number>`count(*)::int` })
    .from(pushSubscriptions)
    .groupBy(pushSubscriptions.guestId);
  const byGuest = new Map(counts.map((c) => [c.guestId, Number(c.n)]));
  const hotelMap = await hotelsByName();
  return rows.map((r) => toGuestRecord(r, byGuest.get(r.id) ?? 0, (r.hotelName && hotelMap.get(r.hotelName)) || null));
}

async function countSubs(guestId: string): Promise<number> {
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.guestId, guestId));
  return Number(n);
}

export async function getGuestRow(id: string): Promise<GuestRow | null> {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [row] = await db.select().from(guests).where(eq(guests.id, id)).limit(1);
  return row ?? null;
}

/** Single-guest create/patch bodies (nested `accommodation`) → the flat upsert parameters. */
export function toUpsertItem(input: GuestCreateInput | GuestPatchInput): GuestUpsertInput {
  const out: GuestUpsertInput = {};
  const put = <K extends keyof GuestUpsertInput>(k: K, v: GuestUpsertInput[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  put("firstName", input.firstName);
  put("lastName", input.lastName);
  put("phone", input.phone);
  put("role", input.role);
  put("invitations", input.invitations);
  put("partyName", input.partyName);
  put("partyAdults", input.partyAdults);
  put("partyKids", input.partyKids);
  put("kid", input.kid);
  const a = input.accommodation ?? {};
  put("hotelName", a.hotelName);
  put("stayingOnProperty", a.stayingOnProperty);
  put("room", a.room);
  put("checkIn", a.checkIn);
  put("checkOut", a.checkOut);
  put("notes", a.notes);
  return out;
}

const STATUS: Record<UpsertErrorCode, number> = { invalid: 400, conflict: 409, not_found: 404, forbidden: 400 };

/** One guest through the upsert procedure; returns the saved record or throws HttpError like the old routes. */
async function upsertOne(item: GuestUpsertInput, opts: { actorId?: string; createOnly?: boolean }): Promise<GuestRecord | null> {
  const { response, codes } = await upsertGuests([item], opts);
  const r = response.results[0];
  if (r.action === "error") {
    const code = codes[0] ?? "invalid";
    if (code === "not_found") return null;
    const message =
      code === "conflict" ? "A guest with this last name and phone ending already exists" : code === "invalid" ? "Invalid input" : Object.values(r.errors ?? {})[0] ?? "Invalid input";
    throw new HttpError(STATUS[code], message, r.errors);
  }
  const row = await getGuestRow(r.guestId!);
  return row ? toGuestRecord(row, await countSubs(row.id), await getHotelByName(row.hotelName)) : null;
}

export async function createGuest(input: GuestCreateInput, actorId?: string): Promise<GuestRecord> {
  const guest = await upsertOne({ stayingOnProperty: false, ...toUpsertItem(input) }, { createOnly: true, actorId });
  return guest!;
}

/** Only the fields present change; changing last name / phone ending signs the guest out (token_version). */
export async function updateGuest(id: string, patch: GuestPatchInput, actorId?: string): Promise<GuestRecord | null> {
  if (!isUuid(id)) return null;
  return upsertOne({ ...toUpsertItem(patch), id }, { actorId });
}

/** Deletes the guest; admins and managers are told ("guest-change", except `actorId`). */
export async function deleteGuest(id: string, actorId?: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const db = await getDb();
  const rows = await db.delete(guests).where(eq(guests.id, id)).returning({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName });
  if (rows.length === 0) return false;
  await notifyStaffOfGuestChanges(actorId, { added: [], updated: [], removed: [`${rows[0].firstName} ${rows[0].lastName}`.trim()] });
  return true;
}
