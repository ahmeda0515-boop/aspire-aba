CREATE OR REPLACE FUNCTION try_parse_jsonb(value text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
BEGIN
  RETURN value::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "session_notes_org_client_date_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "session_notes_org_client_date_idx"
  ON "session_notes" ("organization_id", "client_id", "session_date");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index index_state
    INNER JOIN pg_class index_relation
      ON index_relation.oid = index_state.indexrelid
    WHERE index_relation.relname = 'session_notes_org_client_date_idx'
      AND index_state.indisvalid
      AND index_state.indisready
  ) THEN
    RAISE EXCEPTION
      'session_notes_org_client_date_idx is absent or invalid; authorization usage backfill aborted';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_authorization_usage" (
  "authorization_id" integer PRIMARY KEY
    REFERENCES "service_authorizations"("id") ON DELETE cascade,
  "organization_id" integer NOT NULL,
  "learner_id" integer NOT NULL,
  "used_minutes" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "service_authorization_usage_minutes_check" CHECK ("used_minutes" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_authorization_usage_org_learner_idx"
  ON "service_authorization_usage" ("organization_id", "learner_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION authorization_usage_lock_key(
  p_organization_id integer,
  p_learner_id integer
)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT p_organization_id::bigint * 4294967296 + p_learner_id::bigint
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refresh_authorization_usage_for_learner(
  p_organization_id integer,
  p_learner_id integer
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    authorization_usage_lock_key(p_organization_id, p_learner_id)
  );

  INSERT INTO service_authorization_usage (
    authorization_id,
    organization_id,
    learner_id,
    used_minutes
  )
  SELECT id, organization_id, learner_id, 0
  FROM service_authorizations
  WHERE organization_id = p_organization_id
    AND learner_id = p_learner_id
  ON CONFLICT (authorization_id) DO UPDATE
  SET organization_id = EXCLUDED.organization_id,
      learner_id = EXCLUDED.learner_id;

  UPDATE service_authorization_usage
  SET used_minutes = 0
  WHERE organization_id = p_organization_id
    AND learner_id = p_learner_id;

  WITH assigned AS (
    SELECT winner.id AS authorization_id, note.duration_minutes
    FROM session_notes note
    CROSS JOIN LATERAL (
      SELECT sa.id
      FROM service_authorizations sa
      WHERE sa.organization_id = p_organization_id
        AND sa.learner_id = p_learner_id
        AND note.session_date BETWEEN sa.start_date AND sa.end_date
        AND jsonb_typeof(try_parse_jsonb(note.billing_codes)) = 'array'
        AND try_parse_jsonb(note.billing_codes) ? sa.service_code
      ORDER BY
        (sa.status = 'active') DESC,
        sa.start_date DESC,
        sa.id DESC
      LIMIT 1
    ) winner
    WHERE note.organization_id = p_organization_id
      AND note.client_id = p_learner_id
      AND note.duration_minutes > 0
  ),
  totals AS (
    SELECT authorization_id, SUM(duration_minutes)::bigint AS used_minutes
    FROM assigned
    GROUP BY authorization_id
  )
  UPDATE service_authorization_usage usage
  SET used_minutes = totals.used_minutes
  FROM totals
  WHERE usage.authorization_id = totals.authorization_id;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION adjust_authorization_usage_for_note(
  p_organization_id integer,
  p_learner_id integer,
  p_session_date date,
  p_duration_minutes integer,
  p_billing_codes text,
  p_direction integer
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_authorization_id integer;
BEGIN
  IF p_duration_minutes IS NULL OR p_duration_minutes <= 0 THEN
    RETURN;
  END IF;

  SELECT sa.id
  INTO v_authorization_id
  FROM service_authorizations sa
  WHERE sa.organization_id = p_organization_id
    AND sa.learner_id = p_learner_id
    AND p_session_date BETWEEN sa.start_date AND sa.end_date
    AND jsonb_typeof(try_parse_jsonb(p_billing_codes)) = 'array'
    AND try_parse_jsonb(p_billing_codes) ? sa.service_code
  ORDER BY
    (sa.status = 'active') DESC,
    sa.start_date DESC,
    sa.id DESC
  LIMIT 1;

  IF v_authorization_id IS NOT NULL THEN
    UPDATE service_authorization_usage
    SET used_minutes = GREATEST(
      used_minutes + p_direction::bigint * p_duration_minutes::bigint,
      0
    )
    WHERE authorization_id = v_authorization_id;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION maintain_authorization_usage_from_note()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_old_lock bigint;
  v_new_lock bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_old_lock := authorization_usage_lock_key(OLD.organization_id, OLD.client_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new_lock := authorization_usage_lock_key(NEW.organization_id, NEW.client_id);
  END IF;

  IF v_old_lock IS NOT NULL AND v_new_lock IS NOT NULL AND v_old_lock <> v_new_lock THEN
    PERFORM pg_advisory_xact_lock(LEAST(v_old_lock, v_new_lock));
    PERFORM pg_advisory_xact_lock(GREATEST(v_old_lock, v_new_lock));
  ELSE
    PERFORM pg_advisory_xact_lock(COALESCE(v_old_lock, v_new_lock));
  END IF;

  IF TG_OP <> 'INSERT' THEN
    PERFORM adjust_authorization_usage_for_note(
      OLD.organization_id,
      OLD.client_id,
      OLD.session_date,
      OLD.duration_minutes,
      OLD.billing_codes,
      -1
    );
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM adjust_authorization_usage_for_note(
      NEW.organization_id,
      NEW.client_id,
      NEW.session_date,
      NEW.duration_minutes,
      NEW.billing_codes,
      1
    );
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "session_notes_authorization_usage_trigger" ON "session_notes";
--> statement-breakpoint
CREATE TRIGGER "session_notes_authorization_usage_trigger"
AFTER INSERT OR UPDATE OF
  organization_id,
  client_id,
  session_date,
  duration_minutes,
  billing_codes
OR DELETE ON "session_notes"
FOR EACH ROW EXECUTE FUNCTION maintain_authorization_usage_from_note();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION maintain_authorization_usage_from_authorization()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (OLD.organization_id, OLD.learner_id) IS DISTINCT FROM
         (NEW.organization_id, NEW.learner_id) THEN
    IF authorization_usage_lock_key(OLD.organization_id, OLD.learner_id)
       < authorization_usage_lock_key(NEW.organization_id, NEW.learner_id) THEN
      PERFORM refresh_authorization_usage_for_learner(OLD.organization_id, OLD.learner_id);
      PERFORM refresh_authorization_usage_for_learner(NEW.organization_id, NEW.learner_id);
    ELSE
      PERFORM refresh_authorization_usage_for_learner(NEW.organization_id, NEW.learner_id);
      PERFORM refresh_authorization_usage_for_learner(OLD.organization_id, OLD.learner_id);
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM refresh_authorization_usage_for_learner(OLD.organization_id, OLD.learner_id);
  ELSE
    PERFORM refresh_authorization_usage_for_learner(NEW.organization_id, NEW.learner_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "service_authorizations_usage_trigger" ON "service_authorizations";
--> statement-breakpoint
CREATE TRIGGER "service_authorizations_usage_trigger"
AFTER INSERT OR UPDATE OF
  organization_id,
  learner_id,
  start_date,
  end_date,
  service_code,
  status
OR DELETE ON "service_authorizations"
FOR EACH ROW EXECUTE FUNCTION maintain_authorization_usage_from_authorization();
--> statement-breakpoint
DO $$
DECLARE
  learner record;
BEGIN
  FOR learner IN
    SELECT DISTINCT organization_id, learner_id
    FROM service_authorizations
  LOOP
    PERFORM refresh_authorization_usage_for_learner(
      learner.organization_id,
      learner.learner_id
    );
  END LOOP;
END;
$$;