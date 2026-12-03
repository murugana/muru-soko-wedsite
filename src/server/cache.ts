/**
 * Version-checked data cache (per server instance, in memory).
 *
 * Every entry remembers the `data_versions` stamps of the tables it was built from, when it was stored,
 * and a max-age flag. On each read we fetch the current stamps (ONE tiny query on a 6-row table, shared
 * by all reads in the same request) and serve the entry only if:
 *   - none of its tables changed since it was built (stamps equal), and
 *   - it is younger than its max age.
 * Otherwise the loader runs against the database and the entry is replaced.
 *
 * The stamps come from the database (maintained by triggers, see drizzle/0002_*.sql), so any write —
 * from this instance, another instance, a script, or the Supabase dashboard — invalidates dependent
 * entries, and server clock drift can't cause a stale hit.
 *
 * Kill switch: DATA_CACHE=off disables caching (every read goes to the database).
 */
import { cache as perRequest } from "react";
import { getDb } from "./db";
import { dataVersions } from "./db/schema";

export const TRACKED_TABLES = ["events", "guests", "hotels", "notifications", "party_rooms", "push_subscriptions", "rooms"] as const;
export type TrackedTable = (typeof TRACKED_TABLES)[number];
export type Versions = Record<TrackedTable, number>;

/** Cache policies: which tables each kind of data depends on, and its max age (the "cache time" flag). */
export const CACHE_POLICY = {
  /** A guest's own record (session check, profile, accommodation incl. hotel details). */
  guest: { deps: ["guests", "hotels"], maxAgeMs: 10 * 60_000 },
  /** Whether a guest's party has entered arrival details (home banner). Arrival + party live on guests. */
  partyArrival: { deps: ["guests"], maxAgeMs: 10 * 60_000 },
  /** Events visible to a guest (depends on guests too: audience uses their tags). */
  guestEvents: { deps: ["events", "guests"], maxAgeMs: 10 * 60_000 },
  /** A guest's notification inbox. */
  guestNotifications: { deps: ["notifications", "guests"], maxAgeMs: 10 * 60_000 },
  /** Rooms of one party (guest /accommodation), keyed by the party key. */
  partyRooms: { deps: ["party_rooms"], maxAgeMs: 10 * 60_000 },
  /** Admin views. */
  allEvents: { deps: ["events"], maxAgeMs: 10 * 60_000 },
  allGuests: { deps: ["guests", "hotels", "push_subscriptions"], maxAgeMs: 10 * 60_000 },
  allHotels: { deps: ["hotels", "guests"], maxAgeMs: 10 * 60_000 },
  allNotifications: { deps: ["notifications"], maxAgeMs: 10 * 60_000 },
  /** Every party's rooms (admin Guests tab, "By party"). */
  allPartyRooms: { deps: ["party_rooms"], maxAgeMs: 10 * 60_000 },
  /** Rooms linked across parties (shared rooms: guest /accommodation + admin Room list); party names/hotels are on guests. */
  roomLinks: { deps: ["party_rooms", "guests", "rooms"], maxAgeMs: 10 * 60_000 },
  /** The room list (rooms 1–40 …: floor, beds, the hotel's number) — guest /accommodation + admin Rooms tab. */
  rooms: { deps: ["rooms"], maxAgeMs: 10 * 60_000 },
  /** Admin → Test: how many devices have push turned on (one admin's, and everyone's). */
  devices: { deps: ["push_subscriptions"], maxAgeMs: 10 * 60_000 },
} as const satisfies Record<string, { deps: readonly TrackedTable[]; maxAgeMs: number }>;
export type CachePolicyName = keyof typeof CACHE_POLICY;

interface Entry {
  value: unknown;
  /** Stamps of the dependency tables at the moment the value was loaded. */
  versions: Partial<Versions>;
  storedAt: number;
}

const MAX_ENTRIES = 2000;

type CacheGlobal = typeof globalThis & {
  __msDataCache?: Map<string, Entry>;
  __msCacheStats?: { hits: number; misses: number };
};
const g = globalThis as CacheGlobal;
const store = (): Map<string, Entry> => (g.__msDataCache ??= new Map());
export const cacheStats = () => (g.__msCacheStats ??= { hits: 0, misses: 0 });

export function cacheEnabled(): boolean {
  return (process.env.DATA_CACHE ?? "on").toLowerCase() !== "off";
}

/** Current stamps for all tracked tables — one query. */
export async function readVersions(): Promise<Versions> {
  const db = await getDb();
  const rows = await db.select({ key: dataVersions.key, version: dataVersions.version }).from(dataVersions);
  const out = Object.fromEntries(TRACKED_TABLES.map((t) => [t, 0])) as Versions;
  for (const r of rows) if ((TRACKED_TABLES as readonly string[]).includes(r.key)) out[r.key as TrackedTable] = Number(r.version);
  return out;
}

/** Within one React server render, all cached reads share a single versions query. */
const readVersionsForRender = perRequest(readVersions);

/** True if `entry` may be served given the current stamps and the policy's max age. */
export function isFresh(entry: Entry, deps: readonly TrackedTable[], current: Versions, maxAgeMs: number, now = Date.now()): boolean {
  if (now - entry.storedAt >= maxAgeMs) return false;
  return deps.every((t) => entry.versions[t] === current[t]);
}

function remember(key: string, entry: Entry) {
  const m = store();
  m.delete(key); // re-insert to mark as most recently used
  m.set(key, entry);
  while (m.size > MAX_ENTRIES) m.delete(m.keys().next().value as string);
}

/**
 * Read through the cache.
 * @param policy which CACHE_POLICY applies (dependencies + max age)
 * @param id     what distinguishes this entry within the policy (e.g. the guest id)
 * @param load   loads the value from the database on a miss
 */
export async function cached<T>(policy: CachePolicyName, id: string, load: () => Promise<T>, opts: { versions?: Versions } = {}): Promise<T> {
  if (!cacheEnabled()) return load();
  const { deps, maxAgeMs } = CACHE_POLICY[policy];
  const key = `${policy}:${id}`;
  // Read stamps BEFORE loading: if a write lands while we load, the stamps we store are older than the
  // database's, so the next read sees a mismatch and reloads. Never serves data older than its stamps.
  const current = opts.versions ?? (await readVersionsSafely());
  if (!current) return load();
  const hit = store().get(key);
  if (hit && isFresh(hit, deps, current, maxAgeMs)) {
    cacheStats().hits++;
    remember(key, hit);
    return hit.value as T;
  }
  cacheStats().misses++;
  const value = await load();
  remember(key, { value, versions: Object.fromEntries(deps.map((t) => [t, current[t]])), storedAt: Date.now() });
  return value;
}

/** Versions for this render (deduped) or for a standalone call; null if they can't be read (then don't cache). */
async function readVersionsSafely(): Promise<Versions | null> {
  try {
    return await readVersionsForRender();
  } catch {
    try {
      return await readVersions();
    } catch (err) {
      console.warn("[cache] could not read data_versions; bypassing cache", (err as Error)?.message ?? err);
      return null;
    }
  }
}

/** Tests / debugging: drop everything. */
export function clearDataCache(): void {
  store().clear();
  g.__msCacheStats = { hits: 0, misses: 0 };
}
