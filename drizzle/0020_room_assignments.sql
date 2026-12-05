-- Room model reset (Dec 2026). One fact per person: the room-list room they sleep in (guests.room_label). Room
-- number, hotel, floor, extra beds and "sharing with" are worked out from the room and the other guests in it.
-- Retired: party rooms (table party_rooms), guests.room_number / roommates (free text typed per guest) and
-- guests.party_size (= party_adults + party_kids). guests.extra_bed becomes a room need, needs_extra_bed: the room's
-- "Extra bed" (rooms.extra_beds > 0) meets it. A party's adults / kids are kept the same for every member by a
-- trigger. Arrival answers become per person: arrival_by records who gave each one (a member can answer for others).
-- Hand-written.
--
-- Data carried over before anything is dropped:
-- - party rooms: the guests a party room's "who's in it" names (full names, within the party) become "rooms with"
--   each other; a party room linked to a room-list room puts those guests in that room; a party room with an extra
--   bed gives those guests the need "extra bed";
-- - party_size without adults / kids → adults = size − kids; every member then gets the party's most common count;
-- - arrival answers are marked as the guest's own (arrival_by) and, once, copied to members of their party without
--   one (one answer used to cover the whole party).

-- Party key: the party name ignoring case and extra spaces (same as partyKey() in src/lib/arrival.ts).
CREATE OR REPLACE FUNCTION party_key(name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(lower(regexp_replace(btrim(coalesce(name, '')), '\s+', ' ', 'g')), '')
$$;
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "room_label" text;
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "arrival_by" uuid;
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "needs_extra_bed" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE guests SET needs_extra_bed = true WHERE extra_bed;
--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_room_label_rooms_label_fk" FOREIGN KEY ("room_label") REFERENCES "public"."rooms"("label") ON DELETE set null ON UPDATE cascade;
--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_arrival_by_guests_id_fk" FOREIGN KEY ("arrival_by") REFERENCES "public"."guests"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "guests_room_label_idx" ON "guests" USING btree ("room_label");
--> statement-breakpoint

-- 1. Party rooms → "rooms with" (+ the room-list room). A guest is in a party room when its "who's in it" contains
--    their full name as whole words (any case / punctuation); a guest named in more than one room is left alone.
CREATE TEMP TABLE _party_room_guests ON COMMIT DROP AS
WITH pr AS (
  SELECT id AS pr_id, party_key, room_label, extra_bed,
         ' ' || btrim(regexp_replace(lower(coalesce(occupants, '')), '[^[:alpha:]]+', ' ', 'g')) || ' ' AS words
  FROM party_rooms
), hits AS (
  SELECT pr.pr_id, pr.room_label, pr.extra_bed, g.id AS gid
  FROM pr JOIN guests g ON party_key(g.party_name) = pr.party_key
   AND position(' ' || btrim(regexp_replace(lower(g.first_name || ' ' || g.last_name), '[^[:alpha:]]+', ' ', 'g')) || ' ' IN pr.words) > 0
)
SELECT gid, (array_agg(pr_id))[1] AS pr_id, (array_agg(room_label))[1] AS room_label, bool_or(extra_bed) AS extra_bed
FROM hits GROUP BY gid HAVING count(*) = 1;
--> statement-breakpoint
UPDATE guests g SET rooms_with = ARRAY(
  SELECT x FROM unnest(g.rooms_with || m.ids) WITH ORDINALITY AS t(x, i) GROUP BY x ORDER BY min(i)
)
FROM (
  SELECT a.gid, array_agg(b.gid ORDER BY b.gid) AS ids
  FROM _party_room_guests a JOIN _party_room_guests b ON a.pr_id = b.pr_id AND a.gid <> b.gid
  GROUP BY a.gid
) m
WHERE g.id = m.gid;
--> statement-breakpoint
UPDATE guests g SET room_label = p.room_label FROM _party_room_guests p WHERE g.id = p.gid AND p.room_label IS NOT NULL;
--> statement-breakpoint
UPDATE guests g SET needs_extra_bed = true FROM _party_room_guests p WHERE g.id = p.gid AND p.extra_bed;
--> statement-breakpoint
DROP TABLE "party_rooms" CASCADE;
--> statement-breakpoint
DELETE FROM data_versions WHERE key = 'party_rooms';
--> statement-breakpoint

-- 2. Party size → adults / kids, then one count per party (the most common among members; ties: the larger party).
UPDATE guests SET party_adults = greatest(party_size - coalesce(party_kids, 0), 0), party_kids = coalesce(party_kids, 0)
WHERE party_size IS NOT NULL AND party_adults IS NULL;
--> statement-breakpoint
UPDATE guests SET party_kids = 0 WHERE party_adults IS NOT NULL AND party_kids IS NULL;
--> statement-breakpoint
WITH c AS (
  SELECT party_key(party_name) AS k, party_adults AS a, party_kids AS kd, count(*) AS n
  FROM guests WHERE party_key(party_name) IS NOT NULL AND party_adults IS NOT NULL
  GROUP BY 1, 2, 3
), best AS (
  SELECT DISTINCT ON (k) k, a, kd FROM c ORDER BY k, n DESC, a + kd DESC
)
UPDATE guests g SET party_adults = best.a, party_kids = best.kd
FROM best WHERE party_key(g.party_name) = best.k AND (g.party_adults, g.party_kids) IS DISTINCT FROM (best.a, best.kd);
--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "party_size";
--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "room_number";
--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "roommates";
--> statement-breakpoint
ALTER TABLE "guests" DROP COLUMN "extra_bed";
--> statement-breakpoint

-- 3. Arrival answers are per person (a flight wins if both were ever set); arrival_by = who gave the answer (the guest,
-- or a party member who answered for them).
UPDATE guests SET arrival_self_arranged = false
WHERE arrival_flight IS NOT NULL AND arrival_at IS NOT NULL AND arrival_self_arranged;
--> statement-breakpoint
UPDATE guests SET arrival_by = id
WHERE (arrival_flight IS NOT NULL AND arrival_at IS NOT NULL) OR arrival_self_arranged;
--> statement-breakpoint
-- Until now one member's answer covered the whole party: members without an answer take it over once (a flight first,
-- the latest), so nobody who was covered becomes "missing". From now on nothing is copied automatically.
WITH src AS (
  SELECT DISTINCT ON (party_key(party_name)) party_key(party_name) AS k, id, arrival_flight, arrival_at, arrival_self_arranged, arrival_updated_at
  FROM guests
  WHERE party_key(party_name) IS NOT NULL AND arrival_by = id
  ORDER BY party_key(party_name), (arrival_flight IS NOT NULL AND arrival_at IS NOT NULL) DESC, arrival_updated_at DESC NULLS LAST, last_name, first_name, id
)
UPDATE guests g SET arrival_flight = src.arrival_flight, arrival_at = src.arrival_at, arrival_self_arranged = src.arrival_self_arranged,
                    arrival_updated_at = src.arrival_updated_at, arrival_by = src.id
