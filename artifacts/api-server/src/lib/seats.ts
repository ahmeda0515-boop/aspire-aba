import { and, count, eq, sql } from "drizzle-orm";
import {
  organizationsTable,
  organizationMembershipsTable,
} from "@workspace/db";

type Tx = Parameters<Parameters<typeof import("@workspace/db").db.transaction>[0]>[0];

/**
 * Serialize seat-consuming state changes per organization and enforce the seat
 * limit atomically.
 *
 * Must be called INSIDE a transaction. It takes a row-level advisory lock on the
 * organization row (SELECT ... FOR UPDATE) so concurrent approvals /
 * activations / invitation acceptances cannot collectively exceed seat_limit.
 *
 * Returns { ok: true } when there is room for one more active member (or the
 * target already counts as active), or { ok: false, reason } when the limit
 * would be exceeded / the org is missing.
 */
export async function reserveSeat(
  tx: Tx,
  organizationId: number,
): Promise<
  | { ok: true; seatLimit: number; activeCount: number }
  | {
      ok: false;
      reason:
        | "org_not_found"
        | "license_full"
        | "organization_deleting"
        | "organization_archiving"
        | "organization_archived";
    }
> {
  // Lock the organization row to serialize seat changes for this org.
  const [org] = await tx
    .select({
      id: organizationsTable.id,
      seatLimit: organizationsTable.seatLimit,
      status: organizationsTable.status,
      deletionStartedAt: organizationsTable.deletionStartedAt,
      archiveStartedAt: organizationsTable.archiveStartedAt,
    })
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .for("update")
    .limit(1);

  if (!org) {
    return { ok: false, reason: "org_not_found" };
  }
  if (org.deletionStartedAt) {
    return { ok: false, reason: "organization_deleting" };
  }
  if (org.status === "archived") {
    return { ok: false, reason: "organization_archived" };
  }
  if (org.archiveStartedAt) {
    return { ok: false, reason: "organization_archiving" };
  }

  const [{ value: activeCount }] = await tx
    .select({ value: count() })
    .from(organizationMembershipsTable)
    .where(
      and(
        eq(organizationMembershipsTable.organizationId, organizationId),
        eq(organizationMembershipsTable.status, "active"),
      ),
    );

  if (activeCount >= org.seatLimit) {
    return { ok: false, reason: "license_full" };
  }

  return { ok: true, seatLimit: org.seatLimit, activeCount };
}

/**
 * Validate that a proposed seat_limit is not below the number of currently
 * active members. Used when a platform admin lowers the limit.
 */
export async function activeSeatFloor(
  tx: Tx,
  organizationId: number,
): Promise<number> {
  const [{ value }] = await tx
    .select({ value: count() })
    .from(organizationMembershipsTable)
    .where(
      and(
        eq(organizationMembershipsTable.organizationId, organizationId),
        eq(organizationMembershipsTable.status, "active"),
      ),
    );
  return value;
}

/** SQL helper: increment updatedAt style noop kept for clarity in callers. */
export const nowSql = sql`now()`;
