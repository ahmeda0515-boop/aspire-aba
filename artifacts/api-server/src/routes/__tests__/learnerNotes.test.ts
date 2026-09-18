/**
 * Tests for the POST /learners/:learnerId/notes idempotency logic.
 *
 * Covers:
 *  - A note is created normally when no idempotency key is provided.
 *  - The server returns the existing note (HTTP 200) when the same
 *    idempotency key is posted a second time (no duplicate row).
 *  - A race-condition fallback: if a concurrent insert triggers a unique
 *    constraint violation the handler re-fetches and returns the winner (200).
 *  - A note sent without an idempotency key is always inserted fresh.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// ---------------------------------------------------------------------------
// Shared state for the db mock — tests mutate these to control behaviour
// ---------------------------------------------------------------------------
type SelectResult = Record<string, unknown>[];

/** Controls what the first db.select() call resolves to (idempotency check). */
let mockSelectResult: SelectResult = [];

/** Controls what db.insert().values().returning() resolves to. */
let mockInsertResult: SelectResult = [];

/** Set to true to make the insert throw a unique-constraint error. */
let mockInsertThrowsUnique = false;

/** Controls the fallback select result after a unique-constraint race. */
let mockRaceSelectResult: SelectResult = [];

/** Tracks how many times db.insert was called. */
let insertCallCount = 0;

// ---------------------------------------------------------------------------
// Mock @workspace/db
// ---------------------------------------------------------------------------
vi.mock('@workspace/db', () => {
  // Build a chainable query builder that resolves at .where() or .returning().
  function makeSelectChain(getResult: () => SelectResult) {
    const chain = {
      from: () => chain,
      // getProgramIdMap joins session_note_programs → session_notes to
      // tenant-scope the read; support innerJoin in the mock chain.
      innerJoin: () => chain,
      where: () => Promise.resolve(getResult()),
    };
    return chain;
  }

  // select() is called twice in the race-condition path; we track calls.
  let selectCallIndex = 0;

  const db: Record<string, unknown> = {
    _resetSelectIndex: () => { selectCallIndex = 0; },
    transaction: (callback: (tx: unknown) => unknown) => callback(db),

    select: () => {
      const callIndex = selectCallIndex++;
      return makeSelectChain(() =>
        callIndex === 0 ? mockSelectResult : mockRaceSelectResult,
      );
    },

    insert: () => ({
      values: () => ({
        returning: () => {
          insertCallCount++;
          if (mockInsertThrowsUnique) {
            const err = new Error('unique constraint violation');
            (err as Error & { message: string }).message =
              'session_notes_idempotency_key_therapist_unique';
            return Promise.reject(err);
          }
          return Promise.resolve(mockInsertResult);
        },
      }),
    }),

    delete: () => ({
      where: () => Promise.resolve([]),
    }),
  };

  return {
    db,
    sessionNotesTable: {},
    sessionNoteProgramsTable: {},
    programsTable: {},
  };
});

vi.mock('../../lib/authorizationUsageMaintenance', () => ({
  maintainAuthorizationUsage: async (
    _tx: unknown,
    _targets: unknown,
    write: () => Promise<unknown>,
  ) => write(),
}));

// ---------------------------------------------------------------------------
// Mock canAccessLearner — always grants access in these unit tests
// ---------------------------------------------------------------------------
vi.mock('../../lib/rbac', () => ({
  canAccessLearner: vi.fn().mockResolvedValue(true),
}));

// ---------------------------------------------------------------------------
// Mock requireAuth — injects a fake dbUser so the route handler can proceed
// ---------------------------------------------------------------------------
vi.mock('../../middlewares/requireAuth', () => ({
  // Use `any` for req so we can set a minimal dbUser stub without needing to
  // satisfy the full usersTable.$inferSelect shape in a test double.
  requireAuth: (req: any, _res: any, next: any) => {
    // Only req.dbUser.id is accessed by the learnerNotes route handler.
    // id is varchar (string) in the usersTable schema.
    req.dbUser = { id: '42' };
    next();
  },
  // requireTenant injects the resolved tenant context (org + membership).
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1, name: 'Test Org', status: 'active', seatLimit: 10 },
      membership: { id: 1, organizationId: 1, userId: '42', role: 'bcba', status: 'active' },
    };
    next();
  },
}));

// ---------------------------------------------------------------------------
// Build the app under test after mocks are in place
// ---------------------------------------------------------------------------
const { default: learnerNotesRouter } = await import('../learnerNotes');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/', learnerNotesRouter);
  return app;
}

const app = buildApp();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const LEARNER_ID = 1;
const BASE_URL  = `/learners/${LEARNER_ID}/notes`;

