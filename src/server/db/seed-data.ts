/** Idempotent seeding helpers (used on PGlite start-up, by scripts/migrate.ts and scripts/seed.ts). */
import { eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import seedEventsJson from "../../../content/seed/events.json";
import siteJson from "../../../content/site.json";
import * as schema from "./schema";
import { normalizeLastName, phoneLast4, slugify } from "../normalize";

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The always-present test accounts (log in with last name + "0000"). Both hold every invitation. */
export const TEST_ACCOUNTS = [
  { firstName: "Admin", lastName: "Admin", phone: "+10000000000", role: "admin" as const, partyName: "Admin", partyAdults: 2, invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] },
  { firstName: "Test", lastName: "Guest", phone: "+10000000000", role: "guest" as const, partyName: "Guest", partyAdults: 1, invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] },
];

/** The test accounts to keep seeding: DISABLE_TEST_ACCOUNTS=true → none; =admin → only the Guest (the Admin test
 *  account is off, e.g. once the real admins can log in; delete its row in the admin UI). */
export function enabledTestAccounts(flag = process.env.DISABLE_TEST_ACCOUNTS): typeof TEST_ACCOUNTS {
  const v = (flag ?? "").trim().toLowerCase();
  if (v === "true") return [];
  if (v === "admin") return TEST_ACCOUNTS.filter((a) => a.role !== "admin");
  return TEST_ACCOUNTS;
}

/** Insert the test accounts if missing; make sure they keep their role, and fill in their party name / counts and
 *  invitations where still empty (existing rows from before those existed). Other fields — and admin edits — are left
 *  alone. Which accounts: enabledTestAccounts() (DISABLE_TEST_ACCOUNTS).
 *  `guestInvitations` replaces the Guest account's invitations (the e2e server uses it to give the shared Guest a
 *  fixed set that never includes the invitation e2e tests create their events for). */
export async function ensureTestAccounts(db: AnyDb, opts: { guestInvitations?: string[] } = {}): Promise<void> {
  await ensureVenueHotel(db);
  // Opt-out for production once real admins exist (then delete the test accounts in the admin UI).
  for (const a of enabledTestAccounts()) {
    await db
      .insert(schema.guests)
      .values({
        firstName: a.firstName,
        lastName: a.lastName,
        lastNameNormalized: normalizeLastName(a.lastName),
        phone: a.phone,
        phoneLast4: phoneLast4(a.phone)!,
        role: a.role,
        partyName: a.partyName,
        partyAdults: a.partyAdults,
        partyKids: 0,
        invitations: a.role === "guest" && opts.guestInvitations ? opts.guestInvitations : a.invitations,
        hotelName: "Fortune Beach Resort, ECR Chennai",
        stayingOnProperty: true,
        checkIn: "2026-12-08",
        checkOut: "2026-12-11",
        accommodationNotes: "Test account",
      })
      .onConflictDoUpdate({
        target: [schema.guests.lastNameNormalized, schema.guests.phoneLast4],
        set: {
          role: a.role,
          partyName: sql`coalesce(${schema.guests.partyName}, excluded.party_name)`,
          partyAdults: sql`coalesce(${schema.guests.partyAdults}, excluded.party_adults)`,
          partyKids: sql`coalesce(${schema.guests.partyKids}, excluded.party_kids)`,
          invitations:
            a.role === "guest" && opts.guestInvitations
              ? sql`excluded.tags`
              : sql`case when cardinality(${schema.guests.invitations}) = 0 then excluded.tags else ${schema.guests.invitations} end`,
        },
      });
  }
}

/**
 * Make sure the wedding resort exists as a hotel (name = venue.shortName in content/site.json), filling in its address,
 * map link and phone from site.json only where they are still empty — edits made in the admin UI win.
 */
export async function ensureVenueHotel(db: AnyDb): Promise<void> {
  const v = siteJson.venue as { shortName: string; address?: string; mapUrl?: string; phone?: string };
  // Any spelling/case of the name counts as the venue (hotel names are unique ignoring case).
  const match = sql`lower(${schema.hotels.name}) = lower(${v.shortName})`;
  const [existing] = await db.select().from(schema.hotels).where(match).limit(1);
  if (!existing) {
    await db
      .insert(schema.hotels)
      .values({ name: v.shortName, address: v.address ?? null, mapUrl: v.mapUrl ?? null, phone: v.phone ?? null })
      .onConflictDoNothing();
    return;
  }
  const fill = {
    ...(existing.address ? {} : { address: v.address ?? null }),
    ...(existing.mapUrl ? {} : { mapUrl: v.mapUrl ?? null }),
    ...(existing.phone ? {} : { phone: v.phone ?? null }),
  };
  if (Object.keys(fill).length) await db.update(schema.hotels).set(fill).where(eq(schema.hotels.id, existing.id));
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
