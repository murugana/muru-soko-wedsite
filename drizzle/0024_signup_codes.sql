-- Sign-up codes (Release 3, Dec 2026): an admin makes a code in Admin -> Guests and shares the /join link; anyone with
-- it adds themselves and a new party to the guest list (no approval). guests.signup_code_id records which code a guest
-- joined with (also set on members a joined guest adds from /party), so Admin can see who signed up with each code.
-- guests.welcome_pending: joined and hasn't finished the welcome questions (/welcome) yet.
-- signup_codes is read uncached (Admin only), so it needs no data_versions trigger.
CREATE TABLE "signup_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label" text,
	"invitations" text[] DEFAULT '{}' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "signup_codes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "signup_code_id" uuid;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "welcome_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "signup_codes" ADD CONSTRAINT "signup_codes_created_by_guests_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."guests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_signup_code_id_signup_codes_id_fk" FOREIGN KEY ("signup_code_id") REFERENCES "public"."signup_codes"("id") ON DELETE set null ON UPDATE no action;