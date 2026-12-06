-- Profile answers (Release 2, Dec 2026): guests answer on /party, for themselves or anyone in their party.
-- needs_transport: "we need transport" yes / no (null = not answered). attending_event_ids: the events they're coming to
-- (null = not answered). no_hotel: "not staying at a hotel" (exclusive with hotel_name / staying_on_property in the app).
-- The guests table already bumps its data_versions stamp, so no new trigger is needed.
ALTER TABLE "guests" ADD COLUMN "needs_transport" boolean;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "attending_event_ids" uuid[];--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "no_hotel" boolean DEFAULT false NOT NULL;