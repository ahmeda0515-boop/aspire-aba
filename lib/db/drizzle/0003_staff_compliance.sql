CREATE TABLE "compliance_audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_user_id" varchar,
	"actor_name" text NOT NULL,
	"target_user_id" varchar,
	"target_name" text NOT NULL,
	"event_type" text NOT NULL,
	"before_state" jsonb,
	"after_state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "credential_number" varchar;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "credential_expires_on" date;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "clerk_identity_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "compliance_audit" ADD CONSTRAINT "compliance_audit_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_audit" ADD CONSTRAINT "compliance_audit_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "compliance_audit_target_idx" ON "compliance_audit" USING btree ("target_user_id");--> statement-breakpoint
CREATE INDEX "compliance_audit_created_at_idx" ON "compliance_audit" USING btree ("created_at");