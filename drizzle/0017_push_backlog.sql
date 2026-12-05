ALTER TABLE "guests" ADD COLUMN "push_backlog_sent_at" timestamp with time zone;--> statement-breakpoint
-- Guests who already have a device were pushed everything as it happened: no backlog for them.
UPDATE "guests" SET "push_backlog_sent_at" = now() WHERE "id" IN (SELECT "guest_id" FROM "push_subscriptions");