FROM src WHERE party_key(g.party_name) = src.k AND g.arrival_by IS NULL;
--> statement-breakpoint

-- Who gave an arrival answer, for writes from anywhere (the app sets arrival_by when answering for others; the Supabase
-- dashboard doesn't): no answer = nobody; a changed answer without a new arrival_by = the guest's own.
CREATE OR REPLACE FUNCTION guests_arrival_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT ((NEW.arrival_flight IS NOT NULL AND NEW.arrival_at IS NOT NULL) OR NEW.arrival_self_arranged) THEN
    NEW.arrival_by := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.arrival_by IS DISTINCT FROM OLD.arrival_by THEN
    NEW.arrival_by := coalesce(NEW.arrival_by, NEW.id);
  ELSIF NEW.arrival_flight IS DISTINCT FROM OLD.arrival_flight OR NEW.arrival_at IS DISTINCT FROM OLD.arrival_at
        OR NEW.arrival_self_arranged IS DISTINCT FROM OLD.arrival_self_arranged THEN
    NEW.arrival_by := NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_arrival_owner
BEFORE INSERT OR UPDATE OF arrival_flight, arrival_at, arrival_self_arranged, arrival_by ON guests
FOR EACH ROW EXECUTE FUNCTION guests_arrival_owner();
--> statement-breakpoint

-- The party's adults / kids stay the same for every member: a change on one member is copied to the others; a guest
-- joining a party (new, or renamed into it) without counts of their own takes the party's, with counts of their own
-- gives them to the party.
CREATE OR REPLACE FUNCTION guests_party_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE old_k text; new_k text; src record; counts_set boolean;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN old_k := party_key(OLD.party_name); END IF;
  IF TG_OP <> 'DELETE' THEN new_k := party_key(NEW.party_name); END IF;

  IF new_k IS NOT NULL THEN
    counts_set := CASE WHEN TG_OP = 'INSERT' THEN NEW.party_adults IS NOT NULL OR NEW.party_kids IS NOT NULL
                       ELSE (NEW.party_adults, NEW.party_kids) IS DISTINCT FROM (OLD.party_adults, OLD.party_kids) END;
    IF NOT counts_set AND (TG_OP = 'INSERT' OR old_k IS DISTINCT FROM new_k) THEN
      SELECT party_adults, party_kids INTO src FROM guests
      WHERE party_key(party_name) = new_k AND id <> NEW.id AND (party_adults IS NOT NULL OR party_kids IS NOT NULL)
      ORDER BY id LIMIT 1;
      IF FOUND THEN
        UPDATE guests SET party_adults = src.party_adults, party_kids = src.party_kids WHERE id = NEW.id;
      ELSIF NEW.party_adults IS NOT NULL OR NEW.party_kids IS NOT NULL THEN
        counts_set := true;
      END IF;
    END IF;
    IF counts_set THEN
      UPDATE guests SET party_adults = NEW.party_adults, party_kids = NEW.party_kids
      WHERE party_key(party_name) = new_k AND id <> NEW.id AND (party_adults, party_kids) IS DISTINCT FROM (NEW.party_adults, NEW.party_kids);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_party_sync
AFTER INSERT OR UPDATE OF party_name, party_adults, party_kids ON guests
FOR EACH ROW EXECUTE FUNCTION guests_party_sync();
--> statement-breakpoint

-- "Rooms with" names real guests: duplicates and the guest themself are dropped; an id that isn't a guest is refused.
-- A deleted guest is taken off everyone's list.
CREATE OR REPLACE FUNCTION guests_rooms_with_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.rooms_with := ARRAY(
    SELECT x FROM unnest(coalesce(NEW.rooms_with, '{}'::uuid[])) WITH ORDINALITY AS t(x, i) WHERE x <> NEW.id GROUP BY x ORDER BY min(i)
  );
  IF EXISTS (SELECT 1 FROM unnest(NEW.rooms_with) x WHERE NOT EXISTS (SELECT 1 FROM guests g WHERE g.id = x)) THEN
    RAISE EXCEPTION 'rooms_with names a guest that does not exist' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_rooms_with_check
BEFORE INSERT OR UPDATE OF rooms_with ON guests
FOR EACH ROW EXECUTE FUNCTION guests_rooms_with_check();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guests_rooms_with_forget() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE guests SET rooms_with = array_remove(rooms_with, OLD.id) WHERE OLD.id = ANY (rooms_with);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_rooms_with_forget
AFTER DELETE ON guests
FOR EACH ROW EXECUTE FUNCTION guests_rooms_with_forget();
--> statement-breakpoint

-- Maximum occupancy: adults ≤ max_adults and adults + kids ≤ max_adults + max_kids (a kid can take an adult's place).
-- Checked at commit (deferred), so moving guests between rooms in one transaction works in any order.
CREATE OR REPLACE FUNCTION check_room_capacity(lbl text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE r record; a int; k int;
BEGIN
  IF lbl IS NULL THEN RETURN; END IF;
  SELECT max_adults, max_kids INTO r FROM rooms WHERE label = lbl;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT count(*) FILTER (WHERE NOT is_kid), count(*) FILTER (WHERE is_kid) INTO a, k FROM guests WHERE room_label = lbl;
  IF a > r.max_adults OR a + k > r.max_adults + r.max_kids THEN
    RAISE EXCEPTION 'Room % is over capacity: % adults, % kids (it holds % adults + % kids)', lbl, a, k, r.max_adults, r.max_kids
      USING ERRCODE = '23514';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guests_room_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_room_capacity(NEW.room_label);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER guests_room_capacity
AFTER INSERT OR UPDATE OF room_label, is_kid ON guests
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION guests_room_capacity();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rooms_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_room_capacity(NEW.label);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER rooms_capacity
AFTER UPDATE OF max_adults, max_kids ON rooms
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION rooms_capacity();
