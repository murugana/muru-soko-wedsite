/**
 * Apply SQL migrations in drizzle/ and ensure the test accounts exist (idempotent).
 *   npm run db:migrate
 * - Postgres URL set (DATABASE_URL or Supabase DATABASE_POSTGRES_URL[_NON_POOLING]) → Postgres. Also seeds content/seed/events.json the very first time.
 * - otherwise → local PGlite (PGLITE_DIR, default .data/pglite).
 * Used by the `vercel-build` script; on Vercel without DATABASE_URL it warns and exits 0. Preview builds skip it
 * (they share the production database) — see scripts/migrate-policy.ts.
 */
import { createDb, resolveDatabaseUrl, resolveMigrationUrl } from "../src/server/db";
import { seedEventsIfNeverSeeded } from "../src/server/db/seed-data";
import { shouldMigrate } from "./migrate-policy";

async function main() {
  const policy = shouldMigrate(process.env);
  if (!policy.migrate) {
    console.warn(`[migrate] skipping migrations (${policy.reason}). Production deploys apply them.`);
    return;
  }
  if (process.env.VERCEL && !resolveMigrationUrl()) {
    console.warn("[migrate] DATABASE_URL is not set — skipping migrations. Connect a Postgres database (see docs/DEPLOYMENT.md).");
    return;
  }
  let handle;
  try {
    handle = await createDb({ migrate: true, seedEvents: true });
  } catch (err) {
    // Supabase's direct (non-pooling) host is often IPv6-only, which build machines can't reach.
    // Fall back to the pooled URL (prepare:false makes migrations work through the pooler).
    const pooled = resolveDatabaseUrl();
    if (!pooled || pooled === resolveMigrationUrl()) throw err;
    console.warn("[migrate] direct connection failed, retrying via the pooled URL:", (err as Error).message);
    handle = await createDb({ migrate: true, seedEvents: true, databaseUrl: pooled });
  }
  if (handle.kind === "postgres") {
    const n = await seedEventsIfNeverSeeded(handle.db);
    if (n) console.log(`[migrate] seeded ${n} events from content/seed/events.json`);
  }
  console.log(`[migrate] ${handle.kind}: migrations applied, test accounts ensured`);
  await handle.close();
}

main().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
