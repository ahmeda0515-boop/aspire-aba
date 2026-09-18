/**
 * Focused regression coverage for server-owned appointment lateness metadata.
 *
 * These tests deliberately exercise the learner-note routes rather than
 * testing a client-side timestamp.  The only timestamp used for the
 * calculation is the server clock captured during the submission request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

type Row = Record<string, unknown>;

let selectQueue: Row[][] = [];
let insertResult: Row[] = [];
let updateResult: Row[] = [];
let insertValues: Row | undefined;
let updateValues: Row | undefined;
let insertCalls = 0;

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, {
    get: (_target, property) => property,
  });

  const db: Record<string, any> = {
    select: () => {
      const result = selectQueue.shift() ?? [];
      const chain: any = {
        from: () => chain,
        innerJoin: () => chain,
        where: () => Promise.resolve(result),
        limit: () => Promise.resolve(result),
      };
      return chain;
    },
    insert: () => ({
      values: (values: Row) => ({
        returning: () => {
          insertCalls += 1;
          insertValues = values;
          return Promise.resolve(insertResult);
        },
      }),
    }),
    update: () => ({
      set: (values: Row) => ({
        where: () => ({
          returning: () => {
            updateValues = values;
            return Promise.resolve(updateResult);
          },
        }),
      }),
    }),
    delete: () => ({
      where: () => Promise.resolve([]),
    }),
    transaction: (callback: (tx: unknown) => unknown) => callback(db),
  };

  return {
    db,
    sessionNotesTable: table,
    sessionNoteProgramsTable: table,
    programsTable: table,
    appointmentsTable: table,
    appointmentParticipantsTable: table,
  };
});

vi.mock("../../lib/authorizationUsageMaintenance", () => ({
  maintainAuthorizationUsage: async (
    _tx: unknown,
    _targets: unknown,
    write: () => Promise<unknown>,
  ) => write(),
}));

vi.mock("../../lib/rbac", () => ({
  canAccessLearner: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "42" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1, name: "Test Org", status: "active", seatLimit: 10 },
      membership: { id: 1, organizationId: 1, userId: "42", role: "bcba", status: "active" },
    };
    next();
  },
}));

const { default: learnerNotesRouter } = await import("../learnerNotes");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", learnerNotesRouter);
  return app;
}

const app = buildApp();
const NOTE_URL = "/learners/1/notes";
const ENDPOINT_NOW = new Date("2025-01-10T10:00:00.000Z");

function noteRow(overrides: Row = {}): Row {
  return {
    id: 50,
    organizationId: 1,
    clientId: 1,
    therapistId: "42",
    authorRole: "bcba",
    sessionDate: "2025-01-10",
    content: "Session note",
    targetsAddressed: null,
    nextSteps: null,
    durationMinutes: null,
    billingCodes: null,
    signature: null,
    idempotencyKey: null,
    status: "draft",
    appointmentId: null,
    submittedAt: null,
    appointmentEndAtSnapshot: null,
    isLate: null,
    createdAt: ENDPOINT_NOW,
    updatedAt: ENDPOINT_NOW,
    ...overrides,
  };
}

function appointmentRow(overrides: Row = {}): Row {
  return {
    id: 7,
    organizationId: 1,
    learnerId: 1,
    startsAt: new Date("2025-01-10T09:00:00.000Z"),
    endsAt: ENDPOINT_NOW,
    status: "scheduled",
    ...overrides,
  };
}

beforeEach(() => {
  selectQueue = [];
  insertResult = [];
  updateResult = [];
  insertValues = undefined;
  updateValues = undefined;
  insertCalls = 0;
  vi.useFakeTimers();
  vi.setSystemTime(ENDPOINT_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("appointment submission cutoff", () => {
  it.each([
    { label: "equal to", endsAt: ENDPOINT_NOW, expectedLate: false },
    {
      label: "after",
      endsAt: new Date("2025-01-10T09:59:59.999Z"),
      expectedLate: true,
    },
  ])("marks a submission $label appointment end correctly", async ({ endsAt, expectedLate }) => {
    selectQueue = [
      [appointmentRow({ endsAt })],
      [{ userId: "42" }],
    ];
    insertResult = [noteRow({
      status: "submitted",
      appointmentId: 7,
      submittedAt: ENDPOINT_NOW,
      appointmentEndAtSnapshot: endsAt,
      isLate: expectedLate,
    })];

    const response = await request(app).post(NOTE_URL).send({
      sessionDate: "2025-01-10",
      content: "submitted",
      appointmentId: 7,
      status: "submitted",
    });

    expect(response.status).toBe(201);
    expect(insertCalls).toBe(1);
    expect(insertValues?.submittedAt).toEqual(ENDPOINT_NOW);
    expect(insertValues?.appointmentEndAtSnapshot).toEqual(endsAt);
    expect(insertValues?.isLate).toBe(expectedLate);
    expect(response.body.note.lateStatus).toBe(expectedLate ? "late" : "on_time");
  });
});

describe("draft and legacy timing states", () => {
  it("never evaluates a draft, even when it has an appointment selected", async () => {
    selectQueue = [
      [appointmentRow()],
      [{ userId: "42" }],
    ];
    insertResult = [noteRow({ appointmentId: 7 })];

    const response = await request(app).post(NOTE_URL).send({
      sessionDate: "2025-01-10",
      appointmentId: 7,
      status: "draft",
    });

    expect(response.status).toBe(201);
    expect(insertValues?.status).toBe("draft");
    expect(insertValues?.submittedAt).toBeNull();
    expect(insertValues?.appointmentEndAtSnapshot).toBeNull();
    expect(insertValues?.isLate).toBeNull();
    expect(response.body.note.lateStatus).toBe("unknown");
  });

  it("reports a legacy note as unknown and unlinked", async () => {
    selectQueue = [
      [noteRow({
        status: null,
        appointmentId: null,
        submittedAt: null,
        appointmentEndAtSnapshot: null,
        isLate: null,
      })],
      [],
    ];

    const response = await request(app).get(`${NOTE_URL}/50`);

    expect(response.status).toBe(200);
    expect(response.body.note.submissionStatus).toBe("unknown");
    expect(response.body.note.lateStatus).toBe("unknown");
    expect(response.body.note.appointmentLinkage).toBe("unlinked");
  });
});

describe("appointment relationship validation", () => {
  it("rejects an appointment outside the note tenant/learner scope", async () => {
    // The appointment query is scoped by tenant and learner in production; an
    // empty result represents a cross-tenant or cross-learner appointment.
    selectQueue = [[]];

    const response = await request(app).post(NOTE_URL).send({
      sessionDate: "2025-01-10",
      appointmentId: 7,
      status: "submitted",
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/appointment not found/i);
    expect(insertCalls).toBe(0);
  });

  it("rejects an appointment whose participants do not include the note provider", async () => {
    selectQueue = [[appointmentRow()], []];

    const response = await request(app).post(NOTE_URL).send({
      sessionDate: "2025-01-10",
      appointmentId: 7,
      status: "submitted",
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/provider is not assigned/i);
    expect(insertCalls).toBe(0);
  });
});

describe("first-submission immutability and replay", () => {
  it("does not recalculate the first submission on a later edit", async () => {
    const firstSubmittedAt = new Date("2025-01-10T10:00:00.000Z");
    const firstEnd = new Date("2025-01-10T09:59:59.999Z");
    selectQueue = [[noteRow({
      status: "submitted",
      appointmentId: 7,
      submittedAt: firstSubmittedAt,
      appointmentEndAtSnapshot: firstEnd,
      isLate: true,
    })]];
    updateResult = [noteRow({
      status: "submitted",
      appointmentId: 7,
      submittedAt: firstSubmittedAt,
      appointmentEndAtSnapshot: firstEnd,
      isLate: true,
      content: "edited",
    })];

    const response = await request(app).patch(`${NOTE_URL}/50`).send({
      content: "edited",
      status: "submitted",
    });

    expect(response.status).toBe(200);
    expect(updateValues?.submittedAt).toBeUndefined();
    expect(updateValues?.appointmentEndAtSnapshot).toBeUndefined();
    expect(updateValues?.isLate).toBeUndefined();
    expect(response.body.note.submittedAt).toBe(firstSubmittedAt.toISOString());
    expect(response.body.note.appointmentEndAtSnapshot).toBe(firstEnd.toISOString());
    expect(response.body.note.isLate).toBe(true);
  });

  it("replays an idempotent submitted create without rewriting timing metadata", async () => {
    const firstSubmittedAt = new Date("2025-01-10T10:00:00.000Z");
    const firstEnd = new Date("2025-01-10T09:59:59.999Z");
    const existing = noteRow({
      status: "submitted",
      idempotencyKey: "submission-key",
      appointmentId: 7,
      submittedAt: firstSubmittedAt,
      appointmentEndAtSnapshot: firstEnd,
      isLate: true,
    });
    selectQueue = [[existing], []];

    const response = await request(app).post(NOTE_URL).send({
      sessionDate: "2025-01-10",
      content: "retry",
      appointmentId: 7,
      status: "submitted",
      idempotencyKey: "submission-key",
    });

    expect(response.status).toBe(200);
    expect(insertCalls).toBe(0);
    expect(response.body.note.submittedAt).toBe(firstSubmittedAt.toISOString());
    expect(response.body.note.appointmentEndAtSnapshot).toBe(firstEnd.toISOString());
    expect(response.body.note.isLate).toBe(true);
    expect(response.body.note.lateStatus).toBe("late");
  });
});