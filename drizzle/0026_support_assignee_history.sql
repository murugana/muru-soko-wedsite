-- Support tickets get an assignee and a history (Dec 2026). support_requests.assignee_id: the admin / manager looking
-- after it (set when it's opened; any admin or manager can change it; null = unassigned). support_history: what
-- happened to each request (opened, assigned, replied, edited, resolved, reopened), shown in Admin -> Support.
-- Both are read uncached, so no data_versions trigger is needed.
CREATE TABLE "support_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_name" text NOT NULL,
	"kind" text NOT NULL,
	"from_text" text,
	"to_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seq" bigserial NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_requests" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "support_history" ADD CONSTRAINT "support_history_request_id_support_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."support_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_history" ADD CONSTRAINT "support_history_actor_id_guests_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."guests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_history_request_idx" ON "support_history" USING btree ("request_id","created_at");--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_assignee_id_guests_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."guests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Existing requests: the history so far, from their messages.
INSERT INTO "support_history" ("request_id", "actor_id", "actor_name", "kind", "created_at")
SELECT m."request_id", m."author_id", m."author_name",
  CASE
    WHEN m."kind" = 'resolution' THEN 'resolved'
    WHEN m."kind" = 'reopened' THEN 'reopened'
    WHEN m."created_at" = r."created_at" AND NOT m."author_staff" THEN 'created'
    ELSE 'replied'
  END,
  m."created_at"
FROM "support_messages" m JOIN "support_requests" r ON r."id" = m."request_id"
ORDER BY m."created_at", m."id";--> statement-breakpoint
-- Existing requests: assigned to whoever resolved them, else the last admin / manager who replied (else unassigned).
UPDATE "support_requests" r SET "assignee_id" = COALESCE(
  (SELECT g."id" FROM "guests" g WHERE g."id" = r."resolved_by_id" AND g."role" IN ('admin', 'manager')),
  (SELECT m."author_id" FROM "support_messages" m JOIN "guests" g ON g."id" = m."author_id"
    WHERE m."request_id" = r."id" AND m."author_staff" AND g."role" IN ('admin', 'manager')
    ORDER BY m."created_at" DESC LIMIT 1)
);
