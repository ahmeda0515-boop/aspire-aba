import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  usersTable,
  organizationMembershipsTable,
  platformAdminsTable,
  complianceAuditTable,
  learnerAssignmentsTable,
  clientsTable,
} from "@workspace/db";
import {
  requireOrgAdmin,
  requireTenantBcbaOrAdmin,
  isOrgAdmin,
} from "../lib/rbac";
import { fetchClerkIdentity, requireAuth, requireTenant } from "../middlewares/requireAuth";
import { reserveSeat } from "../lib/seats";
import {
  clerkIdentityNeedsRefresh,
  findClerkUserIdByUserId,
  findUserById,
  syncLocalUserIdentity,
} from "../lib/userIdentityRepository";

/**
 * DB-authoritative configured-owner email.
 * Sourced from the environment variable used by requireAuth to provision
 * the platform admin on first sign-in; falls back to the production default.
 * Never read from the HTTP request.
 */
const OWNER_EMAIL =
  (process.env["BOOTSTRAP_ADMIN_EMAIL"] ?? "admin@aspirehealmn.com")
    .trim()
    .toLowerCase();

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

// ─── Types & helpers ─────────────────────────────────────────────────────────

type MembershipRow = typeof organizationMembershipsTable.$inferSelect;
type UserRow = typeof usersTable.$inferSelect;

/**
 * API member shape returned to callers.
 *
 * We normalize org_admin → admin for API compatibility so existing web/mobile
 * clients that send/display "admin" continue to work. The DB is always
 * authoritative with "org_admin"; callers may send either "admin" or "org_admin"
 * as input (normalised below).
 *
 * Contract:
 *   id            — users.id (Clerk subject)
 *   role          — "admin" | "bcba" | "rbt"  (normalized from org_admin→admin)
 *   status        — "active" | "pending" | "deactivated"
 *   btLevel       — "1" | "2" | null
 *   credentialNumber — string | null
 *   credentialExpiresOn — YYYY-MM-DD | null
 *   approvedAt     — ISO timestamp | null (non-blocking admin confirmation)
 *   approvedByUserId — approving admin's user id | null
 *   membershipId  — organization_memberships.id
 *   email, firstName, lastName, profileImageUrl — identity from users table
 */
interface MemberPayload {
  id: string;
  membershipId: number;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  role: string;
  status: string;
  btLevel: string | null;
  credentialNumber: string | null;
  credentialExpiresOn: string | null;
  approvedAt: Date | null;
  approvedByUserId: string | null;
  caseload?: Array<{ id: number; name: string }>;
}

/** Map internal org_admin role to external "admin" for API compatibility. */
function toApiRole(role: string): string {
  return role === "org_admin" ? "admin" : role;
}

/**
 * Normalize incoming API role: callers may send "admin" (legacy) or
 * "org_admin" (new); "bcba" and "rbt" pass through unchanged.
 */
function normalizeInputRole(
  raw: string,
): "org_admin" | "bcba" | "rbt" | null {
  if (raw === "admin" || raw === "org_admin") return "org_admin";
  if (raw === "bcba") return "bcba";
  if (raw === "rbt") return "rbt";
  return null;
}

/** Compose membership + user fields into the API member payload. */
function toMember(m: MembershipRow, u: UserRow): MemberPayload {
  return {
    id: u.id,
    membershipId: m.id,
    email: u.email ?? null,
    firstName: u.firstName ?? null,
    lastName: u.lastName ?? null,
    profileImageUrl: u.profileImageUrl ?? null,
    role: toApiRole(m.role),
    status: m.status,
    btLevel: m.btLevel ?? null,
    credentialNumber: m.credentialNumber ?? null,
    credentialExpiresOn: m.credentialExpiresOn ?? null,
    approvedAt: m.approvedAt ?? null,
    approvedByUserId: m.approvedByUserId ?? null,
  };
}

