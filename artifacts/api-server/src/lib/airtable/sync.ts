import { and, eq, inArray } from "drizzle-orm";
import {
  airtableLinksTable,
  clientsTable,
  db,
  eidbiSupervisionLogsTable,
  learnerAssignmentAuditTable,
  learnerAssignmentsTable,
  organizationMembershipsTable,
  serviceAuthorizationsTable,
  staffRosterTable,
  usersTable,
} from "@workspace/db";
import { listAllRecords } from "./client";
import {
  AIRTABLE_TABLES,
  latestAssessmentDates,
  toAuthorization,
  toClient,
  toStaff,
  toSupervision,
} from "./mapping";
import type { AirtableSnapshot, PortiaState, SyncPlan } from "./plan";
import { maintainAuthorizationUsage } from "../authorizationUsageMaintenance";

export async function loadAirtableSnapshot(
  config: { token: string; baseId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<AirtableSnapshot> {
  const read = (table: { id: string; fields: Record<string, string> }) =>
    listAllRecords(config, table.id, Object.values(table.fields), fetchImpl);
  const [clients, staff, authorizations, assessments, supervision] = await Promise.all([
    read(AIRTABLE_TABLES.clients),
    read(AIRTABLE_TABLES.staff),
    read(AIRTABLE_TABLES.authorizations),
    read(AIRTABLE_TABLES.assessments),
    read(AIRTABLE_TABLES.supervision),
  ]);
  return {
    clients: clients.map(toClient),
    staff: staff.map(toStaff),
    authorizations: authorizations.map(toAuthorization),
    assessmentDates: latestAssessmentDates(assessments),
    supervision: supervision.map(toSupervision),
  };
}

export async function loadPortiaState(organizationId: number): Promise<PortiaState> {
  const [learners, links, members] = await Promise.all([
    db.select({ id: clientsTable.id, name: clientsTable.name }).from(clientsTable)
      .where(eq(clientsTable.organizationId, organizationId))
      .orderBy(clientsTable.name),
    db.select().from(airtableLinksTable).where(eq(airtableLinksTable.organizationId, organizationId)),
    db.select({
      userId: organizationMembershipsTable.userId,
      email: usersTable.email,
      role: organizationMembershipsTable.role,
      status: organizationMembershipsTable.status,
    }).from(organizationMembershipsTable)
      .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
      .where(eq(organizationMembershipsTable.organizationId, organizationId)),
  ]);
  const byType = (type: string) => links.filter((link) => link.entityType === type);
  return {
    learners,
    learnerLinks: new Map(byType("learner").map((link) => [link.airtableRecordId, {
      learnerId: link.localId ? Number(link.localId) : null,
      ignored: link.ignored,
    }])),
    authorizationLinks: new Map(byType("authorization").map((link) => [link.airtableRecordId, {
      authorizationId: link.localId ? Number(link.localId) : null,
      serviceCode: (link.settings as { serviceCode?: string } | null)?.serviceCode ?? null,
    }])),
    supervisionLinks: new Map(byType("supervision")
      .filter((link) => link.localId)
      .map((link) => [link.airtableRecordId, Number(link.localId)])),
    members,
  };
}

export type SyncResult = {
  learnersCreated: number;
  learnersUpdated: number;
  clientsIgnored: number;
  assignmentsAdded: number;
  staffSynced: number;
  authorizationsCreated: number;
  authorizationsUpdated: number;
  supervisionCreated: number;
  supervisionUpdated: number;
  skipped: { clientsUnmatched: number; authorizations: number; supervision: number };
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function upsertLink(
  tx: Tx,
  organizationId: number,
  entityType: "learner" | "authorization" | "supervision",
  airtableRecordId: string,
  values: { localId: string | null; ignored?: boolean; settings?: unknown },
  now: Date,
) {
  await tx.insert(airtableLinksTable).values({
    organizationId, entityType, airtableRecordId,
    localId: values.localId, ignored: values.ignored ?? false, settings: values.settings ?? null, lastSyncedAt: now,
  }).onConflictDoUpdate({
    target: [airtableLinksTable.organizationId, airtableLinksTable.entityType, airtableLinksTable.airtableRecordId],
    set: { localId: values.localId, ignored: values.ignored ?? false, settings: values.settings ?? null, lastSyncedAt: now, updatedAt: now },
  });
}

/**
 * Applies a plan in one transaction. Only adds or updates: it never deletes
 * Portia learners, authorizations, assignments or supervision entries, even if
 * the Airtable record is gone.
 */
export async function applySyncPlan(plan: SyncPlan, organizationId: number, actorUserId: string): Promise<SyncResult> {
  if (plan.conflicts.learnersLinkedTwice.length > 0) {
    throw new Error("A Portia learner is matched to more than one Airtable client.");
  }
  const result: SyncResult = {
    learnersCreated: 0, learnersUpdated: 0, clientsIgnored: 0, assignmentsAdded: 0, staffSynced: 0,
    authorizationsCreated: 0, authorizationsUpdated: 0, supervisionCreated: 0, supervisionUpdated: 0,
    skipped: { clientsUnmatched: 0, authorizations: 0, supervision: 0 },
  };
  const now = new Date();

  return db.transaction(async (tx) => {
    // ── Clients → learners ───────────────────────────────────────────────
    const learnerIdByClient = new Map<string, number>();
    for (const client of plan.clients) {
      const { resolution } = client;
      if (resolution.type === "unmatched") { result.skipped.clientsUnmatched += 1; continue; }
      if (resolution.type === "ignored") {
        await upsertLink(tx, organizationId, "learner", client.airtableId, { localId: null, ignored: true }, now);
        result.clientsIgnored += 1;
        continue;
      }
      const synced = {
        clientStatus: client.status,
        primaryPayer: client.payer,
        serviceStartDate: client.startDate,
        serviceSetting: client.serviceSetting,
        transportationNeeded: client.transportationNeeded,
        dietaryFormOnFile: client.dietaryFormOnFile,
        // Airtable is the source for these dates; keep Portia's if Airtable has none.
        ...(client.cmdeDate ? { cmdeDate: client.cmdeDate } : {}),
        ...(client.itpDate ? { itpEffectiveDate: client.itpDate } : {}),
      };
      let learnerId: number;
      if (resolution.type === "create") {
        const [created] = await tx.insert(clientsTable).values({
          organizationId, therapistId: actorUserId, name: resolution.name, ...synced,
        }).returning({ id: clientsTable.id });
        learnerId = created.id;
        result.learnersCreated += 1;
      } else {
        const [updated] = await tx.update(clientsTable).set(synced)
          .where(and(eq(clientsTable.id, resolution.learnerId), eq(clientsTable.organizationId, organizationId)))
          .returning({ id: clientsTable.id });
        if (!updated) { result.skipped.clientsUnmatched += 1; continue; }
        learnerId = updated.id;
        result.learnersUpdated += 1;
      }
      learnerIdByClient.set(client.airtableId, learnerId);
      await upsertLink(tx, organizationId, "learner", client.airtableId, { localId: String(learnerId) }, now);

      // Add missing BT assignments; never remove any.
      if (client.assignTherapistIds.length > 0) {
        const existing = await tx.select({ therapistId: learnerAssignmentsTable.therapistId })
          .from(learnerAssignmentsTable)
          .where(eq(learnerAssignmentsTable.learnerId, learnerId));
        const have = new Set(existing.map((row) => row.therapistId));
        for (const therapistId of client.assignTherapistIds.filter((id) => !have.has(id))) {
          await tx.insert(learnerAssignmentsTable).values({ learnerId, therapistId }).onConflictDoNothing();
          await tx.insert(learnerAssignmentAuditTable).values({
            organizationId, learnerId, actorUserId,
            eventType: "learner_bt_assignment_added",
            beforeState: { therapistId: null },
            afterState: { therapistId, source: "airtable_sync" },
          });
          result.assignmentsAdded += 1;
        }
      }
    }

    // ── Staff roster ─────────────────────────────────────────────────────
    for (const staff of plan.staff) {
      const values = {
        name: staff.name, email: staff.email, role: staff.role, status: staff.status, hireDate: staff.hireDate,
        backgroundStudyStatus: staff.backgroundStudyStatus, backgroundStudyDate: staff.backgroundStudyDate,
        cprExpiresOn: staff.cprExpiresOn, firstAidExpiresOn: staff.firstAidExpiresOn,
        annualTrainingHours: staff.annualTrainingHours == null ? null : String(staff.annualTrainingHours),
        providesObservationDirection: staff.providesObservationDirection, lastSyncedAt: now,
      };
      await tx.insert(staffRosterTable).values({ organizationId, airtableRecordId: staff.airtableId, ...values })
        .onConflictDoUpdate({
          target: [staffRosterTable.organizationId, staffRosterTable.airtableRecordId],
          set: { ...values, updatedAt: now },
        });
      result.staffSynced += 1;
    }

    // ── Authorizations ───────────────────────────────────────────────────
    for (const auth of plan.authorizations) {
      const learnerId = auth.clientId ? learnerIdByClient.get(auth.clientId) : undefined;
      if (auth.blocked || !learnerId || !auth.serviceCode) { result.skipped.authorizations += 1; continue; }
      const values = {
        startDate: auth.startDate!, endDate: auth.endDate!, serviceCode: auth.serviceCode,
        approvedUnits: Math.round(auth.unitsApproved!), payerReference: auth.authNumber,
        status: auth.status === "Expired" ? "archived" : "active",
      };
      const authorizationId = await maintainAuthorizationUsage(tx, [{ organizationId, learnerId }], async () => {
        if (auth.existingAuthorizationId) {
          const [updated] = await tx.update(serviceAuthorizationsTable).set({ ...values, learnerId, updatedAt: now })
            .where(and(
              eq(serviceAuthorizationsTable.id, auth.existingAuthorizationId),
              eq(serviceAuthorizationsTable.organizationId, organizationId),
            ))
            .returning({ id: serviceAuthorizationsTable.id });
          if (updated) { result.authorizationsUpdated += 1; return updated.id; }
        }
        const [created] = await tx.insert(serviceAuthorizationsTable)
          .values({ organizationId, learnerId, ...values })
          .returning({ id: serviceAuthorizationsTable.id });
        result.authorizationsCreated += 1;
        return created.id;
      });
      await upsertLink(tx, organizationId, "authorization", auth.airtableId, {
        localId: String(authorizationId), settings: { serviceCode: auth.serviceCode },
      }, now);
    }
    // Remember service codes chosen for authorizations that are still blocked
    // (e.g. client not matched yet), so the choice is not lost.
    for (const auth of plan.authorizations) {
      if (auth.serviceCode && auth.blocked === "client_not_matched") {
        await upsertLink(tx, organizationId, "authorization", auth.airtableId, {
          localId: auth.existingAuthorizationId ? String(auth.existingAuthorizationId) : null,
          settings: { serviceCode: auth.serviceCode },
        }, now);
      }
    }

    // ── Supervision log ──────────────────────────────────────────────────
    const readySupervision = plan.supervision.filter((entry) => entry.blocked == null);
    result.skipped.supervision = plan.supervision.length - readySupervision.length;
    const existingIds = readySupervision.map((entry) => entry.existingLogId).filter((id): id is number => id != null);
    const stillThere = new Set(existingIds.length === 0 ? [] : (await tx.select({ id: eidbiSupervisionLogsTable.id })
      .from(eidbiSupervisionLogsTable)
      .where(and(eq(eidbiSupervisionLogsTable.organizationId, organizationId), inArray(eidbiSupervisionLogsTable.id, existingIds))))
      .map((row) => row.id));
    for (const entry of readySupervision) {
      const values = {
        supervisorId: entry.supervisorUserId!, superviseeId: entry.superviseeUserId!,
        supervisionDate: entry.date!, durationMinutes: entry.minutes!, supervisionType: entry.type, notes: entry.notes,
      };
      let logId: number;
      if (entry.existingLogId && stillThere.has(entry.existingLogId)) {
        await tx.update(eidbiSupervisionLogsTable).set({ ...values, updatedAt: now })
          .where(and(eq(eidbiSupervisionLogsTable.id, entry.existingLogId), eq(eidbiSupervisionLogsTable.organizationId, organizationId)));
        logId = entry.existingLogId;
        result.supervisionUpdated += 1;
      } else {
        const [created] = await tx.insert(eidbiSupervisionLogsTable).values({ organizationId, ...values })
          .returning({ id: eidbiSupervisionLogsTable.id });
        logId = created.id;
        result.supervisionCreated += 1;
      }
      await upsertLink(tx, organizationId, "supervision", entry.airtableId, { localId: String(logId) }, now);
    }

    return result;
  });
}
