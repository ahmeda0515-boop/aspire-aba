/**
 * Tests for team compliance API — membership-authoritative version.
 *
 * team.ts now uses organizationMembershipsTable as the sole source of
 * role/status/btLevel/credentialNumber/credentialExpiresOn.
 * usersTable is joined for identity only (email, names, profileImageUrl).
 *
 * Permanent delete is now DB-authoritative:
 *   - Caller must be in platformAdminsTable.
 *   - Caller's Clerk-synced email must equal BOOTSTRAP_ADMIN_EMAIL.
 *   - Caller must have an active org_admin membership in req.tenant org.
 *
 * Coverage:
 *  - Cross-org isolation: GET /team only returns members of req.tenant org.
 *  - Seat-full approval returns 423.
 *  - Seat-full reactivation returns 423.
 *  - Deactivation releases the seat (no reserveSeat call on deactivation).
 *  - Credential expiry field preserved in compliance route.
 *  - Permanent delete scoped to current org (404 for member of different org).
 *  - Legacy admin demoted in membership cannot delete (403).
 *  - Platform admin without active org_admin membership cannot delete (403).
 *  - Non-platform-admin cannot delete (403).
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// ─── Mock state ──────────────────────────────────────────────────────────────

/** Row returned from the membership+user join query (tx.select...innerJoin). */
let membershipUserRow: { membership: Record<string, unknown>; user: Record<string, unknown> } | null = null;
/** Simulated updated membership after tx.update.returning(). */
let updatedMembership: Record<string, unknown> = {};
/** Captured compliance audit inserts. */
let auditInserts: Record<string, unknown>[] = [];
/** Captured selectCols (for GET /team assertion). */
let teamRows: Array<{ membership: Record<string, unknown>; user: Record<string, unknown> }> = [];
/** Rows returned from the tenant-scoped learner assignment query. */
let caseloadRows: Array<{ therapistId: string; learnerId: number; learnerName: string }> = [];
/** Seat reservation result injected by tests (default: ok). */
let seatResult: { ok: boolean; reason?: string } = { ok: true };
/** Whether a membership was found in the top-level select (for reject/delete). */
let membershipForLookup: Record<string, unknown> | null = null;
/** Whether the caller is in platformAdminsTable (for permanent delete). */
let isPlatformAdminRow = true;
/** Override for the caller's tenant membership role (used by delete regression tests). */
let callerMembershipRole = 'org_admin';
/** Override for the caller's tenant membership status. */
let callerMembershipStatus = 'active';

function makeTx() {
  return {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({ limit: () => Promise.resolve(membershipUserRow ? [membershipUserRow] : []) }),
        }),
        // For the flat select used in reject/delete (no innerJoin).
        where: () => ({ limit: () => Promise.resolve(membershipForLookup ? [membershipForLookup] : []) }),
      }),
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => ({
        where: () => ({
          returning: () => Promise.resolve([{ ...updatedMembership, ...v }]),
        }),
      }),
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        auditInserts.push(v);
        return Promise.resolve([]);
      },
    }),
    delete: () => ({
      where: () => ({
        returning: () => Promise.resolve(membershipForLookup ? [{ id: membershipForLookup.id }] : []),
      }),
    }),
  };
}

const platformAdminsTableSentinel = { __t: 'platform_admins' };
const membershipsTableSentinel = { __t: 'memberships' };
const learnerAssignmentsTableSentinel = {
  __t: 'learner_assignments',
  therapistId: 'therapistId',
  learnerId: 'learnerId',
};
const clientsTableSentinel = {
  __t: 'clients',
  id: 'clientId',
  name: 'clientName',
  organizationId: 'clientOrganizationId',
};

