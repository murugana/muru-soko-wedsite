-- Rooms of a party: a party (guests sharing a party name, ignoring case and extra spaces) can have several rooms.
-- Hand-written and idempotent (safe to run twice). Existing guests are untouched: a party without rows here keeps
-- showing its members' own room fields. Written by POST /api/admin/parties/rooms.
CREATE TABLE IF NOT EXISTS "party_rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"party_key" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"room_number" text,
	"occupants" text,
	"people" integer,
	"extra_bed" boolean DEFAULT false NOT NULL,
	"hotel_name" text,
	"check_in" date,
	"check_out" date,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "party_rooms_party_key_idx" ON "party_rooms" USING btree ("party_key","sort");
--> statement-breakpoint
-- Cache invalidation (src/server/cache.ts): every write to party_rooms bumps its data_versions stamp.
INSERT INTO data_versions (key) VALUES ('party_rooms') ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
DROP TRIGGER IF EXISTS party_rooms_bump_data_version ON party_rooms;
--> statement-breakpoint
CREATE TRIGGER party_rooms_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON party_rooms
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
DROP TRIGGER IF EXISTS party_rooms_truncate_bump_data_version ON party_rooms;
--> statement-breakpoint
CREATE TRIGGER party_rooms_truncate_bump_data_version
AFTER TRUNCATE ON party_rooms
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
