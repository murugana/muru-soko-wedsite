CREATE TABLE "hotels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"map_url" text,
	"latitude" double precision,
	"longitude" double precision,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "hotels_name_key" ON "hotels" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "hotels_name_lower_key" ON "hotels" USING btree (lower("name"));--> statement-breakpoint
-- Existing guests' hotel names become hotel rows (one per name, ignoring case and surrounding spaces).
UPDATE "guests" SET "hotel_name" = NULLIF(btrim("hotel_name"), '') WHERE "hotel_name" IS NOT NULL;--> statement-breakpoint
INSERT INTO "hotels" ("name")
SELECT min("hotel_name") FROM "guests" WHERE "hotel_name" IS NOT NULL GROUP BY lower("hotel_name")
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "guests" g SET "hotel_name" = h."name" FROM "hotels" h
WHERE lower(g."hotel_name") = lower(h."name") AND g."hotel_name" <> h."name";--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_hotel_name_hotels_name_fk" FOREIGN KEY ("hotel_name") REFERENCES "public"."hotels"("name") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
-- A guest saved with a hotel name links to the existing hotel (case-insensitive) or creates a bare one,
-- whoever writes the row: the app, a CSV import, or the Supabase dashboard.
CREATE OR REPLACE FUNCTION link_guest_hotel() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  existing text;
BEGIN
  NEW.hotel_name := NULLIF(btrim(NEW.hotel_name), '');
  IF NEW.hotel_name IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT name INTO existing FROM hotels WHERE lower(name) = lower(NEW.hotel_name) LIMIT 1;
  IF existing IS NULL THEN
    INSERT INTO hotels (name) VALUES (NEW.hotel_name) ON CONFLICT DO NOTHING;
    SELECT name INTO existing FROM hotels WHERE lower(name) = lower(NEW.hotel_name) LIMIT 1;
  END IF;
  NEW.hotel_name := existing;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_link_hotel
BEFORE INSERT OR UPDATE OF hotel_name ON guests
FOR EACH ROW EXECUTE FUNCTION link_guest_hotel();
--> statement-breakpoint
INSERT INTO data_versions (key) VALUES ('hotels') ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER hotels_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON hotels
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER hotels_truncate_bump_data_version
AFTER TRUNCATE ON hotels
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