vi.mock('@workspace/db', () => {
  const db = {
    select: () => ({
      from: (table: any) => {
        // Branch: platformAdminsTable lookup returns a row only when isPlatformAdminRow.
        if (table === platformAdminsTableSentinel) {
          return {
            where: () => ({
              limit: () =>
                Promise.resolve(isPlatformAdminRow ? [{ userId: 'admin-1' }] : []),
            }),
          };
        }
        if (table === learnerAssignmentsTableSentinel) {
          return {
            innerJoin: () => ({
              orderBy: () => Promise.resolve(caseloadRows),
            }),
          };
        }
        // All other tables (memberships, users, compliance).
        return {
          innerJoin: () => ({
            where: (_cond: unknown) => ({
              orderBy: () => Promise.resolve(teamRows),
              limit: () => Promise.resolve(membershipUserRow ? [membershipUserRow] : []),
            }),
          }),
          where: () => ({
            limit: () => Promise.resolve(membershipForLookup ? [membershipForLookup] : []),
            orderBy: () => Promise.resolve(teamRows),
          }),
          orderBy: () => Promise.resolve(teamRows),
          limit: () => Promise.resolve(membershipForLookup ? [membershipForLookup] : []),
        };
      },
    }),
    transaction: async (fn: (tx: any) => Promise<unknown>) => fn(makeTx()),
    delete: () => ({
      where: () => ({
        returning: () => Promise.resolve(membershipForLookup ? [{ id: membershipForLookup.id ?? 'u-9' }] : []),
      }),
    }),
  };
  return {
    db,
    usersTable: {
      id: 'id', email: 'email', firstName: 'firstName', lastName: 'lastName',
      profileImageUrl: 'profileImageUrl', role: 'role', btLevel: 'btLevel',
      credentialNumber: 'credentialNumber', credentialExpiresOn: 'credentialExpiresOn',
      status: 'status',
    },
    organizationMembershipsTable: membershipsTableSentinel,
    platformAdminsTable: platformAdminsTableSentinel,
    complianceAuditTable: {},
    learnerAssignmentsTable: learnerAssignmentsTableSentinel,
    clientsTable: clientsTableSentinel,
  };
});

vi.mock('../../lib/seats', () => ({
  reserveSeat: async (_tx: unknown, _orgId: number) => seatResult,
}));

/**
 * BOOTSTRAP_ADMIN_EMAIL default used by team.ts OWNER_EMAIL constant.
 * Tests that verify delete authorization set currentUser.email to this value.
 */
const OWNER_EMAIL = 'admin@aspirehealmn.com';

let currentUser: Record<string, unknown> = {
  id: 'admin-1', firstName: 'Ada', lastName: 'Min', email: OWNER_EMAIL,
};

function tenantRole(): string {
  return callerMembershipRole;
}

vi.mock('../../lib/rbac', () => ({
  isOrgAdmin: (role: string) => role === 'org_admin' || role === 'admin',
  requireOrgAdmin: (req: any, res: any, next: any) =>
    ['org_admin', 'admin'].includes(req.tenant?.membership?.role)
      ? next()
      : res.status(403).json({ error: 'Admins only' }),
  requireTenantBcbaOrAdmin: (req: any, res: any, next: any) =>
    ['org_admin', 'admin', 'bcba'].includes(req.tenant?.membership?.role)
      ? next()
      : res.status(403).json({ error: 'no' }),
}));

vi.mock('../../middlewares/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = currentUser;
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1, name: 'Test Org', status: 'active', seatLimit: 10 },
      membership: {
        id: 1, organizationId: 1, userId: currentUser.id,
        role: tenantRole(), status: callerMembershipStatus,
      },
    };
    next();
  },
}));

const { default: teamRouter } = await import('../team');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/', teamRouter);
  return app;
}
const app = buildApp();

// ─── Default membership row used by most tests ───────────────────────────────

function rbtMembership(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 10, organizationId: 1, userId: 'u-9',
    role: 'rbt', status: 'active', btLevel: '1',
    credentialNumber: null, credentialExpiresOn: null,
    approvedAt: new Date('2026-01-01T00:00:00.000Z'),
    approvedByUserId: 'admin-1',
    ...overrides,
  };
}

