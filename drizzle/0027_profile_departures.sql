-- Departures (Dec 2026). leave_at: when the guest needs to leave the resort; departure_flight + departure_at: their
-- flight home (both or neither, checked in the app). The guests table already bumps its data_versions stamp: no new trigger.
ALTER TABLE "guests" ADD COLUMN "leave_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_flight" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "departure_updated_at" timestamp with time zone;