/** Readable display name for audit snapshots. Never empty. */
function displayName(u: { firstName: string | null; lastName: string | null; email: string | null; id: string }): string {
  const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return name || u.email || u.id;
}

/** Validate YYYY-MM-DD calendar date string. */
function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map((n) => parseInt(n, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const CREDENTIAL_MAX = 64;

function parseCredentialNumber(
  raw: unknown,
): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "credentialNumber must be a string or null" };
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (trimmed.length > CREDENTIAL_MAX) {
    return { ok: false, error: `credentialNumber must be at most ${CREDENTIAL_MAX} characters` };
  }
  return { ok: true, value: trimmed };
}

function parseCredentialExpiresOn(
  raw: unknown,
): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "credentialExpiresOn must be a YYYY-MM-DD string or null" };
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!isValidCalendarDate(trimmed)) {
    return { ok: false, error: "credentialExpiresOn must be a valid YYYY-MM-DD date" };
  }
  return { ok: true, value: trimmed };
}

/** Input roles for the team API (accepts both "admin" legacy and "org_admin"). */
const INPUT_ROLES = ["admin", "org_admin", "bcba", "rbt"] as const;

// ─── GET /team ───────────────────────────────────────────────────────────────

/**
 * List all members of the current organization.
 * Admins see all statuses; regular members see active only.
 * Scoped strictly to req.tenant.organization.id — other orgs are never visible.
 */
router.get("/team", async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  const callerIsAdmin = isOrgAdmin(req.tenant!.membership.role);
  const callerCanViewCaseloads =
    callerIsAdmin || req.tenant!.membership.role === "bcba";

  // Join memberships → users, filtered to this org.
  const rows = await db
    .select({
      membership: organizationMembershipsTable,
      user: {
        id: usersTable.id,
        email: usersTable.email,
        firstName: usersTable.firstName,
        lastName: usersTable.lastName,
        profileImageUrl: usersTable.profileImageUrl,
        clerkIdentitySyncedAt: usersTable.clerkIdentitySyncedAt,
      },
    })
    .from(organizationMembershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(
      callerIsAdmin
        ? eq(organizationMembershipsTable.organizationId, orgId)
        : and(
            eq(organizationMembershipsTable.organizationId, orgId),
            eq(organizationMembershipsTable.status, "active"),
          ),
    )
    .orderBy(usersTable.firstName, usersTable.id);

  // Repair incomplete migrated identities and periodically refresh complete
  // profiles. Tenant scoping is established by the membership query above;
  // failures leave the existing row unchanged.
  await Promise.all(rows.map(async (row) => {
    if (!clerkIdentityNeedsRefresh(row.user)) return;
    const clerkUserId = await findClerkUserIdByUserId(row.user.id);
    if (!clerkUserId) return;
    const identity = await fetchClerkIdentity(clerkUserId);
    if (!identity?.email || !identity.emailVerified) return;
    const stored = await findUserById(row.user.id);
    if (!stored) return;
    const updated = await syncLocalUserIdentity(stored, {
      email: identity.email.trim().toLowerCase(),
      firstName: identity.firstName,
      lastName: identity.lastName,
      profileImageUrl: identity.profileImageUrl,
    });
    row.user.email = updated.email;
    row.user.firstName = updated.firstName;
    row.user.lastName = updated.lastName;
    row.user.profileImageUrl = updated.profileImageUrl;
    row.user.clerkIdentitySyncedAt = updated.clerkIdentitySyncedAt;
  }));

  const members: MemberPayload[] = rows.map((r) =>
    toMember(r.membership, { ...r.user, role: "", status: "", btLevel: null, credentialNumber: null, credentialExpiresOn: null, createdAt: new Date(), updatedAt: new Date() }),
  );

  if (callerCanViewCaseloads) {
    const assignments = await db
      .select({
        therapistId: learnerAssignmentsTable.therapistId,
        learnerId: clientsTable.id,
        learnerName: clientsTable.name,
      })
      .from(learnerAssignmentsTable)
      .innerJoin(
        clientsTable,
        and(
          eq(clientsTable.id, learnerAssignmentsTable.learnerId),
          eq(clientsTable.organizationId, orgId),
        ),
      )
      .orderBy(clientsTable.name, clientsTable.id);

    const caseloads = new Map<string, Array<{ id: number; name: string }>>();
    for (const assignment of assignments) {
      const caseload = caseloads.get(assignment.therapistId) ?? [];
      caseload.push({ id: assignment.learnerId, name: assignment.learnerName });
      caseloads.set(assignment.therapistId, caseload);
    }
    for (const member of members) {
      if (member.role === "rbt" && member.status === "active") {
        member.caseload = caseloads.get(member.id) ?? [];
      }
    }
  }

  res.json({ members });
});

