-- Adults / kids in a party, next to the party total (party_size). Hand-written and idempotent (safe to run twice).
-- Both nullable and NOT backfilled: for existing guests the split is unknown, so party_size stays as it is and the
-- app keeps showing "Party of N". The upsert procedure keeps party_size = party_adults + party_kids whenever the split
-- is set (resolvePartyCounts in src/lib/party-counts.ts). Writes bump the guests data_versions stamp through the
-- existing guests trigger (drizzle/0002), so no new trigger is needed.
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "party_adults" smallint;
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "party_kids" smallint;
--> statement-breakpoint
ALTER TABLE "guests" DROP CONSTRAINT IF EXISTS "guests_party_adults_check";
--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_party_adults_check" CHECK ("guests"."party_adults" >= 0);
--> statement-breakpoint
ALTER TABLE "guests" DROP CONSTRAINT IF EXISTS "guests_party_kids_check";
--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_party_kids_check" CHECK ("guests"."party_kids" >= 0);