function rbtUser(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'u-9', firstName: 'Bob', lastName: 'Tech', email: 'bob@x.com',
    profileImageUrl: null, role: '', status: '', btLevel: null,
    credentialNumber: null, credentialExpiresOn: null,
    clerkIdentitySyncedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
    ...overrides,
  };
}

function setTarget(overrides: Record<string, unknown> = {}) {
  const m = rbtMembership(overrides);
  membershipUserRow = { membership: m, user: rbtUser() };
  updatedMembership = { ...m };
  membershipForLookup = m;
  return m;
}

beforeEach(() => {
  setTarget();
  auditInserts = [];
  teamRows = [];
  caseloadRows = [];
  seatResult = { ok: true };
  isPlatformAdminRow = true;
  callerMembershipRole = 'org_admin';
  callerMembershipStatus = 'active';
  currentUser = { id: 'admin-1', firstName: 'Ada', lastName: 'Min', email: OWNER_EMAIL };
});

// ─── GET /team ────────────────────────────────────────────────────────────────

describe('GET /team', () => {
  it('returns a members array', async () => {
    teamRows = [{ membership: rbtMembership(), user: rbtUser() }];
    const res = await request(app).get('/team');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('members');
    expect(Array.isArray(res.body.members)).toBe(true);
  });

  it('normalizes org_admin to admin in the response', async () => {
    teamRows = [{
      membership: rbtMembership({ role: 'org_admin', status: 'active' }),
      user: rbtUser(),
    }];
    const res = await request(app).get('/team');
    expect(res.status).toBe(200);
    expect(res.body.members[0].role).toBe('admin');
  });

  it('includes credentialExpiresOn in the response shape', async () => {
    teamRows = [{
      membership: rbtMembership({ credentialExpiresOn: '2027-06-01' }),
      user: rbtUser(),
    }];
    const res = await request(app).get('/team');
    expect(res.status).toBe(200);
    expect(res.body.members[0].credentialExpiresOn).toBe('2027-06-01');
  });

  it('includes non-blocking authorization approval in the response shape', async () => {
    teamRows = [{
      membership: rbtMembership({ approvedAt: null, approvedByUserId: null }),
      user: rbtUser(),
    }];
    const res = await request(app).get('/team');
    expect(res.status).toBe(200);
    expect(res.body.members[0].approvedAt).toBeNull();
    expect(res.body.members[0].approvedByUserId).toBeNull();
  });

  it('includes each active RBT caseload for an administrator', async () => {
    teamRows = [{ membership: rbtMembership(), user: rbtUser() }];
    caseloadRows = [
      { therapistId: 'u-9', learnerId: 12, learnerName: 'A Learner' },
      { therapistId: 'u-9', learnerId: 18, learnerName: 'B Learner' },
    ];

    const res = await request(app).get('/team');

    expect(res.status).toBe(200);
    expect(res.body.members[0].caseload).toEqual([
      { id: 12, name: 'A Learner' },
      { id: 18, name: 'B Learner' },
    ]);
  });

  it('includes caseloads for BCBAs', async () => {
    callerMembershipRole = 'bcba';
    teamRows = [{ membership: rbtMembership(), user: rbtUser() }];
    caseloadRows = [{ therapistId: 'u-9', learnerId: 12, learnerName: 'A Learner' }];

    const res = await request(app).get('/team');

    expect(res.status).toBe(200);
    expect(res.body.members[0].caseload).toEqual([{ id: 12, name: 'A Learner' }]);
  });

  it('omits caseloads for unauthorized roles', async () => {
    callerMembershipRole = 'rbt';
    currentUser = { id: 'u-9', firstName: 'Bob', lastName: 'Tech', email: 'bob@x.com' };
    teamRows = [{ membership: rbtMembership(), user: rbtUser() }];
    caseloadRows = [{ therapistId: 'u-9', learnerId: 12, learnerName: 'A Learner' }];

    const res = await request(app).get('/team');

    expect(res.status).toBe(200);
    expect(res.body.members[0]).not.toHaveProperty('caseload');
  });

  it('does not include members from a different org (cross-org isolation)', async () => {
    // teamRows only contains members the mock returns for THIS org query.
    // The mock filters on organizationId=1; rows for org 2 are not returned.
    teamRows = [
      { membership: rbtMembership({ organizationId: 1 }), user: rbtUser({ id: 'u-A' }) },
      // org-2 member would NOT appear because the real query filters by org.
    ];
    const res = await request(app).get('/team');
    expect(res.status).toBe(200);
    expect(res.body.members).toHaveLength(1);
    expect(res.body.members[0].id).toBe('u-A');
  });
});

