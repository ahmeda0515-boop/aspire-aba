import { db, serviceAuthorizationUsageTable } from "@workspace/db";
import { sql } from "drizzle-orm";

type AuthorizationUsageRow = {
  authorizationId: number;
  usedMinutes: string;
};

export type AuthorizationUsageDrift = {
  learnerId: number;
  authorizationId: number;
  maintainedRecordPresent: boolean;
  maintainedMinutes: number;
  expectedMinutes: number;
};

type AuthorizationUsageDriftRow = {
  learnerId: number;
  authorizationId: number;
  maintainedRecordPresent: boolean;
  maintainedMinutes: string;
  expectedMinutes: string;
};

export async function loadAuthorizationUsageMinutes(
  organizationId: number,
  learnerIds: number[],
): Promise<Map<number, number>> {
  if (learnerIds.length === 0) return new Map();

  const result = await db.execute<AuthorizationUsageRow>(
    authorizationUsageQuery(organizationId, learnerIds),
  );

  return new Map(result.rows.map((row) => [
    Number(row.authorizationId),
    Number(row.usedMinutes),
  ]));
}

export function authorizationUsageQuery(organizationId: number, learnerIds: number[]) {
  if (learnerIds.length === 0) {
    throw new Error("authorizationUsageQuery requires at least one learner id");
  }
  return sql`
    SELECT
      ${serviceAuthorizationUsageTable.authorizationId} AS "authorizationId",
      ${serviceAuthorizationUsageTable.usedMinutes}::bigint AS "usedMinutes"
    FROM ${serviceAuthorizationUsageTable}
    WHERE ${serviceAuthorizationUsageTable.organizationId} = ${organizationId}
      AND ${serviceAuthorizationUsageTable.learnerId}
        IN (${sql.join(learnerIds.map((id) => sql`${id}`), sql`, `)})
  `;
}

export async function auditAuthorizationUsage(
  organizationId: number,
): Promise<AuthorizationUsageDrift[]> {
  const result = await db.execute<AuthorizationUsageDriftRow>(
    authorizationUsageAuditQuery(organizationId),
  );

  return result.rows.map((row) => ({
    learnerId: Number(row.learnerId),
    authorizationId: Number(row.authorizationId),
    maintainedRecordPresent: row.maintainedRecordPresent,
    maintainedMinutes: Number(row.maintainedMinutes),
    expectedMinutes: Number(row.expectedMinutes),
  }));
}

export function authorizationUsageAuditQuery(organizationId: number) {
  return sql`
    WITH assigned AS (
      SELECT winner.id AS authorization_id, note.duration_minutes
      FROM session_notes note
      CROSS JOIN LATERAL (
        SELECT candidate.id
        FROM service_authorizations candidate
        WHERE candidate.organization_id = ${organizationId}
          AND candidate.learner_id = note.client_id
          AND note.session_date BETWEEN candidate.start_date AND candidate.end_date
          AND jsonb_typeof(try_parse_jsonb(note.billing_codes)) = 'array'
          AND try_parse_jsonb(note.billing_codes) ? candidate.service_code
        ORDER BY
          (candidate.status = 'active') DESC,
          candidate.start_date DESC,
          candidate.id DESC
        LIMIT 1
      ) winner
      WHERE note.organization_id = ${organizationId}
        AND note.duration_minutes > 0
    ),
    expected AS (
      SELECT authorization_id, SUM(duration_minutes)::bigint AS used_minutes
      FROM assigned
      GROUP BY authorization_id
    )
    SELECT
      candidate.learner_id AS "learnerId",
      candidate.id AS "authorizationId",
      (usage.authorization_id IS NOT NULL) AS "maintainedRecordPresent",
      COALESCE(usage.used_minutes, 0)::bigint AS "maintainedMinutes",
      COALESCE(expected.used_minutes, 0)::bigint AS "expectedMinutes"
    FROM service_authorizations candidate
    LEFT JOIN service_authorization_usage usage
      ON usage.authorization_id = candidate.id
      AND usage.organization_id = ${organizationId}
    LEFT JOIN expected
      ON expected.authorization_id = candidate.id
    WHERE candidate.organization_id = ${organizationId}
      AND (
        usage.authorization_id IS NULL
        OR COALESCE(usage.used_minutes, 0) IS DISTINCT FROM
          COALESCE(expected.used_minutes, 0)
      )
    ORDER BY candidate.learner_id, candidate.id
  `;
}