function existingNote(overrides: Record<string, unknown> = {}) {
  return {
    id: 99,
    clientId: LEARNER_ID,
    therapistId: 42,
    sessionDate: '2024-01-01',
    content: 'original note',
    targetsAddressed: null,
    nextSteps: null,
    billingCodes: null,
    signature: null,
    idempotencyKey: 'idem-key-abc',
    ...overrides,
  };
}

function insertedNote(overrides: Record<string, unknown> = {}) {
  return {
    id: 100,
    clientId: LEARNER_ID,
    therapistId: 42,
    sessionDate: '2024-01-01',
    content: 'new note',
    targetsAddressed: null,
    nextSteps: null,
    billingCodes: null,
    signature: null,
    idempotencyKey: 'idem-key-xyz',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Reset shared state before each test
// ---------------------------------------------------------------------------
beforeEach(async () => {
  mockSelectResult       = [];
  mockInsertResult       = [];
  mockInsertThrowsUnique = false;
  mockRaceSelectResult   = [];
  insertCallCount        = 0;

  // Also reset the select-call counter inside the mock module.
  const { db } = await import('@workspace/db');
  (db as unknown as { _resetSelectIndex: () => void })._resetSelectIndex();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /learners/:learnerId/notes — idempotency', () => {
  it('creates a new note (201) when no idempotency key is supplied', async () => {
    const created = insertedNote({ idempotencyKey: null });
    mockInsertResult = [created];

    const res = await request(app)
      .post(BASE_URL)
      .send({ sessionDate: '2024-01-01', content: 'new note' });

    expect(res.status).toBe(201);
    expect(res.body.note.id).toBe(created.id);
    expect(insertCallCount).toBe(1);
  });

  it('creates a new note (201) when the idempotency key has never been seen', async () => {
    mockSelectResult = []; // no existing note
    const created    = insertedNote();
    mockInsertResult = [created];

    const res = await request(app)
      .post(BASE_URL)
      .send({
        sessionDate:    '2024-01-01',
        content:        'new note',
        idempotencyKey: 'idem-key-xyz',
      });

    expect(res.status).toBe(201);
    expect(res.body.note.id).toBe(created.id);
    expect(insertCallCount).toBe(1);
  });

  it('returns the existing note (200) when the same idempotency key is posted again', async () => {
    // Simulate: the first POST already saved the note.
    const existing   = existingNote({ billingCodes: '["97153","97155"]' });
    mockSelectResult = [existing]; // db finds it immediately

    const res = await request(app)
      .post(BASE_URL)
      .send({
        sessionDate:    '2024-01-01',
        content:        'duplicate submission',
        idempotencyKey: existing.idempotencyKey,
      });

    expect(res.status).toBe(200);
    expect(res.body.note.id).toBe(existing.id);
    expect(res.body.note.billingCodes).toEqual(['97153', '97155']);
    expect(res.body.note.programIds).toEqual([]);
    // The insert must NOT have been called — dedup happened before it.
    expect(insertCallCount).toBe(0);
  });

  it('returns the existing note (200) via the race-condition fallback path', async () => {
    // Simulate a race: two processes POST simultaneously with the same key.
    // This process loses the race — the insert throws a unique-constraint error
    // — and the handler should fall back to fetching the winning row.
    mockSelectResult       = [];             // no match on pre-insert check
    mockInsertThrowsUnique = true;           // insert fails with unique violation
    mockRaceSelectResult   = [existingNote({ billingCodes: '["97156"]' })]; // fallback select finds the winner

    const res = await request(app)
      .post(BASE_URL)
      .send({
        sessionDate:    '2024-01-01',
        content:        'racing submission',
        idempotencyKey: 'idem-key-abc',
      });

    expect(res.status).toBe(200);
    expect(res.body.note.id).toBe(existingNote().id);
    expect(res.body.note.billingCodes).toEqual(['97156']);
    expect(res.body.note.programIds).toEqual([]);
  });

  it('propagates unexpected errors (non-unique-constraint failures)', async () => {
    mockSelectResult = []; // no existing note
    // Make the insert throw something unrelated to idempotency.
    vi.spyOn(
      (await import('@workspace/db')).db as unknown as {
        insert: () => unknown;
      },
      'insert',
    ).mockReturnValueOnce({
      values: () => ({
        returning: () => Promise.reject(new Error('connection timeout')),
      }),
    });

    const res = await request(app)
      .post(BASE_URL)
      .send({
        sessionDate:    '2024-01-01',
        content:        'note',
        idempotencyKey: 'unique-key-timeout',
      });

    // Express 5 converts unhandled promise rejections to 500.
    expect(res.status).toBe(500);
  });

  it('rejects the request (400) when sessionDate is missing', async () => {
    const res = await request(app)
      .post(BASE_URL)
      .send({ content: 'no date' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sessionDate/i);
    expect(insertCallCount).toBe(0);
  });
});
