/**
 * Idempotent seed: test accounts (Admin/0000 admin, Guest/0000 guest) + content/seed/events.json
 * (events are inserted only if the events table is empty).
 *   npm run db:seed
 */
import { createDb } from "../src/server/db";
import { ensureTestAccounts, seedEventsIfEmpty } from "../src/server/db/seed-data";

async function main() {
  const handle = await createDb({ migrate: true, seedEvents: false });
  // SEED_GUEST_INVITATIONS="marriage,reception,resort-events" (e2e) sets the Guest test account's invitations.
  const guestInvitations = process.env.SEED_GUEST_INVITATIONS?.split(",").map((s) => s.trim()).filter(Boolean);
  await ensureTestAccounts(handle.db, { guestInvitations });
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
