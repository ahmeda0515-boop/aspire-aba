ALTER TABLE "authorization_notification_email_outbox"
  ADD COLUMN IF NOT EXISTS "reconciliation_required" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "authorization_notification_email_outbox"
  ADD COLUMN IF NOT EXISTS "reconciled_outcome" text;
--> statement-breakpoint
ALTER TABLE "authorization_notification_email_outbox"
  ADD COLUMN IF NOT EXISTS "reconciled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "authorization_notification_email_outbox"
  ADD COLUMN IF NOT EXISTS "reconciled_by_user_id" varchar REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "authorization_notification_email_outbox"
  ADD COLUMN IF NOT EXISTS "reconciliation_note" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "authorization_notification_email_outbox"
    ADD CONSTRAINT "authorization_notification_email_outbox_reconciled_outcome_check"
    CHECK ("reconciled_outcome" is null or "reconciled_outcome" in ('delivered', 'not_delivered'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
UPDATE "authorization_notification_email_outbox"
SET "reconciliation_required" = true
WHERE "failed_at" IS NOT NULL
  AND "reconciled_at" IS NULL
  AND "last_error" = 'Delivery stopped because the provider idempotency window expired after an ambiguous attempt';