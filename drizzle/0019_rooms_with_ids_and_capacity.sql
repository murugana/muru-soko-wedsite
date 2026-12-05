-- "Rooms with" becomes a list of guest ids (was one free-text full name). Existing names are carried over when they
-- match exactly one other guest's "First Last" (ignoring case and extra spaces); anything else is dropped.
ALTER TABLE "guests" ADD COLUMN "rooms_with_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
UPDATE "guests" g SET "rooms_with_ids" = ARRAY[m.id]
FROM (
  SELECT g2.id AS gid, (array_agg(o.id))[1] AS id
  FROM "guests" g2
  JOIN "guests" o ON o.id <> g2.id
    AND lower(regexp_replace(trim(o.first_name || ' ' || o.last_name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(g2.rooms_with), '\s+', ' ', 'g'))
  WHERE g2.rooms_with IS NOT NULL AND trim(g2.rooms_with) <> ''
  GROUP BY g2.id
  HAVING count(*) = 1
) m
WHERE g.id = m.gid;--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "rooms_with";--> statement-breakpoint
ALTER TABLE "guests" RENAME COLUMN "rooms_with_ids" TO "rooms_with";--> statement-breakpoint
-- Room maximum occupancy: adults, plus kids on top.
ALTER TABLE "rooms" ADD COLUMN "max_adults" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "max_kids" smallint DEFAULT 2 NOT NULL;
