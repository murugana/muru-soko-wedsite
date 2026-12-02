/** Idempotent seeding helpers (used on PGlite start-up, by scripts/migrate.ts and scripts/seed.ts). */
import { eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import seedEventsJson from "../../../content/seed/events.json";
import * as schema from "./schema";
import { normalizeLastName, phoneLast4, slugify } from "../normalize";

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The always-present test accounts (log in with last name + "0000"). */
export const TEST_ACCOUNTS = [
  { firstName: "Admin", lastName: "Admin", phone: "+10000000000", role: "admin" as const },
  { firstName: "Test", lastName: "Guest", phone: "+10000000000", role: "guest" as const },
];

/** Insert the test accounts if missing; make sure they keep their role. Other fields are left alone.
 *  Skipped when DISABLE_TEST_ACCOUNTS=true. */
export async function ensureTestAccounts(db: AnyDb): Promise<void> {
  // Opt-out for production once real admins exist (then delete the test accounts in the admin UI).
  if (process.env.DISABLE_TEST_ACCOUNTS === "true") return;
  for (const a of TEST_ACCOUNTS) {
    await db
      .insert(schema.guests)
      .values({
        firstName: a.firstName,
        lastName: a.lastName,
        lastNameNormalized: normalizeLastName(a.lastName),
        phone: a.phone,
        phoneLast4: phoneLast4(a.phone)!,
        role: a.role,
        hotelName: "Fortune Beach Resort",
        stayingOnProperty: true,
        checkIn: "2026-12-08",
        checkOut: "2026-12-11",
        accommodationNotes: "Test account",
      })
      .onConflictDoUpdate({
        target: [schema.guests.lastNameNormalized, schema.guests.phoneLast4],
        set: { role: a.role },
      });
  }
}

interface SeedEvent {
  slug?: string;
  title: string;
  description?: string;
  category: string;
  venueName: string;
  venueAddress?: string | null;
  mapUrl?: string | null;
  onProperty?: boolean;
  startsAt: string;
  endsAt?: string | null;
  dressCode?: string | null;
  audience?: string[];
  reminderMinutesBefore?: number | null;
  published?: boolean;
}

export const SEED_EVENTS = seedEventsJson as SeedEvent[];

/** Insert content/seed/events.json if the events table is empty. Returns the number inserted. */
export async function seedEventsIfEmpty(db: AnyDb, list: SeedEvent[] = SEED_EVENTS): Promise<number> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.events);
  let inserted = 0;
  if (Number(count) === 0) {
    for (const e of list) {
      await db
        .insert(schema.events)
        .values({
          slug: e.slug || slugify(e.title),
          title: e.title,
          description: e.description ?? "",
          category: e.category as schema.EventRow["category"],
          venueName: e.venueName,
          venueAddress: e.venueAddress ?? null,
          mapUrl: e.mapUrl ?? null,
          onProperty: e.onProperty ?? true,
          startsAt: new Date(e.startsAt),
          endsAt: e.endsAt ? new Date(e.endsAt) : null,
          dressCode: e.dressCode ?? null,
          audience: e.audience ?? [],
          reminderMinutesBefore: e.reminderMinutesBefore ?? null,
          published: e.published ?? true,
        })
        .onConflictDoNothing();
      inserted++;
    }
  }
  await db
    .insert(schema.appMeta)
    .values({ key: "events_seeded_at", value: new Date().toISOString() })
    .onConflictDoNothing();
  return inserted;
}

/** Seed events only the very first time (so deleting all events in the admin UI doesn't bring them back). */
export async function seedEventsIfNeverSeeded(db: AnyDb): Promise<number> {
  const rows = await db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, "events_seeded_at"));
  if (rows.length) return 0;
  return seedEventsIfEmpty(db);
}