// ─── Compliance history ───────────────────────────────────────────────────────

router.get("/team/compliance-history", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  const rows = await db
    .select({
      id: complianceAuditTable.id,
      actorUserId: complianceAuditTable.actorUserId,
      actorName: complianceAuditTable.actorName,
      targetUserId: complianceAuditTable.targetUserId,
      targetName: complianceAuditTable.targetName,
      eventType: complianceAuditTable.eventType,
      beforeState: complianceAuditTable.beforeState,
      afterState: complianceAuditTable.afterState,
      createdAt: complianceAuditTable.createdAt,
    })
    .from(complianceAuditTable)
    .where(eq(complianceAuditTable.organizationId, orgId))
    .orderBy(desc(complianceAuditTable.createdAt), desc(complianceAuditTable.id));

  res.json({ events: rows });
});

// ─── Role change (org admin only) ────────────────────────────────────────────

router.patch("/team/:userId/role", requireOrgAdmin, async (req, res): Promise<void> => {
  const { role: rawRole, btLevel } = req.body as { role?: string; btLevel?: string | null };
  if (!rawRole || !INPUT_ROLES.includes(rawRole as (typeof INPUT_ROLES)[number])) {
    res.status(400).json({ error: `role must be one of: ${INPUT_ROLES.join(", ")}` });
    return;
  }
  const dbRole = normalizeInputRole(rawRole)!;

  let nextLevel: string | null;
  if (dbRole === "rbt") {
    if (btLevel !== "1" && btLevel !== "2") {
      res.status(400).json({ error: "Changing role to rbt requires btLevel '1' or '2'" });
      return;
    }
    nextLevel = btLevel;
  } else {
    nextLevel = null;
  }

  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  try {
    const result = await db.transaction(async (tx) => {
      // Resolve membership + user identity for this org.
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!row) return { code: 404 as const };

      const prevRole = row.membership.role;
      const prevLevel = row.membership.btLevel;
      const prevCredNum = row.membership.credentialNumber;
      const prevCredExp = row.membership.credentialExpiresOn;

      // For non-RBT: clear all compliance fields.
      const setFields: Partial<typeof organizationMembershipsTable.$inferInsert> = {
        role: dbRole,
        btLevel: nextLevel,
      };
      if (dbRole !== "rbt") {
        setFields.credentialNumber = null;
        setFields.credentialExpiresOn = null;
      }

      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set(setFields)
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      await tx.insert(complianceAuditTable).values({
        organizationId: orgId,
        actorUserId: req.dbUser.id,
        actorName: displayName(req.dbUser),
        targetUserId,
        targetName: displayName(row.user),
        eventType: "role_change",
        beforeState: {
          role: toApiRole(prevRole),
          btLevel: prevLevel ?? null,
          credentialNumber: prevCredNum ?? null,
          credentialExpiresOn: prevCredExp ?? null,
        },
        afterState: {
          role: toApiRole(updated.role),
          btLevel: updated.btLevel ?? null,
          credentialNumber: updated.credentialNumber ?? null,
          credentialExpiresOn: updated.credentialExpiresOn ?? null,
        },
      });

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) { res.status(404).json({ error: "Member not found in this organization" }); return; }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to update role" });
  }
});

