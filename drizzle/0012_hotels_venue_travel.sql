-- Off-site hotels: how to get to the wedding venue ("3 km away, about 7–10 minutes depending on traffic") and a
-- Google Maps directions link, shown on /accommodation to guests not staying on property. Hand-written and idempotent
-- (safe to run twice). Writes bump the hotels data_versions stamp through the existing hotels trigger.
ALTER TABLE "hotels" ADD COLUMN IF NOT EXISTS "venue_travel" text;
--> statement-breakpoint
ALTER TABLE "hotels" ADD COLUMN IF NOT EXISTS "venue_directions_url" text;
