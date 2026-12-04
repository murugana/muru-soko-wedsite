ALTER TABLE "guests" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ALTER COLUMN "phone_last4" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "is_kid" boolean DEFAULT false NOT NULL;