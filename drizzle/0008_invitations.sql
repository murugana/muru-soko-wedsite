-- Invitations replace free-form tags (Dec 2026). An event with an empty audience used to be for everyone; now every
-- event lists the invitation keys (content/invitations.json) whose holders see it, and guests invited to "all" see
-- everything. Fill the empty audiences of existing events by slug; any other event that was open to everyone gets
-- "marriage" (the safe default: wedding guests and "all" see it). Events that already had an audience (the Mehendi →
-- {mehendi}) are left alone. Idempotent: only empty audiences change, so running it again does nothing.
UPDATE "events" SET
  "audience" = CASE "slug"
    WHEN 'welcome-mixer' THEN ARRAY['resort-events', 'social-mixer']::text[]
    WHEN 'beach-games' THEN ARRAY['resort-events']::text[]
    WHEN 'muhurtham' THEN ARRAY['marriage']::text[]
    WHEN 'wedding-lunch' THEN ARRAY['marriage']::text[]
    WHEN 'reception' THEN ARRAY['marriage', 'reception']::text[]
    ELSE ARRAY['marriage']::text[]
  END,
  "updated_at" = now()
WHERE cardinality("audience") = 0;
