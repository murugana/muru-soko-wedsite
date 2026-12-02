/** Guest management (admin) + CSV import. */
import { and, asc, eq, sql } from "drizzle-orm";
import type { GuestRecord, Role } from "@/lib/types";
import { getDb } from "./db";
import { guests, pushSubscriptions, type GuestRow } from "./db/schema";
import { toGuestRecord } from "./mappers";
import { getHotelByName, hotelsByName } from "./hotels";
import { HttpError } from "./http";
import { normalizeLastName, parseTags, phoneLast4 } from "./normalize";
import { parseCsvObjects } from "./csv";
import { isUuid } from "./events";
import { MAX_PARTY_SIZE, type GuestCreateInput, type GuestPatchInput } from "./validation";
import { normalizePartyName } from "@/lib/arrival";

type GuestInsert = typeof guests.$inferInsert;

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

async function findByLogin(lastNameNormalized: string, last4: string): Promise<GuestRow | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.lastNameNormalized, lastNameNormalized), eq(guests.phoneLast4, last4)))
    .limit(1);
  return row ?? null;
}

const DUPLICATE = () =>
  new HttpError(409, "A guest with this last name and phone ending already exists", {
    phone: "Another guest has the same last name and phone ending",
  });

function loginKey(lastName: string, phone: string) {
  const norm = normalizeLastName(lastName);
  const last4 = phoneLast4(phone);
  if (!norm) throw new HttpError(400, "Invalid input", { lastName: "Last name must contain letters" });
  if (!last4) throw new HttpError(400, "Invalid input", { phone: "Phone must contain at least 4 digits" });
  return { lastNameNormalized: norm, phoneLast4: last4 };
}

export async function createGuest(input: GuestCreateInput): Promise<GuestRecord> {
  const key = loginKey(input.lastName, input.phone);
  if (await findByLogin(key.lastNameNormalized, key.phoneLast4)) throw DUPLICATE();
  const a = input.accommodation ?? {};
  const db = await getDb();
  try {
    const [row] = await db
      .insert(guests)
      .values({
        firstName: input.firstName,
        lastName: input.lastName,
        ...key,
        phone: input.phone,
        role: input.role,
        tags: input.tags,
        partyName: input.partyName ?? null,
        partySize: input.partySize ?? null,
        extraBed: a.extraBed ?? false,
        hotelName: a.hotelName ?? null,
        stayingOnProperty: a.stayingOnProperty ?? false,
        roomNumber: a.roomNumber ?? null,
        roommates: a.roommates ?? null,
        checkIn: a.checkIn ?? null,
        checkOut: a.checkOut ?? null,
        accommodationNotes: a.notes ?? null,
      })
      .returning();
    return toGuestRecord(row, 0, await getHotelByName(row.hotelName));
  } catch (err) {
    if ((err as { code?: string })?.code === "23505") throw DUPLICATE();
    throw err;
  }
}

export async function updateGuest(id: string, patch: GuestPatchInput): Promise<GuestRecord | null> {
  const existing = await getGuestRow(id);
  if (!existing) return null;
  const set: Partial<GuestInsert> = {};
  if (patch.firstName !== undefined) set.firstName = patch.firstName;
  if (patch.lastName !== undefined) set.lastName = patch.lastName;
  if (patch.phone !== undefined) set.phone = patch.phone;
  if (patch.role !== undefined) set.role = patch.role;
  if (patch.tags !== undefined) set.tags = patch.tags;
  if (patch.partyName !== undefined) set.partyName = patch.partyName;
  if (patch.partySize !== undefined) set.partySize = patch.partySize;
  const a = patch.accommodation;
  if (a) {
    if (a.hotelName !== undefined) set.hotelName = a.hotelName;
    if (a.stayingOnProperty !== undefined) set.stayingOnProperty = a.stayingOnProperty;
    if (a.roomNumber !== undefined) set.roomNumber = a.roomNumber;
    if (a.roommates !== undefined) set.roommates = a.roommates;
    if (a.checkIn !== undefined) set.checkIn = a.checkIn;
    if (a.checkOut !== undefined) set.checkOut = a.checkOut;
    if (a.extraBed !== undefined) set.extraBed = a.extraBed;
    if (a.notes !== undefined) set.accommodationNotes = a.notes;
  }
  if (patch.lastName !== undefined || patch.phone !== undefined) {
    const key = loginKey(set.lastName ?? existing.lastName, set.phone ?? existing.phone);
    if (key.lastNameNormalized !== existing.lastNameNormalized || key.phoneLast4 !== existing.phoneLast4) {
      const other = await findByLogin(key.lastNameNormalized, key.phoneLast4);
      if (other && other.id !== id) throw DUPLICATE();
      Object.assign(set, key);
      // Login credentials changed → sign out existing sessions.
      set.tokenVersion = existing.tokenVersion + 1;
    }
  }
  if (Object.keys(set).length === 0) return toGuestRecord(existing, await countSubs(id), await getHotelByName(existing.hotelName));
  const db = await getDb();
  try {
    const [row] = await db.update(guests).set(set).where(eq(guests.id, id)).returning();
    return row ? toGuestRecord(row, await countSubs(id), await getHotelByName(row.hotelName)) : null;
  } catch (err) {
    if ((err as { code?: string })?.code === "23505") throw DUPLICATE();
    throw err;
  }
}

