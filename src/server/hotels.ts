/** Hotels (admin-managed). Guests link to a hotel by name — see the `hotels` table in db/schema.ts. */
import { asc, eq, sql } from "drizzle-orm";
import type { HotelRecord } from "@/lib/types";
import { getDb } from "./db";
import { guests, hotels, type HotelRow } from "./db/schema";
import { toHotel } from "./mappers";
import { HttpError } from "./http";
import { isUuid } from "./events";
import type { HotelCreateInput, HotelPatchInput } from "./validation";

/** The hotel with this exact (canonical) name, as stored on guests.hotel_name. */
export async function getHotelByName(name: string | null | undefined): Promise<HotelRow | null> {
  if (!name) return null;
  const db = await getDb();
  const [row] = await db.select().from(hotels).where(eq(hotels.name, name)).limit(1);
  return row ?? null;
}

/** All hotels keyed by name (for listing many guests). */
export async function hotelsByName(): Promise<Map<string, HotelRow>> {
  const db = await getDb();
  const rows = await db.select().from(hotels);
  return new Map(rows.map((h) => [h.name, h]));
}

export async function listHotelsDb(): Promise<HotelRecord[]> {
  const db = await getDb();
  const rows = await db.select().from(hotels).orderBy(asc(hotels.name));
  const counts = await db
    .select({ name: guests.hotelName, n: sql<number>`count(*)::int` })
    .from(guests)
    .where(sql`${guests.hotelName} is not null`)
    .groupBy(guests.hotelName);
  const byName = new Map(counts.map((c) => [c.name, Number(c.n)]));
  return rows.map((h) => ({ ...toHotel(h), guests: byName.get(h.name) ?? 0 }));
}

async function countGuests(name: string): Promise<number> {
  const db = await getDb();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(guests).where(eq(guests.hotelName, name));
  return Number(n);
}

const DUPLICATE = () => new HttpError(409, "A hotel with this name already exists", { name: "Another hotel has this name" });
/** Postgres unique violation — drizzle wraps the driver error, so check its cause too. */
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: unknown } | null;
  return e?.code === "23505" || (!!e?.cause && isUniqueViolation(e.cause));
};

export async function createHotel(input: HotelCreateInput): Promise<HotelRecord> {
  const db = await getDb();
  try {
    const [row] = await db.insert(hotels).values(input).returning();
    return { ...toHotel(row), guests: await countGuests(row.name) };
  } catch (err) {
    if (isUniqueViolation(err)) throw DUPLICATE();
    throw err;
  }
}

/** Renaming a hotel renames it on its guests too (ON UPDATE CASCADE). */
export async function updateHotel(id: string, patch: HotelPatchInput): Promise<HotelRecord | null> {
  if (!isUuid(id)) return null;
  const db = await getDb();
  try {
    const [row] = await db
      .update(hotels)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(hotels.id, id))
      .returning();
    return row ? { ...toHotel(row), guests: await countGuests(row.name) } : null;
  } catch (err) {
    if (isUniqueViolation(err)) throw DUPLICATE();
    throw err;
  }
}

/** Deleting a hotel unlinks its guests (their hotel becomes empty). */
export async function deleteHotel(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const db = await getDb();
  const rows = await db.delete(hotels).where(eq(hotels.id, id)).returning({ id: hotels.id });
  return rows.length > 0;
}
