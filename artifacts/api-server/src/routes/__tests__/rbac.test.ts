/**
 * Tests for shared RBAC helpers in lib/rbac.ts.
 *
 * requireSuperAdmin has been removed — permanent deletion now uses a
 * DB-authoritative inline check in routes/team.ts (platformAdminsTable +
 * Clerk-synced email + active org_admin membership). Those checks are
 * covered by team.test.ts.
 *
 * This file covers the remaining pure helpers:
 *  - isPrivileged
 *  - isOrgAdmin
 *  - requireOrgAdmin middleware
 *  - requireTenantBcbaOrAdmin middleware
 */

import { vi, describe, it, expect } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

// rbac.ts imports db/clientsTable/learnerAssignmentsTable for canAccessLearner only.
vi.mock('@workspace/db', () => ({ db: {}, clientsTable: {}, learnerAssignmentsTable: {} }));

const { isPrivileged, isOrgAdmin, requireOrgAdmin, requireTenantBcbaOrAdmin } =
  await import('../../lib/rbac');

/** Build a fake Request with tenant.membership.role. */
function makeReqWithTenant(role: string): Request {
  return {
    tenant: { membership: { role }, organization: { id: 1 } },
  } as unknown as Request;
}

interface ResCapture { res: Response; next: NextFunction; capturedStatus: () => number | null; }
function makeResNext(): ResCapture {
  let capturedCode: number | null = null;
  const json = vi.fn();
  const res = {
    status: vi.fn((code: number) => { capturedCode = code; return { json }; }),
  } as unknown as Response;
  const next: NextFunction = vi.fn();
  return { res, next, capturedStatus: () => capturedCode };
}

// ─── isPrivileged ─────────────────────────────────────────────────────────────

describe('isPrivileged', () => {
  it('returns true for org_admin', () => expect(isPrivileged('org_admin')).toBe(true));
  it('returns true for legacy admin role', () => expect(isPrivileged('admin')).toBe(true));
  it('returns true for bcba', () => expect(isPrivileged('bcba')).toBe(true));
  it('returns false for rbt', () => expect(isPrivileged('rbt')).toBe(false));
  it('returns false for unknown role', () => expect(isPrivileged('unknown')).toBe(false));
});

// ─── isOrgAdmin ───────────────────────────────────────────────────────────────

describe('isOrgAdmin', () => {
  it('returns true for org_admin', () => expect(isOrgAdmin('org_admin')).toBe(true));
  it('returns true for legacy admin', () => expect(isOrgAdmin('admin')).toBe(true));
  it('returns false for bcba', () => expect(isOrgAdmin('bcba')).toBe(false));
  it('returns false for rbt', () => expect(isOrgAdmin('rbt')).toBe(false));
});

// ─── requireOrgAdmin ──────────────────────────────────────────────────────────

describe('requireOrgAdmin', () => {
  it('calls next() for org_admin tenant role', () => {
    const req = makeReqWithTenant('org_admin');
    const { res, next } = makeResNext();
    requireOrgAdmin(req, res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('returns 403 for bcba tenant role', () => {
    const req = makeReqWithTenant('bcba');
    const { res, next, capturedStatus } = makeResNext();
    requireOrgAdmin(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(capturedStatus()).toBe(403);
  });

  it('returns 401 when req.tenant is absent', () => {
    const req = {} as unknown as Request;
    const { res, next, capturedStatus } = makeResNext();
    requireOrgAdmin(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(capturedStatus()).toBe(401);
  });
});

// ─── requireTenantBcbaOrAdmin ─────────────────────────────────────────────────

describe('requireTenantBcbaOrAdmin', () => {
  it('calls next() for org_admin', () => {
    const { res, next } = makeResNext();
    requireTenantBcbaOrAdmin(makeReqWithTenant('org_admin'), res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('calls next() for bcba', () => {
    const { res, next } = makeResNext();
    requireTenantBcbaOrAdmin(makeReqWithTenant('bcba'), res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('returns 403 for rbt', () => {
    const { res, next, capturedStatus } = makeResNext();
    requireTenantBcbaOrAdmin(makeReqWithTenant('rbt'), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(capturedStatus()).toBe(403);
  });
});
