/**
 * Database client factory.
 * - DATABASE_URL set → Neon serverless (HTTP driver). Migrations run at build time (`npm run db:migrate`,
 *   wired into the `vercel-build` script).
 * - otherwise → embedded PGlite (dir from PGLITE_DIR, default `.data/pglite`; `memory://` for tests).
 *   Migrations + test accounts are applied automatically on first use.
 * The instance is a lazy singleton stored on globalThis so it survives Next dev hot reloads.
 * NOTE: no "server-only" import — tsx scripts use this module.
 */
import path from "node:path";
import fs from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { ensureTestAccounts, seedEventsIfNeverSeeded } from "./seed-data";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };

export const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");

export interface DbHandle {
  db: Db;
  kind: "neon" | "pglite";
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  /** Force an isolated in-memory PGlite database (tests). */
  memory?: boolean;
  /** Override PGlite data dir. */
  pgliteDir?: string;
  /** Override DATABASE_URL. */
  databaseUrl?: string;
  /** Apply migrations (default true for PGlite, false for Neon — Neon is migrated at build time). */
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

export async function createDb(opts: CreateDbOptions = {}): Promise<DbHandle> {
  const url = opts.memory ? undefined : (opts.databaseUrl ?? process.env.DATABASE_URL);
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    const db = drizzle(neon(url), { schema });
    if (opts.migrate) {
      const { migrate } = await import("drizzle-orm/neon-http/migrator");
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
      await ensureTestAccounts(db as unknown as Db);
    }
    return { db: db as unknown as Db, kind: "neon", close: async () => {} };
  }

  if (process.env.VERCEL && !process.env.PGLITE_DIR && !opts.memory) {
    console.warn("[db] DATABASE_URL is not set on Vercel — using an EPHEMERAL PGlite database in /tmp.");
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
  const prev = g.__msDb;
  g.__msDb = createDb({ memory: true });
  if (prev) prev.then((h) => h.close()).catch(() => {});
  return (await g.__msDb).db;
}

/** Close and forget the shared database (scripts / test teardown). */
export async function closeDb(): Promise<void> {
  const prev = g.__msDb;
  g.__msDb = undefined;
  if (prev) await (await prev).close();
}
