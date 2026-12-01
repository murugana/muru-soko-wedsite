/**
 * Apply SQL migrations in drizzle/ and ensure the test accounts exist (idempotent).
 *   npm run db:migrate
 * - Postgres URL set (DATABASE_URL or Supabase DATABASE_POSTGRES_URL[_NON_POOLING]) → Postgres. Also seeds content/seed/events.json the very first time.
 * - otherwise → local PGlite (PGLITE_DIR, default .data/pglite).
 * Used by the `vercel-build` script; on Vercel without DATABASE_URL it warns and exits 0.
 */
import { createDb, resolveMigrationUrl } from "../src/server/db";
import { seedEventsIfNeverSeeded } from "../src/server/db/seed-data";

async function main() {
  if (process.env.VERCEL && !resolveMigrationUrl()) {
    console.warn("[migrate] DATABASE_URL is not set — skipping migrations. Connect a Postgres database (see docs/DEPLOYMENT.md).");
    return;
  }
  const handle = await createDb({ migrate: true, seedEvents: true });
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