// ─── Compliance / credential update ──────────────────────────────────────────

router.patch("/team/:userId/compliance", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { btLevel } = req.body as { btLevel?: unknown };
  if (btLevel !== "1" && btLevel !== "2") {
    res.status(400).json({ error: "btLevel must be '1' or '2'" });
    return;
  }

  const credNum = parseCredentialNumber((req.body as Record<string, unknown>).credentialNumber);
  if (!credNum.ok) { res.status(400).json({ error: credNum.error }); return; }
  const credExp = parseCredentialExpiresOn((req.body as Record<string, unknown>).credentialExpiresOn);
  if (!credExp.ok) { res.status(400).json({ error: credExp.error }); return; }

  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  try {
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!row) return { code: 404 as const };
      if (row.membership.role !== "rbt") {
        return { code: 400 as const, msg: "Compliance data can only be set on rbt members" };
      }

      const setFields: Partial<typeof organizationMembershipsTable.$inferInsert> = { btLevel };
      if (credNum.value !== undefined) setFields.credentialNumber = credNum.value;
      if (credExp.value !== undefined) setFields.credentialExpiresOn = credExp.value;

      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set(setFields)
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      const actorUserId = req.dbUser.id;
      const actorName = displayName(req.dbUser);
      const targetName = displayName(row.user);

      if (btLevel !== row.membership.btLevel) {
        await tx.insert(complianceAuditTable).values({
          organizationId: orgId,
          actorUserId,
          actorName,
          targetUserId,
          targetName,
          eventType: "level_change",
          beforeState: { btLevel: row.membership.btLevel ?? null },
          afterState: { btLevel: updated.btLevel ?? null },
        });
      }

      const newCredNum = credNum.value !== undefined ? credNum.value : row.membership.credentialNumber;
      const newCredExp = credExp.value !== undefined ? credExp.value : row.membership.credentialExpiresOn;
      const credChanged =
        (newCredNum ?? null) !== (row.membership.credentialNumber ?? null) ||
        (newCredExp ?? null) !== (row.membership.credentialExpiresOn ?? null);

      if (credChanged) {
        await tx.insert(complianceAuditTable).values({
          organizationId: orgId,
          actorUserId,
          actorName,
          targetUserId,
          targetName,
          eventType: "credential_change",
          beforeState: {
            credentialNumber: row.membership.credentialNumber ?? null,
            credentialExpiresOn: row.membership.credentialExpiresOn ?? null,
          },
          afterState: {
            credentialNumber: updated.credentialNumber ?? null,
            credentialExpiresOn: updated.credentialExpiresOn ?? null,
          },
        });
      }

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) { res.status(404).json({ error: "Member not found in this organization" }); return; }
    if (result.code === 400) { res.status(400).json({ error: result.msg }); return; }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to update compliance data" });
  }
});

// ─── Level update ─────────────────────────────────────────────────────────────

router.patch("/team/:userId/level", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { btLevel } = req.body as { btLevel?: unknown };
  if (btLevel !== "1" && btLevel !== "2") {
    res.status(400).json({ error: "btLevel must be '1' or '2'" });
    return;
  }

  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  try {
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!row) return { code: 404 as const };
      if (row.membership.role !== "rbt") return { code: 400 as const };

      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set({ btLevel })
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      await tx.insert(complianceAuditTable).values({
        organizationId: orgId,
        actorUserId: req.dbUser.id,
        actorName: displayName(req.dbUser),
        targetUserId,
        targetName: displayName(row.user),
        eventType: "level_change",
        beforeState: { btLevel: row.membership.btLevel ?? null },
        afterState: { btLevel: updated.btLevel ?? null },
      });

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) { res.status(404).json({ error: "Member not found in this organization" }); return; }
    if (result.code === 400) { res.status(400).json({ error: "Level can only be set on rbt members" }); return; }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to update level" });
  }
});

