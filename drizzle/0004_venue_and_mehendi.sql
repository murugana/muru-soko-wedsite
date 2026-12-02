-- Content updates requested by the couple (Dec 2026), applied once to existing databases.
-- 1) The resort's name: "Fortune ECR" → "Fortune Beach Resort, ECR Chennai" (guests follow via ON UPDATE CASCADE).
UPDATE "hotels" SET "name" = 'Fortune Beach Resort, ECR Chennai', "updated_at" = now()
WHERE lower("name") = 'fortune ecr'
  AND NOT EXISTS (SELECT 1 FROM "hotels" WHERE lower("name") = lower('Fortune Beach Resort, ECR Chennai'));--> statement-breakpoint
-- 2) "Mehendi & Sangeet" becomes an invite-only "Mehendi" on Dec 8 at the family home (guests tagged "mehendi").
UPDATE "events" SET
  "slug" = 'mehendi',
  "title" = 'Mehendi',
  "description" = 'Henna, music and family time at home. By invitation.',
  "venue_name" = 'Muru''s family home',
  "venue_address" = '#2, First Cross St, Kalaimagal Nagar, Ekkattuthangal, Chennai 600032',
  "map_url" = 'https://www.google.com/maps/search/?api=1&query=2%2C%20First%20Cross%20St%2C%20Kalaimagal%20Nagar%2C%20Ekkattuthangal%2C%20Chennai%20600032',
  "on_property" = false,
  "starts_at" = '2026-12-08T16:00:00+05:30',
  "ends_at" = '2026-12-08T19:00:00+05:30',
  "audience" = ARRAY['mehendi']::text[],
  "reminder_sent_at" = NULL,
  "updated_at" = now()
WHERE "slug" = 'mehendi-sangeet'
  AND NOT EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'mehendi');
--> statement-breakpoint
-- 3) Games: "Team US vs. Team India" (was Seattle vs. Chennai).
UPDATE "events" SET "description" = replace("description", 'Team Seattle vs. Team Chennai', 'Team US vs. Team India'), "updated_at" = now()
WHERE "description" LIKE '%Team Seattle vs. Team Chennai%';
