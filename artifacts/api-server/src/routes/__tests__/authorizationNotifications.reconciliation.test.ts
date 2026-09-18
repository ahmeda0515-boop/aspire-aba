import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let callerRole = "org_admin";
let reconciliationRows: any[] = [];
let updateResult: { id: number } | null = { id: 42 };
const captured: {
  whereClauses: any[];
  updateValues: any[];
  inserts: Array<{ table: any; values: any }>;
} = { whereClauses: [], updateValues: [], inserts: [] };

const outboxTable = {
  id: "outbox.id",
  organizationId: "outbox.organizationId",
  recipientEmail: "outbox.recipientEmail",
  deliveryType: "outbox.deliveryType",
  attemptCount: "outbox.attemptCount",
  createdAt: "outbox.createdAt",
  failedAt: "outbox.failedAt",
  firstAttemptAt: "outbox.firstAttemptAt",
  lastError: "outbox.lastError",
  reconciliationRequired: "outbox.reconciliationRequired",
  reconciledAt: "outbox.reconciledAt",
};
const auditTable = { name: "organization_audit" };

vi.mock("drizzle-orm", () => ({
  eq: (left: unknown, right: unknown) => ({ type: "eq", left, right }),
  isNull: (column: unknown) => ({ type: "isNull", column }),
  and: (...conditions: unknown[]) => ({ type: "and", conditions }),
  desc: (column: unknown) => ({ type: "desc", column }),
}));

vi.mock("@workspace/db", () => {
  function executor(): any {
    return {
      select: () => ({
        from: () => ({
          where: (where: any) => {
            captured.whereClauses.push(where);
            return {
              orderBy: () => Promise.resolve(reconciliationRows),
            };
          },
        }),
      }),
      update: () => ({
        set: (values: any) => {
          captured.updateValues.push(values);
          return {
            where: (where: any) => {
              captured.whereClauses.push(where);
              return {
                returning: () => Promise.resolve(updateResult ? [updateResult] : []),
              };
            },
          };
        },
      }),
      insert: (table: any) => ({
        values: (values: any) => {
          captured.inserts.push({ table, values });
          return Promise.resolve();
        },
      }),
      transaction: async (fn: any) => fn(executor()),
    };
  }
  return {
    db: executor(),
    authorizationNotificationEmailOutboxTable: outboxTable,
    authorizationNotificationEventsTable: {},
    authorizationNotificationPreferencesTable: {},
    organizationAuditTable: auditTable,
  };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "manager-1", firstName: "Mina", lastName: "Manager" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 3, name: "Tenant A" },
      membership: { role: callerRole },
    };
    next();
  },
}));

vi.mock("../../lib/authorizationNotifications", () => ({
  isAuthorizationNotificationManager: (role: string) => role === "org_admin" || role === "bcba",
  generateAuthorizationNotifications: vi.fn(),
  parseNotificationId: (value: string) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
  },
  toAuthorizationNotification: (value: any) => value,
}));

vi.mock("../../lib/clerkInvitationService", () => ({
  actorDisplayName: (actor: any) => `${actor.firstName} ${actor.lastName}`,
}));

const { default: router } = await import("../authorizationNotifications");

const app = express();
app.use(express.json());
app.use("/", router);

beforeEach(() => {
  callerRole = "org_admin";
  reconciliationRows = [];
  updateResult = { id: 42 };
  captured.whereClauses = [];
  captured.updateValues = [];
  captured.inserts = [];
});

describe("authorization notification email reconciliation routes", () => {
  it("allows only notification managers", async () => {
    callerRole = "rbt";

    const res = await request(app).get("/authorization-notification-email-reconciliations");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Clinic managers only" });
  });

  it("lists only minimized reconciliation details for the current tenant", async () => {
    reconciliationRows = [{
      id: 7,
      organizationId: 3,
      recipientUserId: "manager-1",
      recipientEmail: null,
      deliveryType: "daily_digest",
      attemptCount: 3,
      createdAt: new Date("2025-01-01T00:00:00Z"),
      failedAt: new Date("2025-01-02T00:00:00Z"),
      firstAttemptAt: new Date("2025-01-01T01:00:00Z"),
      lastError: null,
      payload: { notifications: [{ learnerName: "Sensitive learner" }] },
      providerMessageId: "provider-secret",
    }];

    const res = await request(app).get("/authorization-notification-email-reconciliations");

    expect(res.status).toBe(200);
    expect(res.body.reconciliations[0]).toMatchObject({
      id: 7,
      recipient: "Recipient unavailable",
      deliveryType: "daily_digest",
      attemptCount: 3,
      lastError: "Provider delivery outcome is unknown",
    });
    expect(res.body.reconciliations[0]).not.toHaveProperty("payload");
    expect(res.body.reconciliations[0]).not.toHaveProperty("recipientUserId");
    expect(res.body.reconciliations[0]).not.toHaveProperty("providerMessageId");
    expect(captured.whereClauses[0]).toEqual(expect.objectContaining({
      type: "and",
      conditions: expect.arrayContaining([
        { type: "eq", left: "outbox.organizationId", right: 3 },
        { type: "eq", left: "outbox.reconciliationRequired", right: true },
      ]),
    }));
  });

  it("reconciles an eligible tenant row, audits it, and does not resend or requeue", async () => {
    const res = await request(app)
      .put("/authorization-notification-email-reconciliations/42")
      .send({ outcome: "delivered", note: "  Confirmed with provider  " });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 42, outcome: "delivered" });
    expect(new Date(res.body.reconciledAt).getTime()).not.toBeNaN();
    expect(captured.updateValues[0]).toMatchObject({
      reconciledOutcome: "delivered",
      reconciliationNote: "Confirmed with provider",
      reconciledByUserId: "manager-1",
    });
    expect(captured.updateValues[0]).not.toHaveProperty("nextAttemptAt");
    expect(captured.updateValues[0]).not.toHaveProperty("claimedAt");
    expect(captured.updateValues[0]).not.toHaveProperty("sentAt");
    expect(captured.inserts).toEqual([{
      table: auditTable,
      values: expect.objectContaining({
        organizationId: 3,
        actorUserId: "manager-1",
        eventType: "authorization_email_reconciled",
        beforeState: { outboxId: 42, status: "awaiting_reconciliation" },
        afterState: { outboxId: 42, status: "reconciled", outcome: "delivered" },
      }),
    }]);
    expect(captured.whereClauses[0].conditions).toEqual(expect.arrayContaining([
      { type: "eq", left: "outbox.id", right: 42 },
      { type: "eq", left: "outbox.organizationId", right: 3 },
      { type: "eq", left: "outbox.reconciliationRequired", right: true },
      { type: "isNull", column: "outbox.reconciledAt" },
    ]));
  });

  it.each(["a row in another tenant", "an already reconciled row"])(
    "does not reconcile %s",
    async () => {
      updateResult = null; // A tenant/reconciled predicate excludes the row.

      const res = await request(app)
        .put("/authorization-notification-email-reconciliations/99")
        .send({ outcome: "not_delivered" });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Reconciliation entry not found" });
      expect(captured.inserts).toEqual([]);
      expect(captured.whereClauses[0].conditions).toEqual(expect.arrayContaining([
        { type: "eq", left: "outbox.organizationId", right: 3 },
        { type: "isNull", column: "outbox.reconciledAt" },
      ]));
    },
  );
});