// ─── Approve (org admin only) ─────────────────────────────────────────────────

/**
 * Approve a pending membership, setting role/status/compliance and reserving a
 * seat atomically. Approval transitions status pending → active; reserveSeat
 * enforces the seat limit inside the same transaction.
 */
router.patch("/team/:userId/approve", requireOrgAdmin, async (req, res): Promise<void> => {
  const { role: rawRole, btLevel } = req.body as { role?: string; btLevel?: string | null };
  if (!rawRole || !INPUT_ROLES.includes(rawRole as (typeof INPUT_ROLES)[number])) {
    res.status(400).json({ error: `role must be one of: ${INPUT_ROLES.join(", ")}` });
    return;
  }
  const dbRole = normalizeInputRole(rawRole)!;

  let nextLevel: string | null;
  if (dbRole === "rbt") {
    if (btLevel !== "1" && btLevel !== "2") {
      res.status(400).json({ error: "Approving an rbt requires btLevel '1' or '2'" });
      return;
    }
    nextLevel = btLevel;
  } else {
    nextLevel = null;
  }

  const credNum = dbRole === "rbt"
    ? parseCredentialNumber((req.body as Record<string, unknown>).credentialNumber)
    : { ok: true as const, value: null as null | undefined };
  if (!credNum.ok) { res.status(400).json({ error: credNum.error }); return; }

  const credExp = dbRole === "rbt"
    ? parseCredentialExpiresOn((req.body as Record<string, unknown>).credentialExpiresOn)
    : { ok: true as const, value: null as null | undefined };
  if (!credExp.ok) { res.status(400).json({ error: credExp.error }); return; }

  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  try {
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!row) return { code: 404 as const };
      if (row.membership.status !== "pending") return { code: 400 as const };

      // Approval activates the membership — must reserve a seat first.
      const seat = await reserveSeat(tx, orgId);
      if (!seat.ok) {
        return {
          code:
            seat.reason === "license_full"
              ? (423 as const)
              : seat.reason === "organization_deleting"
                ? (409 as const)
                : (404 as const),
          reason: seat.reason,
        };
      }

      const setFields: Partial<typeof organizationMembershipsTable.$inferInsert> = {
        status: "active",
        role: dbRole,
        btLevel: nextLevel,
        credentialNumber: credNum.value ?? null,
        credentialExpiresOn: credExp.value ?? null,
      };

      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set(setFields)
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      await tx.insert(complianceAuditTable).values({
        organizationId: orgId,
        actorUserId: req.dbUser.id,
        actorName: displayName(req.dbUser),
        targetUserId,
        targetName: displayName(row.user),
        eventType: "approval",
        beforeState: {
          status: row.membership.status,
          role: toApiRole(row.membership.role),
          btLevel: row.membership.btLevel ?? null,
          credentialNumber: row.membership.credentialNumber ?? null,
          credentialExpiresOn: row.membership.credentialExpiresOn ?? null,
        },
        afterState: {
          status: updated.status,
          role: toApiRole(updated.role),
          btLevel: updated.btLevel ?? null,
          credentialNumber: updated.credentialNumber ?? null,
          credentialExpiresOn: updated.credentialExpiresOn ?? null,
        },
      });

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) { res.status(404).json({ error: "Member not found in this organization" }); return; }
    if (result.code === 400) { res.status(400).json({ error: "Only pending memberships can be approved." }); return; }
    if (result.code === 423) { res.status(423).json({ error: "Organization has no available seats.", code: "license_full" }); return; }
    if (result.code === 409) { res.status(409).json({ error: "Organization deletion is in progress.", code: "organization_deleting" }); return; }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to approve member" });
  }
});

// ─── Confirm authorization (org admin only) ──────────────────────────────────

/**
 * Add a non-blocking administrator confirmation to an active membership.
 * Invitation acceptance continues to grant access immediately; this action only
 * records the confirmation badge and immutable audit event.
 */
