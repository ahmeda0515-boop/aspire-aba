ALTER TABLE "treatment_plans" ADD COLUMN "assigned_bcba_id" varchar;
ALTER TABLE "treatment_plans" ADD COLUMN "review_date" date;
ALTER TABLE "treatment_plans" ADD COLUMN "renewal_date" date;
ALTER TABLE "treatment_plans" ADD COLUMN "approved_by_id" varchar;
ALTER TABLE "treatment_plans" ADD COLUMN "approved_by_name" text;
ALTER TABLE "treatment_plans" ADD COLUMN "approved_at" timestamp with time zone;
ALTER TABLE "treatment_plans" ADD COLUMN "approval_signature" text;
UPDATE "treatment_plans" SET "status" = CASE
  -- Legacy active plans have no approver, timestamp, signature, or approval
  -- event. Keep them in history without falsely representing them as approved.
  WHEN "status" = 'active' THEN 'superseded'
  WHEN "status" = 'archived' THEN 'superseded'
  WHEN "status" IN ('draft', 'ready_for_review', 'approved', 'superseded') THEN "status"
  ELSE 'superseded'
END;
ALTER TABLE "treatment_plans" ALTER COLUMN "status" SET DEFAULT 'draft';
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_status_check"
  CHECK ("status" IN ('draft', 'ready_for_review', 'approved', 'superseded'));
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_assigned_bcba_id_users_id_fk"
  FOREIGN KEY ("assigned_bcba_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_approved_by_id_users_id_fk"
  FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
DROP INDEX IF EXISTS "treatment_plans_learner_active_uidx";
CREATE UNIQUE INDEX "treatment_plans_learner_approved_uidx"
  ON "treatment_plans" USING btree ("learner_id") WHERE "status" = 'approved';

CREATE TABLE "treatment_plan_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "plan_id" integer,
  "actor_user_id" varchar,
  "actor_name" text NOT NULL,
  "event_type" text NOT NULL,
  "snapshot" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plan_events_organization_id_organizations_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "treatment_plan_events_plan_id_treatment_plans_id_fk"
    FOREIGN KEY ("plan_id") REFERENCES "public"."treatment_plans"("id") ON DELETE set null ON UPDATE no action,
  CONSTRAINT "treatment_plan_events_actor_user_id_users_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
CREATE INDEX "treatment_plan_events_plan_idx" ON "treatment_plan_events" USING btree ("plan_id");
CREATE INDEX "treatment_plan_events_organization_idx" ON "treatment_plan_events" USING btree ("organization_id");

CREATE FUNCTION reject_treatment_plan_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.plan_id IS NOT NULL
    AND NEW.plan_id IS NULL
    AND (to_jsonb(NEW) - 'plan_id') = (to_jsonb(OLD) - 'plan_id')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'treatment plan events are immutable';
END $$;
CREATE TRIGGER treatment_plan_events_immutable
  BEFORE UPDATE OR DELETE ON "treatment_plan_events"
  FOR EACH ROW EXECUTE FUNCTION reject_treatment_plan_event_mutation();