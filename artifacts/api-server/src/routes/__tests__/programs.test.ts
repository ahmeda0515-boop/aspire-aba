/**
 * Tests for programs and trials routes.
 *
 * Covers:
 *  - therapistId is always sourced from the authenticated user on create.
 *  - name is trimmed and empty names are rejected.
 *  - invalid status / calendar dates are rejected with explicit errors.
 *  - PATCH and PUT share a handler for program updates.
 *  - Trial payload validation: date, counts (number, string, negative, fraction, zero-total).
 *  - Trial update handler bound to both PUT and PATCH.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// ─── Shared mock state ───────────────────────────────────────────────────────

let lastInsertValues: Record<string, unknown> | null = null;
let lastUpdateValues: Record<string, unknown> | null = null;
let mockUpdateResult: Record<string, unknown>[] = [];

// Controls what db.query.programsTable.findFirst returns (null = "not found").
let mockProgram: Record<string, unknown> | null = {
  id: 10, learnerId: 1, name: 'Test', status: 'active',
  masteryPct: null, masterySessions: null, masteryCriteria: null,
};

// Controls what db.query.programTrialsTable.findFirst returns.
let mockTrial: Record<string, unknown> | null = {
  id: 99, programId: 10, learnerId: 1, therapistId: 'user-123',
  sessionDate: '2024-03-01', correct: 1, incorrect: 0, prompted: 0,
};

vi.mock('@workspace/db', () => {
  const db = {
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        lastInsertValues = v;
        return { returning: () => Promise.resolve([{ id: 1, ...v }]) };
      },
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        lastUpdateValues = v;
        return { where: () => ({ returning: () => Promise.resolve(mockUpdateResult) }) };
      },
    }),
    delete: () => ({
      where: () => Promise.resolve([{ id: 99 }]),
    }),
    select: () => ({
      from: () => ({ where: () => Promise.resolve([]) } as any),
    }),
    query: {
      programsTable: {
        findFirst: () => Promise.resolve(mockProgram),
      },
      programTrialsTable: {
        findFirst: () => Promise.resolve(mockTrial),
      },
    },
  };
  return {
    db,
    programsTable: {},
    programTrialsTable: {},
    clientsTable: {},
    learnerAssignmentsTable: {},
  };
});

vi.mock('../../lib/rbac', () => ({
  canAccessLearner: vi.fn().mockResolvedValue(true),
  requireTenantBcbaOrAdmin: (_req: any, _res: any, next: any) => next(),
  isPrivileged: () => true,
}));

vi.mock('../../middlewares/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: 'user-123', role: 'bcba' };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1, name: 'Test Org', status: 'active', seatLimit: 10 },
      membership: { id: 1, organizationId: 1, userId: 'user-123', role: 'bcba', status: 'active' },
    };
    next();
  },
}));

const { default: programsRouter } = await import('../programs');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/', programsRouter);
  return app;
}
const app = buildApp();

const CREATE_URL        = '/learners/1/programs';
const UPDATE_URL        = '/learners/1/programs/5';
const TRIAL_CREATE_URL  = '/learners/1/programs/10/trials';
const TRIAL_UPDATE_BASE = '/learners/1/programs/10/trials/99';

beforeEach(() => {
  lastInsertValues = null;
  lastUpdateValues = null;
  mockUpdateResult = [{ id: 5, learnerId: 1, name: 'Existing' }];
  mockProgram = {
    id: 10, learnerId: 1, name: 'Test', status: 'active',
    masteryPct: null, masterySessions: null, masteryCriteria: null,
  };
  mockTrial = {
    id: 99, programId: 10, learnerId: 1, therapistId: 'user-123',
    sessionDate: '2024-03-01', correct: 1, incorrect: 0, prompted: 0,
  };
});

// ─── Program create ───────────────────────────────────────────────────────────

describe('POST /learners/:learnerId/programs', () => {
  it('sets therapistId from the authenticated user', async () => {
    const res = await request(app).post(CREATE_URL).send({ name: 'Manding' });
    expect(res.status).toBe(201);
    expect(lastInsertValues?.therapistId).toBe('user-123');
  });

  it('trims the name and rejects empty/whitespace names', async () => {
    const ok = await request(app).post(CREATE_URL).send({ name: '  Tacting  ' });
    expect(ok.status).toBe(201);
    expect(lastInsertValues?.name).toBe('Tacting');

    const bad = await request(app).post(CREATE_URL).send({ name: '   ' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/name/i);
  });

  it('rejects an invalid status', async () => {
    const res = await request(app).post(CREATE_URL).send({ name: 'X', status: 'bogus' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/status/i);
  });

  it('rejects an invalid calendar date', async () => {
    const res = await request(app).post(CREATE_URL).send({ name: 'X', startDate: '2024-02-30' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/startDate/i);
  });
});

// ─── Program update (PATCH + PUT shared handler) ──────────────────────────────

describe('program update handler (PATCH and PUT)', () => {
  it('accepts PATCH', async () => {
    const res = await request(app).patch(UPDATE_URL).send({ name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(lastUpdateValues?.name).toBe('Renamed');
  });

  it('accepts PUT (web trial edits keep working)', async () => {
    const res = await request(app).put(UPDATE_URL).send({ name: 'ViaPut' });
    expect(res.status).toBe(200);
    expect(lastUpdateValues?.name).toBe('ViaPut');
  });

  it('rejects an empty name on update', async () => {
    const res = await request(app).patch(UPDATE_URL).send({ name: '   ' });
    expect(res.status).toBe(400);
  });

  it('returns 404 when the program does not exist', async () => {
    mockUpdateResult = [];
    const res = await request(app).patch(UPDATE_URL).send({ domain: 'Mand' });
    expect(res.status).toBe(404);
  });
});

// ─── Trial payload validation (POST) ─────────────────────────────────────────

describe('POST trial — payload validation', () => {
  it('accepts a valid payload with JSON numbers', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: 3, incorrect: 1, prompted: 0 });
    expect(res.status).toBe(201);
    expect(lastInsertValues?.correct).toBe(3);
    expect(lastInsertValues?.incorrect).toBe(1);
    expect(lastInsertValues?.prompted).toBe(0);
  });

  it('accepts strict integer strings from mobile clients', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: '4', incorrect: '0', prompted: '0' });
    expect(res.status).toBe(201);
    expect(lastInsertValues?.correct).toBe(4);
  });

  it('rejects a non-existent calendar date', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-02-30', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sessionDate/i);
  });

  it('rejects a malformed date string', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: 'not-a-date', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sessionDate/i);
  });

  it('rejects a negative correct count', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: -1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/correct/i);
  });

  it('rejects a fractional count', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: 1.5, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/correct/i);
  });

  it('rejects a non-numeric string for a count', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: 'two', incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/correct/i);
  });

  it('rejects all-zero counts', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', correct: 0, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/greater than 0/i);
  });

  it('accepts when counts are omitted (defaults to 0 for two, nonzero for one)', async () => {
    // correct defaults to 0, prompted defaults to 0; only incorrect provided.
    // total = 0+1+0 = 1 > 0 → valid
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15', incorrect: 1 });
    expect(res.status).toBe(201);
  });

  it('rejects when all counts are omitted (all default to 0 → zero-total)', async () => {
    const res = await request(app).post(TRIAL_CREATE_URL)
      .send({ sessionDate: '2024-05-15' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/greater than 0/i);
  });
});

// ─── Trial update handler (PUT + PATCH) ──────────────────────────────────────

describe('trial update handler (PUT and PATCH)', () => {
  beforeEach(() => {
    // The update mock returns a trial row so the handler can proceed to mastery check.
    mockUpdateResult = [{
      id: 99, programId: 10, learnerId: 1, therapistId: 'user-123',
      sessionDate: '2024-05-20', correct: 2, incorrect: 1, prompted: 0,
    }];
  });

  it('accepts PUT', async () => {
    const res = await request(app).put(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-05-20', correct: 2, incorrect: 1, prompted: 0 });
    expect(res.status).toBe(200);
    expect(lastUpdateValues?.sessionDate).toBe('2024-05-20');
  });

  it('accepts PATCH', async () => {
    const res = await request(app).patch(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-05-20', correct: 2, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(200);
    expect(lastUpdateValues?.correct).toBe(2);
  });

  it('rejects an impossible date on update', async () => {
    const res = await request(app).put(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-04-31', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sessionDate/i);
  });

  it('rejects negative counts on update', async () => {
    const res = await request(app).patch(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-05-20', correct: -2, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/correct/i);
  });

  it('rejects all-zero counts on update', async () => {
    const res = await request(app).put(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-05-20', correct: 0, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/greater than 0/i);
  });

  it('returns 404 when the trial does not exist', async () => {
    mockTrial = null;
    const res = await request(app).put(TRIAL_UPDATE_BASE)
      .send({ sessionDate: '2024-05-20', correct: 1, incorrect: 0, prompted: 0 });
    expect(res.status).toBe(404);
  });
});