router.patch("/team/:userId/authorization", requireOrgAdmin, async (req, res): Promise<void> => {
  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  if (targetUserId === req.dbUser.id) {
    res.status(400).json({ error: "An administrator cannot approve their own membership." });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!row) return { code: 404 as const };
      if (row.membership.status !== "active") return { code: 400 as const };
      if (row.membership.approvedAt) {
        return { code: 200 as const, member: toMember(row.membership, row.user) };
      }

      const approvedAt = new Date();
      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set({
          approvedAt,
          approvedByUserId: req.dbUser.id,
        })
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      await tx.insert(complianceAuditTable).values({
        organizationId: orgId,
        actorUserId: req.dbUser.id,
        actorName: displayName(req.dbUser),
        targetUserId,
        targetName: displayName(row.user),
        eventType: "membership_authorization_approval",
        beforeState: {
          approvedAt: null,
          approvedByUserId: null,
          status: row.membership.status,
        },
        afterState: {
          approvedAt: updated.approvedAt,
          approvedByUserId: updated.approvedByUserId,
          status: updated.status,
        },
      });

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) {
      res.status(404).json({ error: "Member not found in this organization" });
      return;
    }
    if (result.code === 400) {
      res.status(400).json({ error: "Only active memberships can be approved." });
      return;
    }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to approve member authorization" });
  }
});

// ─── Reject pending (org admin only) ─────────────────────────────────────────

router.delete("/team/:userId/reject", requireOrgAdmin, async (req, res): Promise<void> => {
  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  const [membership] = await db
    .select()
    .from(organizationMembershipsTable)
    .where(
      and(
        eq(organizationMembershipsTable.userId, targetUserId),
        eq(organizationMembershipsTable.organizationId, orgId),
      ),
    )
    .limit(1);

  if (!membership) { res.status(404).json({ error: "Member not found in this organization" }); return; }
  if (membership.status !== "pending") {
    res.status(400).json({ error: "Only pending memberships can be rejected." }); return;
  }

  await db
    .delete(organizationMembershipsTable)
    .where(eq(organizationMembershipsTable.id, membership.id));
  res.status(204).send();
});

// ─── Status: deactivate / reactivate ─────────────────────────────────────────

/**
 * Deactivation releases the seat (active → deactivated).
 * Reactivation reserves a seat atomically (deactivated → active), subject to
 * the seat limit.
 */
router.patch("/team/:userId/status", requireOrgAdmin, async (req, res): Promise<void> => {
  const { status } = req.body as { status?: string };
  if (status !== "active" && status !== "deactivated") {
    res.status(400).json({ error: "status must be 'active' or 'deactivated'" });
    return;
  }
  const targetUserId = req.params.userId as string;
  if (targetUserId === req.dbUser.id) {
    res.status(400).json({ error: "You cannot deactivate your own account." });
    return;
  }

  const orgId = req.tenant!.organization.id;

  try {
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: organizationMembershipsTable, user: usersTable })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
        .where(
          and(
            eq(organizationMembershipsTable.userId, targetUserId),
            eq(organizationMembershipsTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!row) return { code: 404 as const };

      // No-op: status already matches — return unchanged without audit.
      if (row.membership.status === status) {
        return { code: 200 as const, member: toMember(row.membership, row.user) };
      }

      // Reactivation requires a seat.
      if (status === "active") {
        const seat = await reserveSeat(tx, orgId);
        if (!seat.ok) {
          return {
            code:
              seat.reason === "license_full"
                ? (423 as const)
                : seat.reason === "organization_deleting"
                  ? (409 as const)
                  : (404 as const),
            reason: seat.reason,
          };
        }
      }

      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set({ status })
        .where(eq(organizationMembershipsTable.id, row.membership.id))
        .returning();

      await tx.insert(complianceAuditTable).values({
        organizationId: orgId,
        actorUserId: req.dbUser.id,
        actorName: displayName(req.dbUser),
        targetUserId,
        targetName: displayName(row.user),
        eventType: status === "deactivated" ? "deactivation" : "reactivation",
        beforeState: { status: row.membership.status },
        afterState: { status: updated.status },
      });

      return { code: 200 as const, member: toMember(updated, row.user) };
    });

    if (result.code === 404) { res.status(404).json({ error: "Member not found in this organization" }); return; }
    if (result.code === 423) { res.status(423).json({ error: "Organization has no available seats.", code: "license_full" }); return; }
    if (result.code === 409) { res.status(409).json({ error: "Organization deletion is in progress.", code: "organization_deleting" }); return; }
    res.json({ member: result.member });
  } catch {
    res.status(500).json({ error: "Failed to update status" });
  }
});

