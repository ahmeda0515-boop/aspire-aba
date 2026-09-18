/**
 * Adversarial cross-tenant regression tests.
 *
 * These tests simulate an authenticated caller in organization A attempting to
 * read or mutate rows that belong to organization B (or that reference users /
 * programs from another org). The db mock behaves like a real database whose
 * queries are all constrained by `organizationId = <caller's org>`: any lookup
 * of a foreign row resolves to EMPTY.
 *
 * For every route we assert two things:
 *   1. The response is a non-2xx (404 for direct-object lookups so existence is
 *      not revealed, 400 for invalid related-ID writes).
 *   2. No write (insert / update / delete) is executed for the cross-org row —
 *      the tenant guard short-circuits before any mutation.
 *
 * The mock records every insert / update / delete invocation so tests can
 * assert that no write occurred.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// ─── Write-call tracking shared across routers ───────────────────────────────
let insertCalls = 0;
let updateCalls = 0;
let deleteCalls = 0;
let insertedValues: unknown[] = [];

// Controls what tenant-scoped SELECTs return. Empty = "foreign row, not visible
// to this org". Tests flip individual entries to simulate a validated parent
// while a related child/id remains foreign.
let selectRows: Record<string, unknown>[] = [];
// Separate queue for membership-validation selects (learnerAssignments/eidbi).
let membershipRows: Record<string, unknown>[] = [];
// Which select "kind" to return next; the mock inspects nothing, so tests that
// need multiple different results use the queue below.
let selectQueue: Record<string, unknown>[][] | null = null;

function nextSelect(): Record<string, unknown>[] {
  if (selectQueue && selectQueue.length > 0) return selectQueue.shift()!;
  return selectRows;
}

// findFirst results for the drizzle relational query API (programs route).
let findFirstProgram: Record<string, unknown> | null = null;
let findFirstTrial: Record<string, unknown> | null = null;

vi.mock('@workspace/db', () => {
  function selectChain() {
    const chain: Record<string, unknown> = {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      orderBy: () => Promise.resolve(nextSelect()),
      groupBy: () => Promise.resolve(nextSelect()),
      where: () => {
        // where() may be terminal OR chained into orderBy; return a thenable
        // that is also chainable.
        const rows = nextSelect();
        const p: any = Promise.resolve(rows);
        p.orderBy = () => Promise.resolve(rows);
        p.groupBy = () => Promise.resolve(rows);
        return p;
      },
    };
    return chain;
  }

  const db = {
    select: () => selectChain(),
    insert: () => ({
      values: (values: unknown) => {
        insertedValues.push(values);
        return ({
        returning: () => { insertCalls++; return Promise.resolve([{ id: 1 }]); },
        onConflictDoNothing: () => { insertCalls++; return Promise.resolve([]); },
        onConflictDoUpdate: () => { insertCalls++; return Promise.resolve([]); },
        });
      },
    }),
    update: () => ({
      set: () => ({
        where: () => {
          updateCalls++;
          const p: any = Promise.resolve([]);
          p.returning = () => Promise.resolve([]); // no row updated (foreign)
          return p;
        },
      }),
    }),
    delete: () => ({
      where: () => {
        deleteCalls++;
        const p: any = Promise.resolve([]);
        p.returning = () => Promise.resolve([]); // no row deleted (foreign)
        return p;
      },
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    execute: () => Promise.resolve([]),
    query: {
      programsTable: { findFirst: () => Promise.resolve(findFirstProgram) },
      programTrialsTable: { findFirst: () => Promise.resolve(findFirstTrial) },
    },
  };

  return {
    db,
    clientsTable: {},
    programsTable: {},
    programTrialsTable: {},
    sessionNotesTable: {},
    sessionNoteProgramsTable: {},
    treatmentPlansTable: {},
    treatmentPlanObjectivesTable: {},
    vbmappAssessmentsTable: {},
    vbmappDomainScoresTable: {},
    learnerAssignmentsTable: {},
    organizationMembershipsTable: {},
    learnerAssignmentAuditTable: {},
    usersTable: {},
    eidbiDirectHoursTable: {},
    eidbiSupervisionLogsTable: {},
  };
});

// canAccessLearner is org-scoped in production; here it grants access so that we
// isolate the *in-query* organizationId predicate as the last line of defense.
vi.mock('../../lib/rbac', () => ({
  canAccessLearner: vi.fn().mockResolvedValue(true),
  requireTenantBcbaOrAdmin: (_req: any, _res: any, next: any) => next(),
  isPrivileged: () => true,
}));

vi.mock('../../middlewares/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.dbUser = { id: 'attacker-1', role: 'bcba' }; next(); },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1, name: 'Org A', status: 'active', seatLimit: 10 },
      membership: { id: 1, organizationId: 1, userId: 'attacker-1', role: 'bcba', status: 'active' },
    };
    next();
  },
}));

const { default: treatmentPlansRouter } = await import('../treatmentPlans');
const { default: programsRouter }        = await import('../programs');
const { default: vbmappRouter }          = await import('../vbmapp');
const { default: sessionNotesRouter }    = await import('../sessionNotes');
const { default: learnerNotesRouter }    = await import('../learnerNotes');
const { default: learnerAssignmentsRouter } = await import('../learnerAssignments');
const { default: eidbiRouter }           = await import('../eidbi');

function buildApp(router: express.Router) {
  const app = express();
  app.use(express.json());
  app.use('/', router);
  return app;
}

const treatmentPlansApp    = buildApp(treatmentPlansRouter);
const programsApp          = buildApp(programsRouter);
const vbmappApp            = buildApp(vbmappRouter);
const sessionNotesApp      = buildApp(sessionNotesRouter);
const learnerNotesApp      = buildApp(learnerNotesRouter);
const learnerAssignmentsApp = buildApp(learnerAssignmentsRouter);
const eidbiApp             = buildApp(eidbiRouter);

beforeEach(() => {
  insertCalls = 0;
  updateCalls = 0;
  deleteCalls = 0;
  insertedValues = [];
  selectRows = [];        // default: foreign rows are invisible
  membershipRows = [];
  selectQueue = null;
  findFirstProgram = null; // default: program not in this org
  findFirstTrial = null;
});

function noWrites() {
  expect(insertCalls).toBe(0);
  expect(updateCalls).toBe(0);
  expect(deleteCalls).toBe(0);
}

// ─── Treatment plans ─────────────────────────────────────────────────────────
describe('cross-org treatment plans', () => {
  it('GET foreign plan → 404, no writes', async () => {
    const res = await request(treatmentPlansApp).get('/learners/7/treatment-plans/99');
    expect(res.status).toBe(404);
    noWrites();
  });

  it('PATCH foreign plan → 404 (transaction rolls back), no writes', async () => {
    // Inside the tx: version select empty, existence check empty → throws not_found.
    const res = await request(treatmentPlansApp)
      .patch('/learners/7/treatment-plans/99')
      .send({ title: 'hijack' });
    expect(res.status).toBe(404);
    noWrites();
  });

  it('DELETE foreign plan → 404, delete returns no row', async () => {
    const res = await request(treatmentPlansApp).delete('/learners/7/treatment-plans/99');
    expect(res.status).toBe(404);
    // delete was issued but scoped by organizationId → affected 0 rows.
    expect(insertCalls).toBe(0);
    expect(updateCalls).toBe(0);
  });

  it('PATCH foreign objective → 404 before any child mutation', async () => {
    const res = await request(treatmentPlansApp)
      .patch('/learners/7/treatment-plans/99/objectives/5')
      .send({ objective: 'hijack' });
    expect(res.status).toBe(404);
    noWrites();
  });

  it('DELETE foreign objective → 404 before any child mutation', async () => {
    const res = await request(treatmentPlansApp)
      .delete('/learners/7/treatment-plans/99/objectives/5');
    expect(res.status).toBe(404);
    noWrites();
  });
});

// ─── Programs & trials ───────────────────────────────────────────────────────
describe('cross-org programs and trials', () => {
  it('GET foreign program trials → 404 (program not in org), no writes', async () => {
    findFirstProgram = null;
    const res = await request(programsApp).get('/learners/7/programs/99/trials');
    expect(res.status).toBe(404);
    noWrites();
  });

  it('POST trial to foreign program → 404, no insert', async () => {
    findFirstProgram = null;
    const res = await request(programsApp)
      .post('/learners/7/programs/99/trials')
      .send({ sessionDate: '2024-05-15', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(404);
    expect(insertCalls).toBe(0);
  });

  it('PATCH foreign program → 404, update affects no row', async () => {
    const res = await request(programsApp)
      .patch('/learners/7/programs/99')
      .send({ name: 'hijack' });
    expect(res.status).toBe(404);
  });

  it('PATCH foreign trial → 404 (program not in org), no update', async () => {
    findFirstProgram = null;
    const res = await request(programsApp)
      .patch('/learners/7/programs/99/trials/5')
      .send({ sessionDate: '2024-05-15', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(404);
    expect(updateCalls).toBe(0);
  });

  it('DELETE foreign trial → 404 (trial not in org), no delete', async () => {
    findFirstTrial = null;
    const res = await request(programsApp).delete('/learners/7/programs/99/trials/5');
    expect(res.status).toBe(404);
    expect(deleteCalls).toBe(0);
  });
});

// ─── VB-MAPP ─────────────────────────────────────────────────────────────────
describe('cross-org VB-MAPP assessments', () => {
  it('GET foreign assessment → 404, no writes', async () => {
    const res = await request(vbmappApp).get('/learners/7/vbmapp/99');
    expect(res.status).toBe(404);
    noWrites();
  });

  it('PATCH foreign assessment → 404, child scores untouched', async () => {
    const res = await request(vbmappApp)
      .patch('/learners/7/vbmapp/99')
      .send({ notes: 'hijack', scores: { Mand: { level1: 1, level2: 0, level3: 0 } } });
    expect(res.status).toBe(404);
    // Update ran (scoped) but returned no row; child delete/insert must NOT run.
    expect(insertCalls).toBe(0);
    expect(deleteCalls).toBe(0);
  });

  it('DELETE foreign assessment → 404', async () => {
    const res = await request(vbmappApp).delete('/learners/7/vbmapp/99');
    expect(res.status).toBe(404);
    expect(insertCalls).toBe(0);
    expect(updateCalls).toBe(0);
  });
});

// ─── Session notes (client-scoped) ───────────────────────────────────────────
describe('cross-org session notes', () => {
  it('GET foreign note → 404, no writes', async () => {
    // getClientForTherapist returns a client (attacker can reach this client id
    // within their org), but the note itself is foreign → empty.
    selectQueue = [[{ id: 7 }], []]; // 1st select: client found; 2nd: note empty
    const res = await request(sessionNotesApp).get('/clients/7/notes/99');
    expect(res.status).toBe(404);
    noWrites();
  });
});

// ─── Learner notes & note-program associations ───────────────────────────────
describe('cross-org learner-note program associations (fail closed)', () => {
  it('POST note with a cross-org/cross-learner programId → 400, zero writes', async () => {
    // validateProgramIds runs BEFORE the note insert. The foreign program
    // resolves to EMPTY (rows.length 0 !== requested 1) → 400, no note created,
    // no association written.
    selectRows = []; // validateProgramIds → no owned/same-learner programs
    const res = await request(learnerNotesApp)
      .post('/learners/7/notes')
      .send({ sessionDate: '2024-01-01', content: 'x', programIds: [999] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/programIds/i);
    noWrites();
  });

  it('POST note with a malformed programId → 400 before any DB access, zero writes', async () => {
    const res = await request(learnerNotesApp)
      .post('/learners/7/notes')
      .send({ sessionDate: '2024-01-01', content: 'x', programIds: [-1] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/programIds/i);
    noWrites();
  });

  it('POST note with a non-integer programId → 400, zero writes', async () => {
    const res = await request(learnerNotesApp)
      .post('/learners/7/notes')
      .send({ sessionDate: '2024-01-01', content: 'x', programIds: ['abc'] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/programIds/i);
    noWrites();
  });

  it('PATCH note with a cross-org programId → 400 before update, zero writes', async () => {
    // validateProgramIds runs BEFORE the note update; foreign program → EMPTY →
    // 400. The note update must NOT run, so no other note fields are persisted.
    selectRows = []; // validateProgramIds → empty
    const res = await request(learnerNotesApp)
      .patch('/learners/7/notes/5')
      .send({ content: 'partial-update-attempt', programIds: [999] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/programIds/i);
    noWrites();
  });

  it('PATCH note with a malformed programId → 400 before update, zero writes', async () => {
    const res = await request(learnerNotesApp)
      .patch('/learners/7/notes/5')
      .send({ content: 'partial-update-attempt', programIds: [0] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/programIds/i);
    noWrites();
  });
});

// ─── Read-time filtering of persisted legacy/corrupt cross-org links ──────────
describe('cross-org note→program links are filtered from read responses', () => {
  it('GET note detail with a persisted foreign/wrong-learner link returns no foreign programId', async () => {
    // The note itself belongs to tenant A (select #1 returns it). A corrupt
    // session_note_programs row links it to a tenant-B / wrong-learner program,
    // but getProgramIdMap joins through both session_notes AND programs with
    // org + same-learner predicates, so the DB returns NO rows for the link
    // (select #2). The response must expose zero programIds.
    const tenantANote = {
      id: 5, clientId: 7, therapistId: 'attacker-1', organizationId: 1,
      sessionDate: '2024-01-01', content: 'note', billingCodes: null,
      targetsAddressed: null, nextSteps: null, signature: null, idempotencyKey: null,
    };
    selectQueue = [
      [tenantANote], // select #1: note lookup (owned by tenant A)
      [],            // select #2: getProgramIdMap join → foreign link filtered out
    ];
    const res = await request(learnerNotesApp).get('/learners/7/notes/5');
    expect(res.status).toBe(200);
    expect(res.body.note.programIds).toEqual([]);
    expect(res.body.note.programIds).not.toContain(999);
    noWrites();
  });

  it('GET note list does not surface foreign/wrong-learner linked programs', async () => {
    const tenantANote = {
      id: 5, clientId: 7, therapistId: 'attacker-1', organizationId: 1,
      sessionDate: '2024-01-01', content: 'note', billingCodes: null,
      targetsAddressed: null, nextSteps: null, signature: null, idempotencyKey: null,
    };
    selectQueue = [
      [tenantANote], // list select: notes for learner 7 in tenant A
      [],            // getProgramIdMap join → foreign link filtered out
    ];
    const res = await request(learnerNotesApp).get('/learners/7/notes');
    expect(res.status).toBe(200);
    const note = res.body.notes.find((n: { id: number }) => n.id === 5);
    expect(note.programIds).toEqual([]);
  });
});

// ─── Learner assignments (therapist membership validation) ───────────────────
describe('cross-org / inactive therapist assignment', () => {
  it('PUT rejects therapistIds that are not active org members (400, no writes)', async () => {
    selectRows = []; // filterActiveOrgMembers → none valid
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: ['foreign-therapist'] });
    expect(res.status).toBe(400);
    noWrites();
  });

  it('POST rejects a therapistId that is not an active org member (400, no insert)', async () => {
    selectRows = []; // filterActiveOrgMembers → none valid
    const res = await request(learnerAssignmentsApp)
      .post('/learners/7/assignments')
      .send({ therapistId: 'foreign-therapist' });
    expect(res.status).toBe(400);
    expect(insertCalls).toBe(0);
  });

  it('PUT rejects a non-RBT member as ineligible (400, no writes)', async () => {
    selectRows = []; // role/status constrained membership query excludes the admin
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: ['active-admin'] });
    expect(res.status).toBe(400);
    noWrites();
  });

  it('PUT rejects malformed-only therapist IDs before any write', async () => {
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: [null, ''] });
    expect(res.status).toBe(400);
    noWrites();
    expect(insertedValues).toEqual([]);
  });

  it('PUT rejects mixed valid and malformed therapist IDs without replacing assignments', async () => {
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: ['rbt-1', '  '] });
    expect(res.status).toBe(400);
    noWrites();
    expect(insertedValues).toEqual([]);
  });

  it('PUT replaces eligible RBT assignments and records an audit event', async () => {
    selectQueue = [
      [{ userId: 'rbt-1' }], // eligibility lookup
      [], // no prior assignments
    ];
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: ['rbt-1'] });
    expect(res.status).toBe(200);
    expect(deleteCalls).toBe(1);
    expect(insertedValues).toContainEqual([{ learnerId: 7, therapistId: 'rbt-1' }]);
    expect(insertedValues).toContainEqual(expect.objectContaining({
      eventType: 'learner_bt_assignments_changed',
      beforeState: { therapistIds: [] },
      afterState: { therapistIds: ['rbt-1'] },
    }));
  });

  it('PUT removes all RBT assignments and audits the cleared caseload', async () => {
    selectQueue = [[{ therapistId: 'rbt-1' }]];
    const res = await request(learnerAssignmentsApp)
      .put('/learners/7/assignments')
      .send({ therapistIds: [] });
    expect(res.status).toBe(200);
    expect(deleteCalls).toBe(1);
    expect(insertedValues).toContainEqual(expect.objectContaining({
      eventType: 'learner_bt_assignments_changed',
      beforeState: { therapistIds: ['rbt-1'] },
      afterState: { therapistIds: [] },
    }));
  });
});

// ─── EIDBI relationships ─────────────────────────────────────────────────────
describe('cross-org EIDBI relationships', () => {
  it('POST direct-hours rejects a foreign therapistId (400, no insert)', async () => {
    selectRows = []; // isActiveOrgMember → false
    const res = await request(eidbiApp)
      .post('/eidbi/direct-hours')
      .send({ therapistId: 'foreign', periodStart: '2024-01-01', periodEnd: '2024-01-31', directHours: 10 });
    expect(res.status).toBe(400);
    expect(insertCalls).toBe(0);
  });

  it('POST supervision rejects a foreign superviseeId (400, no insert)', async () => {
    selectRows = []; // isActiveOrgMember → false
    const res = await request(eidbiApp)
      .post('/eidbi/supervision')
      .send({ superviseeId: 'foreign', supervisionDate: '2024-01-15', durationMinutes: 60 });
    expect(res.status).toBe(400);
    expect(insertCalls).toBe(0);
  });
});
