import { sql } from "drizzle-orm";

type Executor = {
  execute: (query: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }>;
};

export type AuthorizationUsageTarget = {
  organizationId: number;
  learnerId: number;
};

/**
 * Run a related write and rebuild the affected authorization totals in its
 * transaction. The rebuild is application-invoked set-based SQL, so Publish
 * only needs the declarative tables/indexes and not PL/pgSQL helpers/triggers.
 */
export async function maintainAuthorizationUsage<T>(
  tx: Executor,
  targets: AuthorizationUsageTarget[],
  write: () => Promise<T>,
): Promise<T> {
  const unique = [...new Map(
    targets.map((target) => [`${target.organizationId}:${target.learnerId}`, target]),
  ).values()].sort((a, b) =>
    a.organizationId - b.organizationId || a.learnerId - b.learnerId,
  );

  // The two-int advisory-lock form avoids lossy/colliding bigint key arithmetic.
  for (const target of unique) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${target.organizationId}, ${target.learnerId})`);
  }
  const result = await write();
  for (const target of unique) await refreshAuthorizationUsage(tx, target);
  return result;
}

async function refreshAuthorizationUsage(tx: Executor, target: AuthorizationUsageTarget): Promise<void> {
  const { organizationId, learnerId } = target;
  await tx.execute(sql`
    DELETE FROM service_authorization_usage
    WHERE organization_id = ${organizationId}
      AND learner_id = ${learnerId}
  `);
  await tx.execute(sql`
    WITH parsed_notes AS (
      SELECT
        note.session_date,
        note.duration_minutes,
        CASE
          WHEN pg_input_is_valid(COALESCE(note.billing_codes, ''), 'jsonb')
            THEN note.billing_codes::jsonb
          ELSE '[]'::jsonb
        END AS billing_codes
      FROM session_notes note
      WHERE note.organization_id = ${organizationId}
        AND note.client_id = ${learnerId}
        AND note.duration_minutes > 0
    ),
    assigned AS (
      SELECT winner.id AS authorization_id, note.duration_minutes
      FROM parsed_notes note
      CROSS JOIN LATERAL (
        SELECT candidate.id
        FROM service_authorizations candidate
        WHERE candidate.organization_id = ${organizationId}
          AND candidate.learner_id = ${learnerId}
          AND note.session_date BETWEEN candidate.start_date AND candidate.end_date
          AND jsonb_typeof(note.billing_codes) = 'array'
          AND note.billing_codes ? candidate.service_code
        ORDER BY
          (candidate.status = 'active') DESC,
          candidate.start_date DESC,
          candidate.id DESC
        LIMIT 1
      ) winner
    ),
    totals AS (
      SELECT authorization_id, SUM(duration_minutes)::bigint AS used_minutes
      FROM assigned
      GROUP BY authorization_id
    )
    INSERT INTO service_authorization_usage
      (authorization_id, organization_id, learner_id, used_minutes)
    SELECT
      candidate.id,
      candidate.organization_id,
      candidate.learner_id,
      COALESCE(totals.used_minutes, 0)
    FROM service_authorizations candidate
    LEFT JOIN totals ON totals.authorization_id = candidate.id
    WHERE candidate.organization_id = ${organizationId}
      AND candidate.learner_id = ${learnerId}
    ON CONFLICT (authorization_id) DO UPDATE
    SET organization_id = EXCLUDED.organization_id,
        learner_id = EXCLUDED.learner_id,
        used_minutes = EXCLUDED.used_minutes
  `);
}