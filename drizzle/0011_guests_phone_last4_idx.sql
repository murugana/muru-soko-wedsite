-- Login matches a typed last name against any word (or run of words) of a guest's last name, so it can no longer
-- look guests up by the (last_name_normalized, phone_last4) unique key: it selects the guests with the typed phone
-- ending and matches the name in code (src/server/auth.ts). This index keeps that lookup cheap. Hand-written and
-- idempotent (safe to run twice). The unique login key itself is unchanged.
CREATE INDEX IF NOT EXISTS "guests_phone_last4_idx" ON "guests" USING btree ("phone_last4");