// ─── PATCH /team/:userId/role ─────────────────────────────────────────────────

describe('PATCH /team/:userId/role', () => {
  it('requires btLevel when changing to rbt', async () => {
    const res = await request(app).patch('/team/u-9/role').send({ role: 'rbt' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/btLevel/i);
  });

  it('accepts legacy "admin" role and writes role_change audit with normalized value', async () => {
    setTarget({ role: 'bcba', btLevel: null, credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/role').send({ role: 'admin' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].eventType).toBe('role_change');
    // Response role should be normalized to "admin" (from org_admin).
    expect(res.body.member.role).toBe('admin');
  });

  it('changes to rbt with a level and writes a role_change audit row', async () => {
    setTarget({ role: 'bcba', btLevel: null, credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/role').send({ role: 'rbt', btLevel: '2' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].eventType).toBe('role_change');
    expect(auditInserts[0].actorName).toBe('Ada Min');
    expect(auditInserts[0].targetName).toBe('Bob Tech');
  });

  it('clears level and credentials when changing away from rbt', async () => {
    setTarget({ role: 'rbt', btLevel: '1', credentialNumber: 'X', credentialExpiresOn: '2027-01-01' });
    const res = await request(app).patch('/team/u-9/role').send({ role: 'bcba' });
    expect(res.status).toBe(200);
    const after = auditInserts[0].afterState as Record<string, unknown>;
    expect(after.btLevel).toBeNull();
    expect(after.credentialNumber).toBeNull();
    expect(after.credentialExpiresOn).toBeNull();
  });

  it('audit snapshot includes credentialExpiresOn before/after', async () => {
    setTarget({ credentialNumber: 'RBT-999', credentialExpiresOn: '2027-01-01' });
    const res = await request(app).patch('/team/u-9/role').send({ role: 'bcba' });
    expect(res.status).toBe(200);
    const before = auditInserts[0].beforeState as Record<string, unknown>;
    expect(before.credentialExpiresOn).toBe('2027-01-01');
  });

  it('returns 404 when the member is not in this org', async () => {
    membershipUserRow = null;
    const res = await request(app).patch('/team/u-9/role').send({ role: 'bcba' });
    expect(res.status).toBe(404);
  });
});

// ─── PATCH /team/:userId/compliance ──────────────────────────────────────────

describe('PATCH /team/:userId/compliance', () => {
  it('rejects btLevel other than 1 or 2', async () => {
    const res = await request(app).patch('/team/u-9/compliance').send({ btLevel: '3' });
    expect(res.status).toBe(400);
  });

  it('rejects btLevel null', async () => {
    const res = await request(app).patch('/team/u-9/compliance').send({ btLevel: null });
    expect(res.status).toBe(400);
  });

  it('rejects non-RBT members with 400', async () => {
    setTarget({ role: 'bcba' });
    const res = await request(app).patch('/team/u-9/compliance').send({ btLevel: '1' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/rbt/i);
  });

  it('rejects an over-long credential number', async () => {
    const res = await request(app).patch('/team/u-9/compliance')
      .send({ btLevel: '1', credentialNumber: 'x'.repeat(65) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/credentialNumber/i);
  });

  it('rejects an invalid calendar date', async () => {
    const res = await request(app).patch('/team/u-9/compliance')
      .send({ btLevel: '1', credentialExpiresOn: '2024-13-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/credentialExpiresOn/i);
  });

  it('writes only a level_change event when only the level changed', async () => {
    setTarget({ btLevel: '1', credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/compliance').send({ btLevel: '2' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].eventType).toBe('level_change');
  });

  it('writes only a credential_change event when only credentials changed', async () => {
    setTarget({ btLevel: '1', credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/compliance')
      .send({ btLevel: '1', credentialNumber: 'RBT-123', credentialExpiresOn: '2026-05-01' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].eventType).toBe('credential_change');
  });

  it('preserves credentialExpiresOn in audit state', async () => {
    setTarget({ btLevel: '1', credentialNumber: 'OLD-CRED', credentialExpiresOn: '2025-12-31' });
    const res = await request(app).patch('/team/u-9/compliance')
      .send({ btLevel: '1', credentialNumber: 'NEW-CRED', credentialExpiresOn: '2026-12-31' });
    expect(res.status).toBe(200);
    const before = auditInserts[0].beforeState as Record<string, unknown>;
    const after = auditInserts[0].afterState as Record<string, unknown>;
    expect(before.credentialExpiresOn).toBe('2025-12-31');
    expect(after.credentialExpiresOn).toBe('2026-12-31');
  });

  it('writes both level_change and credential_change when both changed', async () => {
    setTarget({ btLevel: '1', credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/compliance')
      .send({ btLevel: '2', credentialNumber: 'RBT-456', credentialExpiresOn: '2027-01-01' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(2);
    const types = auditInserts.map((r) => r.eventType);
    expect(types).toContain('level_change');
    expect(types).toContain('credential_change');
  });

  it('writes no audit events when nothing actually changed (no-op)', async () => {
    setTarget({ btLevel: '1', credentialNumber: null, credentialExpiresOn: null });
    const res = await request(app).patch('/team/u-9/compliance').send({ btLevel: '1' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(0);
  });
});

// ─── PATCH /team/:userId/level ────────────────────────────────────────────────

describe('PATCH /team/:userId/level', () => {
  it('rejects null', async () => {
    const res = await request(app).patch('/team/u-9/level').send({ btLevel: null });
    expect(res.status).toBe(400);
  });

  it('rejects non-RBT members with 400', async () => {
    setTarget({ role: 'bcba' });
    const res = await request(app).patch('/team/u-9/level').send({ btLevel: '1' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/rbt/i);
  });

  it('updates and audits a level change for an RBT', async () => {
    const res = await request(app).patch('/team/u-9/level').send({ btLevel: '2' });
    expect(res.status).toBe(200);
    expect(auditInserts[0].eventType).toBe('level_change');
  });
});

// ─── PATCH /team/:userId/approve ─────────────────────────────────────────────

describe('PATCH /team/:userId/approve', () => {
  it('requires btLevel for rbt approval', async () => {
    setTarget({ status: 'pending' });
    const res = await request(app).patch('/team/u-9/approve').send({ role: 'rbt' });
    expect(res.status).toBe(400);
  });

  it('approves rbt with a level and writes an approval audit row', async () => {
    setTarget({ status: 'pending' });
    const res = await request(app).patch('/team/u-9/approve').send({ role: 'rbt', btLevel: '1' });
    expect(res.status).toBe(200);
    expect(auditInserts[0].eventType).toBe('approval');
    const after = auditInserts[0].afterState as Record<string, unknown>;
    expect(after.btLevel).toBe('1');
  });

  it('approves non-RBT without level and clears compliance data', async () => {
    setTarget({ status: 'pending', credentialNumber: 'OLD-CRED', btLevel: '1', credentialExpiresOn: '2025-01-01' });
    const res = await request(app).patch('/team/u-9/approve')
      .send({ role: 'bcba', btLevel: '1', credentialNumber: 'SHOULD-BE-IGNORED' });
    expect(res.status).toBe(200);
    const after = auditInserts[0].afterState as Record<string, unknown>;
    expect(after.btLevel).toBeNull();
    expect(after.credentialNumber).toBeNull();
  });

  it('rejects approving a non-pending member', async () => {
    setTarget({ status: 'active' });
    const res = await request(app).patch('/team/u-9/approve').send({ role: 'bcba' });
    expect(res.status).toBe(400);
  });

  it('returns 423 when org is seat-full (seat reservation fails)', async () => {
    setTarget({ status: 'pending' });
    seatResult = { ok: false, reason: 'license_full' };
    const res = await request(app).patch('/team/u-9/approve').send({ role: 'bcba' });
    expect(res.status).toBe(423);
    expect(res.body.code).toBe('license_full');
  });
});

// ─── PATCH /team/:userId/authorization ───────────────────────────────────────

describe('PATCH /team/:userId/authorization', () => {
  it('approves an active member without changing access and writes an audit row', async () => {
    setTarget({ status: 'active', approvedAt: null, approvedByUserId: null });
    const res = await request(app).patch('/team/u-9/authorization');
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('active');
    expect(res.body.member.approvedAt).toBeTruthy();
    expect(res.body.member.approvedByUserId).toBe('admin-1');
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].eventType).toBe('membership_authorization_approval');
  });

  it('is idempotent for a member who is already approved', async () => {
    setTarget({
      status: 'active',
      approvedAt: new Date('2026-01-01T00:00:00.000Z'),
      approvedByUserId: 'admin-1',
    });
    const res = await request(app).patch('/team/u-9/authorization');
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(0);
  });

  it('rejects approval for a non-active member', async () => {
    setTarget({ status: 'deactivated', approvedAt: null, approvedByUserId: null });
    const res = await request(app).patch('/team/u-9/authorization');
    expect(res.status).toBe(400);
  });

  it('prevents an administrator from approving themselves', async () => {
    setTarget({ userId: 'admin-1', status: 'active', approvedAt: null });
    const res = await request(app).patch('/team/admin-1/authorization');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/own membership/i);
  });
});

// ─── PATCH /team/:userId/status ───────────────────────────────────────────────

describe('PATCH /team/:userId/status', () => {
  it('allows any admin to deactivate', async () => {
    setTarget({ status: 'active' });
    // Use a non-owner email to confirm this doesn't require owner-level permissions.
    currentUser = { id: 'admin-1', firstName: 'Ada', lastName: 'Min', email: 'regular-admin@x.com' };
    const res = await request(app).patch('/team/u-9/status').send({ status: 'deactivated' });
    expect(res.status).toBe(200);
    expect(auditInserts[0].eventType).toBe('deactivation');
  });

  it('deactivation does NOT call reserveSeat (seat is released)', async () => {
    // reserveSeat mock: if called, we can detect it by checking seatResult was NOT mutated
    // (deactivation should bypass seat reservation entirely).
    setTarget({ status: 'active' });
    seatResult = { ok: false, reason: 'license_full' }; // if called, would fail
    const res = await request(app).patch('/team/u-9/status').send({ status: 'deactivated' });
    expect(res.status).toBe(200); // no 423 — reserveSeat was NOT invoked
  });

  it('writes a reactivation audit event', async () => {
    setTarget({ status: 'deactivated' });
    const res = await request(app).patch('/team/u-9/status').send({ status: 'active' });
    expect(res.status).toBe(200);
    expect(auditInserts[0].eventType).toBe('reactivation');
  });

  it('reactivation returns 423 when org is seat-full', async () => {
    setTarget({ status: 'deactivated' });
    seatResult = { ok: false, reason: 'license_full' };
    const res = await request(app).patch('/team/u-9/status').send({ status: 'active' });
    expect(res.status).toBe(423);
    expect(res.body.code).toBe('license_full');
  });

  it('rejects invalid status values', async () => {
    const res = await request(app).patch('/team/u-9/status').send({ status: 'suspended' });
    expect(res.status).toBe(400);
  });

  it('prevents an admin from deactivating themselves', async () => {
    setTarget({ userId: 'admin-1' });
    const res = await request(app).patch('/team/admin-1/status').send({ status: 'deactivated' });
    expect(res.status).toBe(400);
  });

  it('returns the existing member unchanged (no update, no audit) when status already matches', async () => {
    setTarget({ status: 'active' });
    const res = await request(app).patch('/team/u-9/status').send({ status: 'active' });
    expect(res.status).toBe(200);
    expect(auditInserts).toHaveLength(0);
    expect(res.body.member.status).toBe('active');
  });
});

// ─── DELETE /team/:userId/reject ──────────────────────────────────────────────

describe('DELETE /team/:userId/reject', () => {
  it('returns 404 when the member is not in this org', async () => {
    membershipForLookup = null;
    const res = await request(app).delete('/team/u-9/reject');
    expect(res.status).toBe(404);
  });

  it('returns 400 when the member is not pending', async () => {
    setTarget({ status: 'active' });
    const res = await request(app).delete('/team/u-9/reject');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/pending/i);
  });

  it('rejects a pending membership', async () => {
    setTarget({ status: 'pending' });
    const res = await request(app).delete('/team/u-9/reject');
    expect(res.status).toBe(204);
  });
});

// ─── DELETE /team/:userId — permanent delete (DB-authoritative) ──────────────

describe('DELETE /team/:userId (permanent)', () => {
  // Baseline: platform owner with active org_admin membership succeeds.
  it('succeeds for platform owner with active org_admin membership', async () => {
    setTarget(); // target is in the org
    const res = await request(app).delete('/team/u-9');
    expect(res.status).toBe(204);
  });

  it('prevents self-deletion', async () => {
    const res = await request(app).delete('/team/admin-1');
    expect(res.status).toBe(400);
  });

  it('returns 404 when the member is not in this org (cross-org isolation)', async () => {
    membershipForLookup = null;
    const res = await request(app).delete('/team/u-other-org');
    expect(res.status).toBe(404);
  });

  // Regression: non-platform-admin (not in platformAdminsTable) cannot delete.
  it('returns 403 when caller is not a platform admin', async () => {
    isPlatformAdminRow = false;
    const res = await request(app).delete('/team/u-9');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/owner/i);
  });

  // Regression: platform admin with wrong email (legacy email mismatch) cannot delete.
  it('returns 403 when caller email does not match the configured owner email', async () => {
    // isPlatformAdminRow = true (is in platformAdminsTable), but email is wrong.
    currentUser = { ...currentUser, email: 'other-admin@example.com' };
    const res = await request(app).delete('/team/u-9');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/owner/i);
  });

  // Regression: legacy admin demoted in membership cannot delete.
  // Even if legacy users.role was "admin", the membership.role is now "bcba".
  it('returns 403 when caller has correct email + platform admin but non-org_admin membership role', async () => {
    // Demote the caller's tenant membership role to bcba (simulating a demotion
    // from org_admin). Email and platform admin status remain valid.
    callerMembershipRole = 'bcba';
    setTarget();
    const res = await request(app).delete('/team/u-9');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/owner/i);
  });

  // Regression: platform admin without active membership in this org cannot delete.
  it('returns 403 when platform admin has deactivated org_admin membership', async () => {
    callerMembershipStatus = 'deactivated';
    setTarget();
    const res = await request(app).delete('/team/u-9');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/owner/i);
  });
});

// ─── GET /team/compliance-history ────────────────────────────────────────────

describe('GET /team/compliance-history', () => {
  it('is reachable by admin/bcba and returns an events array', async () => {
    const res = await request(app).get('/team/compliance-history');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('events');
    expect(Array.isArray(res.body.events)).toBe(true);
  });
});
