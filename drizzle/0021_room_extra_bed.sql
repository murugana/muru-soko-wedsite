-- Extra bed becomes a property of the room (owners, Dec 2026): a room needs one when a 3rd adult or any kid is in it
-- (worked out in code), unless the admin says otherwise (rooms.extra_bed_needed: null = automatic, true / false = the
-- admin's choice). rooms.extra_beds stays: the extra beds the hotel has set up ("arranged").
-- Capacity is no longer refused by the database: the beds sleep rooms.max_adults adults and the extra bed 1 more adult
-- or 2 kids; a fuller room is only flagged. guests.needs_extra_bed and rooms.max_kids go.
DROP TRIGGER IF EXISTS guests_room_capacity ON guests;--> statement-breakpoint
DROP TRIGGER IF EXISTS rooms_capacity ON rooms;--> statement-breakpoint
DROP FUNCTION IF EXISTS guests_room_capacity();--> statement-breakpoint
DROP FUNCTION IF EXISTS rooms_capacity();--> statement-breakpoint
DROP FUNCTION IF EXISTS check_room_capacity(text);--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "extra_bed_needed" boolean;--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "needs_extra_bed";--> statement-breakpoint
ALTER TABLE "rooms" DROP COLUMN "max_kids";
