-- Transport both ways + departures (Dec 2026). needs_return_transport: "we need transport heading back" (null = not
-- answered). leave_at: when the guest needs to leave the resort; departure_flight + departure_at: their flight home
-- (both or neither, checked in the app). The guests table already bumps its data_versions stamp: no new trigger.
ALTER TABLE "guests" ADD COLUMN "needs_return_transport" boolean;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "leave_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_flight" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_updated_at" timestamp with time zone;--> statement-breakpoint
-- Answers given before this column existed meant "we need transport" both ways: copy them to the return trip.
UPDATE "guests" SET "needs_return_transport" = "needs_transport" WHERE "needs_return_transport" IS NULL AND "needs_transport" IS NOT NULL;
