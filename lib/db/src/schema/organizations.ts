import { sql } from "drizzle-orm";
import {
  pgTable,
  serial,
  integer,
  text,
  varchar,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
  boolean,
  check,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";

/**
 * Application-owned tenant organizations.
 *
 * The application database — not Clerk — is authoritative for tenancy,
 * seat licensing, and organization status. Clerk remains the identity
 * provider only.
 *
 * status: 'active' | 'suspended' | 'archived'
 *   - active:    normal operation; members may sign in and use clinical routes.
 *   - suspended: platform-administrator paused; all clinical requests are rejected.
 *   - archived:  historical organization; records remain but all access is revoked.
 *
 * seatLimit: maximum number of *active* memberships permitted at once.
 *   Pending invitations and pending/deactivated members do NOT consume seats.
 */
export const organizationsTable = pgTable(
  "organizations",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    // status: active | suspended | archived
    status: varchar("status").notNull().default("active"),
    // Maximum concurrent active memberships. Enforced atomically in app code.
    seatLimit: integer("seat_limit").notNull().default(1),
    // Explicit platform-admin classification required before destructive sample
    // cleanup is allowed. Real organizations default to false.
    isSample: boolean("is_sample").notNull().default(false),
    // Durable lifecycle guard. Invitation provisioning and seat reservation
    // fail closed while deletion is in progress.
    deletionStartedAt: timestamp("deletion_started_at", { withTimezone: true }),
    // Archive is non-destructive. The in-progress marker prevents new access
    // while Clerk invitations are reconciled outside the database transaction.
    archiveStartedAt: timestamp("archive_started_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedByUserId: varchar("archived_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("organizations_status_idx").on(t.status)],
);

export const insertOrganizationSchema = createInsertSchema(organizationsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertOrganization = z.infer<typeof insertOrganizationSchema>;
export type Organization = typeof organizationsTable.$inferSelect;

/**
 * Application-owned organization memberships.
 *
 * This table is authoritative for a user's tenant role, member status, and
 * compliance for a given organization. New authorization logic must trust this
 * table — never the legacy `users.role` / `users.status` columns, which are
 * retained only for non-destructive migration.
 *
 * Business rule: one organization per end user (no org switching). Enforced by
 * a unique index on userId.
 *
 * role: 'org_admin' | 'bcba' | 'rbt'  (tenant roles — NOT platform authority)
 * status: 'active' | 'pending' | 'deactivated'
 *   Only 'active' memberships consume a seat.
 */
export const organizationMembershipsTable = pgTable(
  "organization_memberships",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    // tenant role: org_admin | bcba | rbt
    role: varchar("role").notNull().default("rbt"),
    // status: active | pending | deactivated
    status: varchar("status").notNull().default("pending"),
    // btLevel: '1' | '2' | null — only relevant for rbt role
    btLevel: varchar("bt_level"),
    credentialNumber: varchar("credential_number"),
    // credentialExpiresOn: calendar date the credential expires (YYYY-MM-DD).
    // Membership is authoritative for RBT compliance; backfilled from users.
    credentialExpiresOn: varchar("credential_expires_on"),
    // Non-blocking organization-admin confirmation. Access is still governed by
    // status; newly accepted invitees remain active while awaiting this badge.
    approvedAt: timestamp("approved_at", { withTimezone: true }).defaultNow(),
    approvedByUserId: varchar("approved_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // One organization per end user (no multi-org switching).
    uniqueIndex("organization_memberships_user_unique").on(t.userId),
    index("organization_memberships_org_idx").on(t.organizationId),
    // Fast active-seat counting per organization.
    index("organization_memberships_org_status_idx").on(
      t.organizationId,
      t.status,
    ),
  ],
);

export const insertOrganizationMembershipSchema = createInsertSchema(
  organizationMembershipsTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertOrganizationMembership = z.infer<
  typeof insertOrganizationMembershipSchema
>;
export type OrganizationMembership =
  typeof organizationMembershipsTable.$inferSelect;

/**
 * First-administrator (and future member) invitations.
 *
 * We use Clerk's *individual-user* invitation email flow (NOT Clerk
 * Organizations). This table stores only invitation *metadata* and sanitized
 * failure information — never invitation URLs/tokens or other secrets.
 *
 * The authoritative binding of a Clerk identity to a membership happens
 * server-side on acceptance/JIT reconciliation: we refetch the authenticated
 * Clerk user, match a verified normalized email plus the Clerk invitation
 * status, and only then transactionally create the intended membership.
 *
 * status: 'provisioning' | 'pending' | 'revoking' | 'accepted' | 'expired' | 'revoked' | 'failed'
 *   - provisioning: durable guard while the Clerk invitation is being created.
 *   - pending:  Clerk invitation created and email sent.
 *   - revoking:  Clerk invitation exists but compensation could not confirm revocation.
 *   - accepted: reconciled to an active membership.
 *   - expired:  Clerk invitation expired.
 *   - revoked:  superseded by a resend, or explicitly revoked.
 *   - failed:   Clerk create failed; failureReason holds a sanitized message.
 */
export const organizationInvitationsTable = pgTable(
  "organization_invitations",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    // Normalized (trimmed + lowercased) email the invitation was sent to.
    email: varchar("email").notNull(),
    // Intended tenant role once accepted (org_admin for first admin, bcba, rbt).
    role: varchar("role").notNull().default("org_admin"),
    // For RBT invitations: intended BT level ('1' or '2') to apply on acceptance.
    intendedBtLevel: varchar("intended_bt_level"),
    // status: provisioning | pending | revoking | accepted | expired | revoked | failed
    status: varchar("status").notNull().default("pending"),
    // Clerk's invitation id (metadata only — not a secret). Nullable while a
    // create is in flight or after a failed create.
    clerkInvitationId: varchar("clerk_invitation_id"),
    // Sanitized failure message (never raw errors, tokens, or PII beyond email).
    failureReason: text("failure_reason"),
    // User id of the platform admin who created/last acted on the invitation.
    invitedByUserId: varchar("invited_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    // The membership created when this invitation was accepted (if any).
    acceptedMembershipId: integer("accepted_membership_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      "organization_invitations_status_chk",
      sql`${t.status} IN ('provisioning','pending','revoking','accepted','expired','revoked','failed')`,
    ),
    index("organization_invitations_org_idx").on(t.organizationId),
    index("organization_invitations_email_idx").on(t.email),
    index("organization_invitations_status_idx").on(t.status),
    uniqueIndex("organization_invitations_clerk_id_unique").on(
      t.clerkInvitationId,
    ),
  ],
);

export const insertOrganizationInvitationSchema = createInsertSchema(
  organizationInvitationsTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertOrganizationInvitation = z.infer<
  typeof insertOrganizationInvitationSchema
>;
export type OrganizationInvitation =
  typeof organizationInvitationsTable.$inferSelect;

/**
 * Platform administrators.
 *
 * Platform authority is deliberately SEPARATE from tenant roles. A row here
 * grants access to /platform/organizations routes only. It confers NO clinical
 * access to any organization — clinical access requires a separate active
 * membership.
 */
export const platformAdminsTable = pgTable(
  "platform_admins",
  {
    userId: varchar("user_id")
      .primaryKey()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    // Email snapshot at grant time (metadata; the DB row is authoritative).
    email: varchar("email"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export type PlatformAdmin = typeof platformAdminsTable.$inferSelect;

/**
 * A private licensing workspace can be assigned to one designated user for one
 * organization. It does not grant a tenant membership, platform-wide authority,
 * or access to clinical records.
 */
export const organizationLicensingAdministratorsTable = pgTable(
  "organization_licensing_administrators",
  {
    organizationId: integer("organization_id")
      .primaryKey()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    assignedByUserId: varchar("assigned_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // A user has one private licensing workspace at a time.
    uniqueIndex("organization_licensing_administrators_user_unique").on(t.userId),
    index("organization_licensing_administrators_user_idx").on(t.userId),
  ],
);

export type OrganizationLicensingAdministrator =
  typeof organizationLicensingAdministratorsTable.$inferSelect;

/**
 * Append-only organization / license administration audit history.
 *
 * Records platform-level administration actions (organization created,
 * status changed, seat limit changed, invitation created/resent/failed,
 * invitation accepted). Immutable: there is no update/delete API. Never store
 * learner/clinical data or invitation secrets here.
 *
 * eventType examples:
 *   organization_created | organization_status_changed | seat_limit_changed |
 *   invitation_created | invitation_resent | invitation_failed |
 *   invitation_accepted | invitation_expired
 */
export const organizationAuditTable = pgTable(
  "organization_audit",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").references(
      () => organizationsTable.id,
      { onDelete: "set null" },
    ),
    // Display-name snapshot so history stays readable if the org is renamed.
    organizationName: text("organization_name"),
    actorUserId: varchar("actor_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name").notNull(),
    eventType: text("event_type").notNull(),
    beforeState: jsonb("before_state"),
    afterState: jsonb("after_state"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("organization_audit_org_idx").on(t.organizationId),
    index("organization_audit_created_at_idx").on(t.createdAt),
  ],
);

export const insertOrganizationAuditSchema = createInsertSchema(
  organizationAuditTable,
).omit({ id: true, createdAt: true });
export type InsertOrganizationAudit = z.infer<
  typeof insertOrganizationAuditSchema
>;
export type OrganizationAudit = typeof organizationAuditTable.$inferSelect;

/**
 * Fixed id of the default Aspire organization seeded by the migration.
 * All pre-existing tenant records are backfilled to this organization.
 */
export const DEFAULT_ORGANIZATION_ID = 1 as const;

// Tenant/platform role + status constants (application-authoritative).
export const ORG_ROLES = ["org_admin", "bcba", "rbt"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const ORG_MEMBER_STATUSES = ["active", "pending", "deactivated"] as const;
export type OrgMemberStatus = (typeof ORG_MEMBER_STATUSES)[number];

export const ORG_STATUSES = ["active", "suspended", "archived"] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];

export const INVITATION_STATUSES = [
  "pending",
  "accepted",
  "expired",
  "revoked",
  "failed",
] as const;
export type InvitationLifecycleStatus = (typeof INVITATION_STATUSES)[number];

// A sentinel to guard against silently trusting a full seat allocation.
export const sqlDefaultSeatLimit = sql`1`;