export async function deleteGuest(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const db = await getDb();
  const rows = await db.delete(guests).where(eq(guests.id, id)).returning({ id: guests.id });
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------
// CSV import

const TRUE_VALUES = new Set(["true", "yes", "y", "1", "x"]);
const FALSE_VALUES = new Set(["false", "no", "n", "0", ""]);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export interface ParsedGuestRow {
  line: number;
  values: Omit<GuestInsert, "id" | "createdAt" | "lastLoginAt" | "tokenVersion" | "arrivalFlight" | "arrivalAt" | "arrivalUpdatedAt"> & {
    roleGiven: boolean;
  };
}

/**
 * Parse + validate import CSV (format of content/seed/guests.sample.csv). Pure — no DB access.
 * The columns partyName, partySize and extraBed were added later: older CSVs without them still import, and then
 * leave those fields of existing guests unchanged.
 */
export function parseGuestCsv(csv: string): { rows: ParsedGuestRow[]; errors: string[] } {
  const { headers, rows } = parseCsvObjects(csv);
  const errors: string[] = [];
  const out: ParsedGuestRow[] = [];
  for (const required of ["firstname", "lastname", "phone"]) {
    if (!headers.includes(required)) errors.push(`Missing required column "${required}"`);
  }
  if (errors.length) return { rows: [], errors };

  for (const { line, values: v } of rows) {
    const problems: string[] = [];
    const firstName = v.firstname ?? "";
    const lastName = v.lastname ?? "";
    const phone = v.phone ?? "";
    if (!firstName) problems.push("firstName is required");
    if (!lastName || !normalizeLastName(lastName)) problems.push("lastName is required");
    const last4 = phoneLast4(phone);
    if (!last4) problems.push("phone must contain at least 4 digits");
    const roleRaw = (v.role ?? "").toLowerCase();
    if (roleRaw && roleRaw !== "guest" && roleRaw !== "admin") problems.push(`role must be "guest" or "admin"`);
    const stayRaw = (v.stayingonproperty ?? "").toLowerCase();
    if (!TRUE_VALUES.has(stayRaw) && !FALSE_VALUES.has(stayRaw)) problems.push("stayingOnProperty must be true or false");
    const checkIn = v.checkin || null;
    const checkOut = v.checkout || null;
    if (checkIn && !YMD.test(checkIn)) problems.push("checkIn must be YYYY-MM-DD");
    if (checkOut && !YMD.test(checkOut)) problems.push("checkOut must be YYYY-MM-DD");
    const sizeRaw = (v.partysize ?? "").trim();
    const partySize = sizeRaw ? Number(sizeRaw) : null;
    if (partySize !== null && (!Number.isInteger(partySize) || partySize < 1 || partySize > MAX_PARTY_SIZE))
      problems.push(`partySize must be a whole number from 1 to ${MAX_PARTY_SIZE}`);
    if ((v.partyname ?? "").length > 200) problems.push("partyName is too long");
    const bedRaw = (v.extrabed ?? "").toLowerCase();
    if (!TRUE_VALUES.has(bedRaw) && !FALSE_VALUES.has(bedRaw)) problems.push("extraBed must be true or false");
    if (problems.length) {
      errors.push(`Row ${line}${lastName ? ` (${firstName} ${lastName})` : ""}: ${problems.join("; ")}`);
      continue;
    }
    out.push({
      line,
      values: {
        firstName,
        lastName,
        lastNameNormalized: normalizeLastName(lastName),
        phone,
        phoneLast4: last4!,
        role: (roleRaw || "guest") as Role,
        roleGiven: !!roleRaw,
        tags: parseTags(v.tags),
        hotelName: v.hotelname || null,
        stayingOnProperty: TRUE_VALUES.has(stayRaw),
        roomNumber: v.roomnumber || null,
        roommates: v.roommates || null,
        checkIn,
        checkOut,
        accommodationNotes: v.accommodationnotes || v.notes || null,
        ...(headers.includes("partyname") ? { partyName: normalizePartyName(v.partyname) } : {}),
        ...(headers.includes("partysize") ? { partySize } : {}),
        ...(headers.includes("extrabed") ? { extraBed: TRUE_VALUES.has(bedRaw) } : {}),
      },
    });
  }
  return { rows: out, errors };
}

/** Upsert guests from CSV on (normalized last name, phone last 4). */
export async function importGuestsCsv(csv: string): Promise<{ created: number; updated: number; errors: string[] }> {
  const { rows, errors } = parseGuestCsv(csv);
  const db = await getDb();
  let created = 0;
  let updated = 0;
  for (const { line, values } of rows) {
    const { roleGiven, ...data } = values;
    try {
      const existing = await findByLogin(data.lastNameNormalized, data.phoneLast4);
      if (existing) {
        const { role, ...rest } = data;
        await db
          .update(guests)
          .set(roleGiven ? { ...rest, role } : rest)
          .where(eq(guests.id, existing.id));
        updated++;
      } else {
        await db.insert(guests).values(data);
        created++;
      }
    } catch (err) {
      errors.push(`Row ${line} (${data.firstName} ${data.lastName}): ${(err as Error).message}`);
    }
  }
  return { created, updated, errors };
}

