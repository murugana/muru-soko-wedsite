-- The extra bed is one bit per room (owners, Dec 2026): rooms.extra_bed_needed (null = automatic: a 3rd adult or any
-- kid; true / false = the admin's tick). The site doesn't track what the hotel has set up, so rooms.extra_beds
-- ("arranged with the hotel") goes. Guests and the admin directory read the bit.
ALTER TABLE "rooms" DROP COLUMN "extra_beds";
