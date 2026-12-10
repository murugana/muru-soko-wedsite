-- Treasure hunt (Dec 2026). hunt_steps: the printed QR codes in order (position 1 = the starting code), each with an
-- unguessable token (/hunt/<token>) and the clue shown once it's found. hunt_progress: how many codes each player has
-- found, in order. hunt_settings: one row (id 1): open or not, and the sign-up code offered to people not on the list.
-- All read uncached, so no data_versions trigger is needed.
CREATE TABLE "hunt_progress" (
	"guest_id" uuid PRIMARY KEY NOT NULL,
	"found" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hunt_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"open" boolean DEFAULT false NOT NULL,
	"signup_code_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hunt_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"token" text NOT NULL,
	"question" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hunt_steps_position_unique" UNIQUE("position"),
	CONSTRAINT "hunt_steps_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "hunt_progress" ADD CONSTRAINT "hunt_progress_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hunt_settings" ADD CONSTRAINT "hunt_settings_signup_code_id_signup_codes_id_fk" FOREIGN KEY ("signup_code_id") REFERENCES "public"."signup_codes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "hunt_settings" ("id", "open") VALUES (1, false) ON CONFLICT ("id") DO NOTHING;
