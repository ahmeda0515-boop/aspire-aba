import {
  db,
  organizationInvitationsTable,
  type OrganizationInvitation,
} from "@workspace/db";
import { and, asc, eq, lt } from "drizzle-orm";
import { createClerkInvitationForRecord } from "./clerkInvitationService";
import { logger } from "./logger";

const DEFAULT_STALE_AFTER_MS = 2 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const RECONCILIATION_BATCH_SIZE = 25;

let reconciliationInFlight: Promise<void> | null = null;

async function reconcileInvitation(
  invitation: OrganizationInvitation,
): Promise<string> {
  if (!invitation.invitedByUserId) {
    return "skipped_missing_actor";
  }

  const reconciled = await createClerkInvitationForRecord(invitation, {
    id: invitation.invitedByUserId,
    firstName: null,
    lastName: null,
    email: null,
  });
  return reconciled.status;
}

async function runReconciliation(staleAfterMs: number): Promise<void> {
  const cutoff = new Date(Date.now() - staleAfterMs);
  const candidates = await db
    .select()
    .from(organizationInvitationsTable)
    .where(
      and(
        eq(organizationInvitationsTable.status, "pending"),
        lt(organizationInvitationsTable.updatedAt, cutoff),
      ),
    )
    .orderBy(asc(organizationInvitationsTable.updatedAt))
    .limit(RECONCILIATION_BATCH_SIZE);

  if (candidates.length === 0) return;

  const outcomes: Record<string, number> = {};
  for (const invitation of candidates) {
    try {
      const outcome = await reconcileInvitation(invitation);
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    } catch (err) {
      outcomes.error = (outcomes.error ?? 0) + 1;
      logger.warn(
        {
          err,
          invitationId: invitation.id,
          organizationId: invitation.organizationId,
        },
        "Invitation reconciliation attempt failed",
      );
    }
  }

  logger.info(
    { candidateCount: candidates.length, outcomes },
    "Invitation reconciliation pass completed",
  );
}

export function reconcileStaleInvitations(options?: {
  staleAfterMs?: number;
}): Promise<void> {
  if (reconciliationInFlight) return reconciliationInFlight;

  reconciliationInFlight = runReconciliation(
    options?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
  ).finally(() => {
    reconciliationInFlight = null;
  });
  return reconciliationInFlight;
}

export function startAutomaticInvitationReconciliation(): void {
  void reconcileStaleInvitations().catch((err) => {
    logger.error({ err }, "Initial invitation reconciliation failed");
  });

  const timer = setInterval(() => {
    void reconcileStaleInvitations().catch((err) => {
      logger.error({ err }, "Scheduled invitation reconciliation failed");
    });
  }, DEFAULT_INTERVAL_MS);
  timer.unref();
}