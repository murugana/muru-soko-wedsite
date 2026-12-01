/**
 * Idempotent seed: test accounts (Admin/0000 admin, Guest/0000 guest) + content/seed/events.json
 * (events are inserted only if the events table is empty).
 *   npm run db:seed
 */
import { createDb } from "../src/server/db";
import { ensureTestAccounts, seedEventsIfEmpty } from "../src/server/db/seed-data";

async function main() {
  const handle = await createDb({ migrate: true, seedEvents: false });
  await ensureTestAccounts(handle.db);
  const n = await seedEventsIfEmpty(handle.db);
  console.log(
    `[seed] ${handle.kind}: test accounts ensured; ${n ? `inserted ${n} events` : "events table not empty — events left unchanged"}`,
  );
  await handle.close();
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
