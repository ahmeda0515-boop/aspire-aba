CREATE TABLE "learner_assignment_audit" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "learner_id" integer,
  "actor_user_id" varchar,
  "event_type" text NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "learner_assignment_audit_organization_id_organizations_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "learner_assignment_audit_learner_id_clients_id_fk"
    FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id")
    ON DELETE set null ON UPDATE no action,
  CONSTRAINT "learner_assignment_audit_actor_user_id_users_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id")
    ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX "learner_assignment_audit_org_idx"
  ON "learner_assignment_audit" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "learner_assignment_audit_learner_idx"
  ON "learner_assignment_audit" USING btree ("learner_id");
--> statement-breakpoint
CREATE INDEX "learner_assignment_audit_created_idx"
  ON "learner_assignment_audit" USING btree ("created_at");