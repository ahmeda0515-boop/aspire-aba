CREATE TABLE "sessions" (
	"sid" varchar PRIMARY KEY NOT NULL,
	"sess" jsonb NOT NULL,
	"expire" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar,
	"first_name" varchar,
	"last_name" varchar,
	"profile_image_url" varchar,
	"role" varchar DEFAULT 'bcba' NOT NULL,
	"bt_level" varchar,
	"status" varchar DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"therapist_id" varchar NOT NULL,
	"name" text NOT NULL,
	"date_of_birth" date,
	"diagnosis" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"therapist_id" varchar NOT NULL,
	"session_date" date NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"targets_addressed" text,
	"next_steps" text,
	"idempotency_key" varchar(128),
	"billing_codes" text,
	"signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_notes_idempotency_key_therapist_unique" UNIQUE("idempotency_key","therapist_id")
);
--> statement-breakpoint
CREATE TABLE "vbmapp_assessments" (
	"id" serial PRIMARY KEY NOT NULL,
	"learner_id" integer NOT NULL,
	"assessor_id" varchar NOT NULL,
	"assessment_date" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vbmapp_domain_scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"assessment_id" integer NOT NULL,
	"domain" text NOT NULL,
	"level1" integer DEFAULT 0 NOT NULL,
	"level2" integer DEFAULT 0 NOT NULL,
	"level3" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "program_trials" (
	"id" serial PRIMARY KEY NOT NULL,
	"program_id" integer NOT NULL,
	"learner_id" integer NOT NULL,
	"therapist_id" varchar NOT NULL,
	"session_date" date NOT NULL,
	"correct" integer DEFAULT 0 NOT NULL,
	"incorrect" integer DEFAULT 0 NOT NULL,
	"prompted" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"idempotency_key" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "programs" (
	"id" serial PRIMARY KEY NOT NULL,
	"learner_id" integer NOT NULL,
	"therapist_id" varchar NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"target_description" text,
	"prompt_level" text,
	"mastery_criteria" text,
	"mastery_pct" integer,
	"mastery_sessions" integer,
	"phase" text,
	"status" text DEFAULT 'active' NOT NULL,
	"notes" text,
	"start_date" date,
	"mastered_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learner_assignments" (
	"learner_id" integer NOT NULL,
	"therapist_id" varchar NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learner_assignments_learner_id_therapist_id_pk" PRIMARY KEY("learner_id","therapist_id")
);
--> statement-breakpoint
CREATE TABLE "session_note_programs" (
	"note_id" integer NOT NULL,
	"program_id" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_note_programs_note_id_program_id_pk" PRIMARY KEY("note_id","program_id")
);
--> statement-breakpoint
CREATE TABLE "program_templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"method" text DEFAULT 'DTT' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"curriculum" text,
	"skill_area" text,
	"target_behavior" text,
	"teaching_procedure" text,
	"materials" text,
	"is_built_in" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eidbi_direct_hours" (
	"id" serial PRIMARY KEY NOT NULL,
	"therapist_id" varchar NOT NULL,
	"logged_by_id" varchar NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"direct_hours" numeric(6, 2) NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eidbi_supervision_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"supervisor_id" varchar NOT NULL,
	"supervisee_id" varchar NOT NULL,
	"supervision_date" date NOT NULL,
	"duration_minutes" integer NOT NULL,
	"supervision_type" varchar DEFAULT 'individual' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"clinic_name" varchar(255),
	"logo_data" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_notes" ADD CONSTRAINT "session_notes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_notes" ADD CONSTRAINT "session_notes_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vbmapp_assessments" ADD CONSTRAINT "vbmapp_assessments_learner_id_clients_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vbmapp_assessments" ADD CONSTRAINT "vbmapp_assessments_assessor_id_users_id_fk" FOREIGN KEY ("assessor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vbmapp_domain_scores" ADD CONSTRAINT "vbmapp_domain_scores_assessment_id_vbmapp_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."vbmapp_assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_trials" ADD CONSTRAINT "program_trials_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_trials" ADD CONSTRAINT "program_trials_learner_id_clients_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_trials" ADD CONSTRAINT "program_trials_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_learner_id_clients_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_assignments" ADD CONSTRAINT "learner_assignments_learner_id_clients_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_assignments" ADD CONSTRAINT "learner_assignments_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_note_programs" ADD CONSTRAINT "session_note_programs_note_id_session_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."session_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_note_programs" ADD CONSTRAINT "session_note_programs_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eidbi_direct_hours" ADD CONSTRAINT "eidbi_direct_hours_therapist_id_users_id_fk" FOREIGN KEY ("therapist_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eidbi_direct_hours" ADD CONSTRAINT "eidbi_direct_hours_logged_by_id_users_id_fk" FOREIGN KEY ("logged_by_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eidbi_supervision_logs" ADD CONSTRAINT "eidbi_supervision_logs_supervisor_id_users_id_fk" FOREIGN KEY ("supervisor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eidbi_supervision_logs" ADD CONSTRAINT "eidbi_supervision_logs_supervisee_id_users_id_fk" FOREIGN KEY ("supervisee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "IDX_session_expire" ON "sessions" USING btree ("expire");--> statement-breakpoint
CREATE UNIQUE INDEX "program_trials_idempotency_key_therapist_unique" ON "program_trials" USING btree ("therapist_id","idempotency_key");