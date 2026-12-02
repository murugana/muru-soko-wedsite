ALTER TABLE "guests" ADD COLUMN "party_name" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "party_size" integer;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "extra_bed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "arrival_flight" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "arrival_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "arrival_updated_at" timestamp with time zone;