-- Retire the "all" ("Everything") invitation (Dec 2026). Guests who held it get every other invitation instead, so they
-- keep seeing every event; any other keys they held are kept. Idempotent: only guests still holding "all" change.
-- (The code also reads a leftover "all" as every invitation, so the site works the same before and after this runs.)
UPDATE "guests" SET
  "tags" = ARRAY(
    SELECT DISTINCT k FROM unnest(
      array_remove("tags", 'all') || ARRAY['marriage', 'reception', 'resort-events', 'social-mixer', 'mehendi']::text[]
    ) AS k
  )
WHERE 'all' = ANY("tags");
