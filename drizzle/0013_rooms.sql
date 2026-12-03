-- The room list: every room the couple has booked (rooms 1–40 at the wedding resort, other hotels later), with floor,
-- bed type, extra beds and the hotel's own room number once known. Party rooms point at a room by its label
-- (party_rooms.room_label). Hand-written and idempotent (safe to run twice). Rows are added through
-- POST /api/admin/rooms, never here.
CREATE TABLE IF NOT EXISTS "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"hotel_name" text,
	"floor" smallint,
	"bed_type" text,
	"extra_beds" smallint DEFAULT 0 NOT NULL,
	"room_number" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rooms_label_key" ON "rooms" USING btree ("label");
--> statement-breakpoint
ALTER TABLE "rooms" DROP CONSTRAINT IF EXISTS "rooms_floor_check";
--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_floor_check" CHECK ("rooms"."floor" >= 0);
--> statement-breakpoint
ALTER TABLE "rooms" DROP CONSTRAINT IF EXISTS "rooms_extra_beds_check";
--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_extra_beds_check" CHECK ("rooms"."extra_beds" >= 0);
--> statement-breakpoint
ALTER TABLE "rooms" DROP CONSTRAINT IF EXISTS "rooms_bed_type_check";
--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_bed_type_check" CHECK ("rooms"."bed_type" IN ('king', 'twin'));
--> statement-breakpoint
ALTER TABLE "party_rooms" ADD COLUMN IF NOT EXISTS "room_label" text;
--> statement-breakpoint
ALTER TABLE "party_rooms" DROP CONSTRAINT IF EXISTS "party_rooms_room_label_rooms_label_fk";
--> statement-breakpoint
ALTER TABLE "party_rooms" ADD CONSTRAINT "party_rooms_room_label_rooms_label_fk" FOREIGN KEY ("room_label") REFERENCES "public"."rooms"("label") ON DELETE set null ON UPDATE cascade;
--> statement-breakpoint
-- Cache invalidation (src/server/cache.ts): every write to rooms bumps its data_versions stamp.
INSERT INTO data_versions (key) VALUES ('rooms') ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
DROP TRIGGER IF EXISTS rooms_bump_data_version ON rooms;
--> statement-breakpoint
CREATE TRIGGER rooms_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON rooms
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
DROP TRIGGER IF EXISTS rooms_truncate_bump_data_version ON rooms;
--> statement-breakpoint
CREATE TRIGGER rooms_truncate_bump_data_version
AFTER TRUNCATE ON rooms
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
