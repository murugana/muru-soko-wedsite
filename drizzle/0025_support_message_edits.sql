-- Editing support messages (Dec 2026): the author can edit their own message or reply (never a resolution message);
-- edited_at marks it as edited. support_messages is read uncached, so no data_versions trigger is needed.
ALTER TABLE "support_messages" ADD COLUMN "edited_at" timestamp with time zone;