// ─── Permanent delete (platform owner + active org_admin only) ───────────────

/**
 * Permanently removes the user AND their membership in the current org.
 *
 * Authorization is DB-authoritative — no legacy role/status is trusted:
 *   1. The caller must be in platformAdminsTable (platform authority).
 *   2. The caller's Clerk-synced email must equal OWNER_EMAIL (product policy:
 *      only the configured clinic owner may delete; sourced from env, never
 *      from the request).
 *   3. The caller must hold an ACTIVE org_admin membership in req.tenant.org
 *      (tenant authority). A platform admin without an active org_admin seat
 *      in this org cannot delete members here.
 *
 * Scoped to req.tenant.organization — cannot delete a member of a different
 * org even with a known userId.
 */
router.delete("/team/:userId", async (req, res): Promise<void> => {
  const targetUserId = req.params.userId as string;
  const orgId = req.tenant!.organization.id;

  // ── DB-authoritative authorization ──────────────────────────────────────────

  // 1. Platform admin check (platformAdminsTable is authoritative).
  const [platformRow] = await db
    .select({ userId: platformAdminsTable.userId })
    .from(platformAdminsTable)
    .where(eq(platformAdminsTable.userId, req.dbUser.id))
    .limit(1);

  if (!platformRow) {
    res.status(403).json({ error: "Only the clinic owner can perform this action." });
    return;
  }

  // 2. Configured-owner email check (Clerk-synced email in users table).
  //    req.dbUser.email was set by requireAuth from Clerk — never from the client.
  const callerEmail = (req.dbUser.email ?? "").trim().toLowerCase();
  if (callerEmail !== OWNER_EMAIL) {
    res.status(403).json({ error: "Only the clinic owner can perform this action." });
    return;
  }

  // 3. Active org_admin membership in this org (tenant authority).
  //    req.tenant.membership is already resolved by requireTenant, but we re-check
  //    the exact org and status from the live row to catch concurrent changes.
  const callerMembership = req.tenant!.membership;
  if (
    callerMembership.organizationId !== orgId ||
    callerMembership.role !== "org_admin" ||
    callerMembership.status !== "active"
  ) {
    res.status(403).json({ error: "Only the clinic owner can perform this action." });
    return;
  }

  // ── Self-delete guard ────────────────────────────────────────────────────────
  if (targetUserId === req.dbUser.id) {
    res.status(400).json({ error: "You cannot remove your own account." });
    return;
  }

  // ── Org-scoped target check ──────────────────────────────────────────────────
  const [membership] = await db
    .select({ id: organizationMembershipsTable.id })
    .from(organizationMembershipsTable)
    .where(
      and(
        eq(organizationMembershipsTable.userId, targetUserId),
        eq(organizationMembershipsTable.organizationId, orgId),
      ),
    )
    .limit(1);

  if (!membership) {
    res.status(404).json({ error: "Member not found in this organization" }); return;
  }

  const [deleted] = await db
    .delete(usersTable)
    .where(eq(usersTable.id, targetUserId))
    .returning({ id: usersTable.id });

  if (!deleted) { res.status(404).json({ error: "User not found" }); return; }
  res.status(204).send();
});

export default router;
