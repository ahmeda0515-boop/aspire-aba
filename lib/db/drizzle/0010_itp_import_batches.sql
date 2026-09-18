CREATE TABLE "itp_import_batches" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "actor_user_id" varchar NOT NULL,
  "idempotency_key" varchar(128) NOT NULL,
  "learner_id" integer,
  "result_metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "itp_import_batches_organization_id_organizations_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "itp_import_batches_actor_user_id_users_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id")
    ON DELETE restrict ON UPDATE no action,
  CONSTRAINT "itp_import_batches_learner_id_clients_id_fk"
    FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id")
    ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "itp_import_batches_org_idempotency_unique"
  ON "itp_import_batches" USING btree ("organization_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX "itp_import_batches_org_idx"
  ON "itp_import_batches" USING btree ("organization_id");