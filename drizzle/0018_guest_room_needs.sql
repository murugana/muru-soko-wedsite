ALTER TABLE "guests" ADD COLUMN "floor_need" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "separate_beds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "rooms_with" text;