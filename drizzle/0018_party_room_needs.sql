ALTER TABLE "party_rooms" ADD COLUMN "floor_need" text;--> statement-breakpoint
ALTER TABLE "party_rooms" ADD COLUMN "separate_beds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "party_rooms" ADD COLUMN "rooms_with" text;