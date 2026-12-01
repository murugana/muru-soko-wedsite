-- Keep data_versions in step with every change to the tracked tables, whoever makes it
-- (the app, scripts, or a person editing rows in the Supabase dashboard).
-- Statement-level: one bump per INSERT/UPDATE/DELETE/TRUNCATE statement, however many rows it touches.
CREATE OR REPLACE FUNCTION bump_data_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO data_versions (key, version, updated_at)
  VALUES (TG_TABLE_NAME, 1, clock_timestamp())
  ON CONFLICT (key) DO UPDATE
    SET version = data_versions.version + 1,
        updated_at = clock_timestamp();
  RETURN NULL;
END;
$$;
--> statement-breakpoint
INSERT INTO data_versions (key) VALUES ('events'), ('guests'), ('notifications'), ('push_subscriptions')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER events_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON events
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER events_truncate_bump_data_version
AFTER TRUNCATE ON events
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER guests_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON guests
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER guests_truncate_bump_data_version
AFTER TRUNCATE ON guests
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER notifications_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON notifications
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER notifications_truncate_bump_data_version
AFTER TRUNCATE ON notifications
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER push_subscriptions_bump_data_version
AFTER INSERT OR UPDATE OR DELETE ON push_subscriptions
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
--> statement-breakpoint
CREATE TRIGGER push_subscriptions_truncate_bump_data_version
AFTER TRUNCATE ON push_subscriptions
FOR EACH STATEMENT EXECUTE FUNCTION bump_data_version();
