/**
 * Database client factory.
 * - A Postgres URL set (DATABASE_URL, or Supabase/Vercel's DATABASE_POSTGRES_URL / POSTGRES_URL) →
 *   postgres.js (works with Supabase, Neon or any Postgres). Migrations run at build time
 *   (`npm run db:migrate`, wired into the `vercel-build` script) using the non-pooling URL when available.
 * - otherwise → embedded PGlite (dir from PGLITE_DIR, default `.data/pglite`; `memory://` for tests).
 *   Migrations + test accounts are applied automatically on first use.
 * The instance is a lazy singleton stored on globalThis so it survives Next dev hot reloads.
 * NOTE: no "server-only" import — tsx scripts use this module.
 */
import path from "node:path";
import fs from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { createLimiter, limitConcurrency } from "./limit";
import * as schema from "./schema";
import { ensureTestAccounts, seedEventsIfNeverSeeded } from "./seed-data";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };

export const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");

export interface DbHandle {
  db: Db;
  kind: "postgres" | "pglite";
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  /** Force an isolated in-memory PGlite database (tests). */
  memory?: boolean;
  /** Override PGlite data dir. */
  pgliteDir?: string;
  /** Override DATABASE_URL. */
  databaseUrl?: string;
  /** Apply migrations (default true for PGlite, false for Postgres — Postgres is migrated at build time). */
  migrate?: boolean;
  /** Seed the sample events into a brand-new database (default: true for a persistent PGlite dir only). */
  seedEvents?: boolean;
}

function resolvePgliteDir(opts: CreateDbOptions): string {
  if (opts.memory) return "memory://";
  if (opts.pgliteDir) return opts.pgliteDir;
  if (process.env.PGLITE_DIR) return process.env.PGLITE_DIR;
  // Read-only filesystem on Vercel without a database: fall back to an ephemeral dir.
  if (process.env.VERCEL) return "/tmp/pglite";
  return path.join(process.cwd(), ".data", "pglite");
}

/**
 * Pooled connection string for the app. DATABASE_URL wins; otherwise the variables the
 * Vercel Supabase integration creates (prefix DATABASE_) or the un-prefixed Vercel Postgres names.
 */
export function resolveDatabaseUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.DATABASE_URL || env.DATABASE_POSTGRES_URL || env.POSTGRES_URL || undefined;
}

/** Direct (non-pooled) connection string for migrations; falls back to the pooled URL. */
export function resolveMigrationUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  return (
    env.DATABASE_URL_NON_POOLING ||
    env.DATABASE_POSTGRES_URL_NON_POOLING ||
    env.POSTGRES_URL_NON_POOLING ||
    resolveDatabaseUrl(env)
  );
}

function isLocalHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Connections per server instance. Client connections to Supabase's transaction pooler are cheap (it multiplexes
 * them onto its own small pool of real connections), so 10 lets a page's ~15 parallel loads finish in about two
 * round trips; `limitConcurrency` keeps in-flight queries at this number so none are pipelined.
 */
const POOL_SIZE = 10;

export async function createDb(opts: CreateDbOptions = {}): Promise<DbHandle> {
  const url = opts.memory
    ? undefined
    : (opts.databaseUrl ?? (opts.migrate ? resolveMigrationUrl() : resolveDatabaseUrl()));
  if (url) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    // prepare:false — required by transaction-mode poolers (Supabase :6543, PgBouncer).
    // Small pool: each serverless instance handles few concurrent requests.
    const max = opts.migrate ? 1 : POOL_SIZE;
    const client = postgres(url, {
      prepare: false,
      max,
      idle_timeout: 20,
      connect_timeout: 15,
      ssl: isLocalHost(url) ? false : "require",
      onnotice: () => {},
    });
    // At most `max` queries in flight, so postgres.js never pipelines through the transaction pooler (./limit.ts).
    const db = drizzle(limitConcurrency(client, createLimiter(max)), { schema });
    if (opts.migrate) {
      const { migrate } = await import("drizzle-orm/postgres-js/migrator");
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
      await ensureTestAccounts(db as unknown as Db);
    }
    return { db: db as unknown as Db, kind: "postgres", close: () => client.end({ timeout: 5 }) };
  }

  if (process.env.VERCEL && !process.env.PGLITE_DIR && !opts.memory) {
    console.warn("[db] No Postgres URL (DATABASE_URL / DATABASE_POSTGRES_URL) on Vercel — using an EPHEMERAL PGlite database in /tmp.");
  }
  const dir = resolvePgliteDir(opts);
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  if (dir !== "memory://" && !dir.startsWith("idb://")) fs.mkdirSync(dir, { recursive: true });
  const client = dir === "memory://" ? new PGlite() : new PGlite(dir);
  const db = drizzle(client, { schema });
  if (opts.migrate !== false) {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    await ensureTestAccounts(db as unknown as Db);
    const seed = opts.seedEvents ?? dir !== "memory://";
    if (seed) await seedEventsIfNeverSeeded(db as unknown as Db);
  }
  return { db: db as unknown as Db, kind: "pglite", close: () => client.close() };
}

type GlobalWithDb = typeof globalThis & { __msDb?: Promise<DbHandle> };
const g = globalThis as GlobalWithDb;

/** The shared database (lazy singleton). */
export async function getDb(): Promise<Db> {
  if (!g.__msDb) {
    g.__msDb = createDb().catch((err) => {
      g.__msDb = undefined;
      throw err;
    });
  }
  return (await g.__msDb).db;
}

/** Tests: replace the shared database with a fresh, isolated, migrated in-memory PGlite. */
export async function resetDbForTests(): Promise<Db> {
  // A new database restarts its data_versions counters, so cached entries from the old one could look fresh.
  (globalThis as { __msDataCache?: Map<string, unknown> }).__msDataCache?.clear();
  const prev = g.__msDb;
  g.__msDb = createDb({ memory: true });
  if (prev) prev.then((h) => h.close()).catch(() => {});
  return (await g.__msDb).db;
}

/** Close and forget the shared database (scripts / test teardown). */
export async function closeDb(): Promise<void> {
  (globalThis as { __msDataCache?: Map<string, unknown> }).__msDataCache?.clear();
  const prev = g.__msDb;
  g.__msDb = undefined;
  if (prev) await (await prev).close();
}
