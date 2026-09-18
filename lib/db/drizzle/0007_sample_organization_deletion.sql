ALTER TABLE "organizations"
ADD COLUMN "is_sample" boolean DEFAULT false NOT NULL;

ALTER TABLE "organizations"
ADD COLUMN "deletion_started_at" timestamp with time zone;