/** Event CRUD (admin) + guest listing. */
import { asc, eq, like, or } from "drizzle-orm";
import type { GuestProfile, WeddingEvent } from "@/lib/types";
import { getDb } from "./db";
import { events, type EventRow } from "./db/schema";
import { toWeddingEvent } from "./mappers";
import { eventVisibleTo } from "./audience";
import { slugify, uniqueSlug } from "./normalize";
import { HttpError } from "./http";
import { notifyEventChange } from "./notifications";
import type { EventCreateInput, EventPatchInput } from "./validation";

export async function listAllEventsDb(): Promise<WeddingEvent[]> {
  const db = await getDb();
  const rows = await db.select().from(events).orderBy(asc(events.startsAt), asc(events.title));
  return rows.map(toWeddingEvent);
}

/** Published events the guest is invited to (see eventVisibleTo; admins see all published), startsAt asc. */
export async function listEventsForGuestDb(guest: Pick<GuestProfile, "role" | "invitations">): Promise<WeddingEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.published, true))
    .orderBy(asc(events.startsAt), asc(events.title));
  return rows.filter((r) => eventVisibleTo(r.audience, guest)).map(toWeddingEvent);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);

export async function getEventRow(id: string): Promise<EventRow | null> {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [row] = await db.select().from(events).where(eq(events.id, id)).limit(1);
  return row ?? null;
}

export async function getEventByIdDb(id: string): Promise<WeddingEvent | null> {
  const row = await getEventRow(id);
  return row ? toWeddingEvent(row) : null;
}

export async function getEventBySlugDb(slug: string): Promise<WeddingEvent | null> {
  const db = await getDb();
  const [row] = await db.select().from(events).where(eq(events.slug, slug)).limit(1);
  return row ? toWeddingEvent(row) : null;
}

async function takenSlugs(base: string, excludeId?: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: events.id, slug: events.slug })
    .from(events)
    .where(or(eq(events.slug, base), like(events.slug, `${base}-%`)));
  return rows.filter((r) => r.id !== excludeId).map((r) => r.slug);
}

async function assertSlugFree(slug: string, excludeId?: string) {
  const db = await getDb();
  const [row] = await db.select({ id: events.id }).from(events).where(eq(events.slug, slug)).limit(1);
  if (row && row.id !== excludeId) {
    throw new HttpError(409, "Another event already uses that slug", { slug: "Already in use" });
  }
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function createEvent(input: EventCreateInput): Promise<{ event: WeddingEvent; notified: boolean }> {
  const db = await getDb();
  let slug: string;
  if (input.slug) {
    await assertSlugFree(input.slug);
    slug = input.slug;
  } else {
    const base = slugify(input.title);
    slug = uniqueSlug(base, await takenSlugs(base));
  }
  let row: EventRow;
  try {
    [row] = await db
      .insert(events)
      .values({
        slug,
        title: input.title,
        description: input.description,
        category: input.category,
        venueName: input.venueName,
        venueAddress: input.venueAddress,
        mapUrl: input.mapUrl,
        onProperty: input.onProperty,
        startsAt: new Date(input.startsAt),
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        dressCode: input.dressCode,
        audience: input.audience,
        reminderMinutesBefore: input.reminderMinutesBefore,
        published: input.published,
      })
      .returning();
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "Another event already uses that slug", { slug: "Already in use" });
    throw err;
  }
  const event = toWeddingEvent(row);
  let notified = false;
  if (input.notify && event.published) {
    await notifyEventChange(event, "created");
    notified = true;
  }
  return { event, notified };
}

export async function updateEvent(id: string, patch: EventPatchInput): Promise<{ event: WeddingEvent; notified: boolean } | null> {
  const existing = await getEventRow(id);
  if (!existing) return null;
  const set: Partial<typeof events.$inferInsert> = {};
  if (patch.slug !== undefined && patch.slug !== existing.slug) {
    await assertSlugFree(patch.slug, id);
    set.slug = patch.slug;
  }
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.category !== undefined) set.category = patch.category;
  if (patch.venueName !== undefined) set.venueName = patch.venueName;
  if (patch.venueAddress !== undefined) set.venueAddress = patch.venueAddress;
  if (patch.mapUrl !== undefined) set.mapUrl = patch.mapUrl;
  if (patch.onProperty !== undefined) set.onProperty = patch.onProperty;
  if (patch.startsAt !== undefined) set.startsAt = new Date(patch.startsAt);
  if (patch.endsAt !== undefined) set.endsAt = patch.endsAt ? new Date(patch.endsAt) : null;
  if (patch.dressCode !== undefined) set.dressCode = patch.dressCode;
  if (patch.audience !== undefined) set.audience = patch.audience;
  if (patch.reminderMinutesBefore !== undefined) set.reminderMinutesBefore = patch.reminderMinutesBefore;
  if (patch.published !== undefined) set.published = patch.published;

  const startsAt = set.startsAt ?? existing.startsAt;
  const endsAt = set.endsAt !== undefined ? set.endsAt : existing.endsAt;
  if (endsAt && endsAt.getTime() <= startsAt.getTime()) {
    throw new HttpError(400, "Invalid input", { endsAt: "End time must be after start time" });
  }
  const startsChanged = set.startsAt !== undefined && set.startsAt.getTime() !== existing.startsAt.getTime();
  const reminderChanged =
    set.reminderMinutesBefore !== undefined && set.reminderMinutesBefore !== existing.reminderMinutesBefore;
  if (startsChanged || reminderChanged) set.reminderSentAt = null;
  set.updatedAt = new Date();

  const db = await getDb();
  let row: EventRow;
  try {
    [row] = await db.update(events).set(set).where(eq(events.id, id)).returning();
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "Another event already uses that slug", { slug: "Already in use" });
    throw err;
  }
  if (!row) return null;
  const event = toWeddingEvent(row);
  let notified = false;
  if (patch.notify && event.published) {
    await notifyEventChange(event, "updated");
    notified = true;
  }
  return { event, notified };
}

export async function deleteEvent(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const db = await getDb();
  const rows = await db.delete(events).where(eq(events.id, id)).returning({ id: events.id });
  return rows.length > 0;
}
