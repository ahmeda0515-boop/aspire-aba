import { and, eq } from "drizzle-orm";
import { type Request, type Response, type NextFunction } from "express";
import { db, clientsTable, learnerAssignmentsTable } from "@workspace/db";

/**
 * True if a role grants privileged (full clinical) access.
 *
 * Accepts both the authoritative tenant roles (org_admin, bcba) and, for
 * backward compatibility during migration, the legacy users.role values
 * (admin, bcba). Prefer passing req.tenant.membership.role.
 */
export function isPrivileged(role: string): boolean {
  return role === "org_admin" || role === "admin" || role === "bcba";
}

/** True if a tenant role is an organization administrator. */
export function isOrgAdmin(role: string): boolean {
  return role === "org_admin" || role === "admin";
}

/**
 * Middleware: require an organization administrator (tenant role).
 * requireTenant must run before this so req.tenant is populated.
 */
export function requireOrgAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.tenant) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!isOrgAdmin(req.tenant.membership.role)) {
    res.status(403).json({ error: "Organization administrators only" });
    return;
  }
  next();
}

/**
 * Middleware: require BCBA or organization administrator (tenant role).
 * requireTenant must run before this so req.tenant is populated.
 */
export function requireTenantBcbaOrAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.tenant) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!isPrivileged(req.tenant.membership.role)) {
    res.status(403).json({ error: "BCBAs and organization administrators only" });
    return;
  }
  next();
}

/**
 * Middleware: only allow admins.
 * requireAuth must be in the middleware chain before this.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.dbUser) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (req.dbUser.role !== "admin") { res.status(403).json({ error: "Admins only" }); return; }
  next();
}

/**
 * Middleware: allow admin + bcba, block rbt.
 * requireAuth must be in the middleware chain before this.
 */
export function requireBcbaOrAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.dbUser) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!isPrivileged(req.dbUser.role)) { res.status(403).json({ error: "BCBAs and admins only" }); return; }
  next();
}

/**
 * Check whether the current user can access a given learner.
 * Admin/BCBA: yes for any learner in the system.
 * RBT: only if they appear in learner_assignments for that learner.
 */
export async function canAccessLearner(req: Request, learnerId: number): Promise<boolean> {
  if (!req.dbUser || !req.tenant) return false;

  const orgId = req.tenant.organization.id;
  const role = req.tenant.membership.role;

  // First the direct-object tenant check: the learner must belong to the caller's
  // organization regardless of role.
  const [inOrg] = await db.select({ id: clientsTable.id }).from(clientsTable)
    .where(and(eq(clientsTable.id, learnerId), eq(clientsTable.organizationId, orgId)));
  if (!inOrg) return false;

  if (isPrivileged(role)) {
    return true;
  }

  // RBT: must additionally be assigned to the learner.
  const [row] = await db.select({ learnerId: learnerAssignmentsTable.learnerId })
    .from(learnerAssignmentsTable)
    .where(and(
      eq(learnerAssignmentsTable.learnerId, learnerId),
      eq(learnerAssignmentsTable.therapistId, req.dbUser.id),
    ));
  return !!row;
}
