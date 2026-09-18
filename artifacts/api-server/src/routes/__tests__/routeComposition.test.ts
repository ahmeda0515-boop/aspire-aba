import express, { Router, type IRouter } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

function emptyRouter(): IRouter {
  return Router();
}

const emptyRouteModules = [
  "../health",
  "../clients",
  "../learners",
  "../sessionNotes",
  "../learnerNotes",
  "../vbmapp",
  "../programs",
  "../programTemplates",
  "../aiNotes",
  "../team",
  "../learnerAssignments",
  "../appointments",
  "../eidbi",
  "../me",
  "../settings",
  "../treatmentPlans",
  "../staffInvitations",
  "../licensingProvisioning",
];

for (const modulePath of emptyRouteModules) {
  vi.doMock(modulePath, () => ({ default: emptyRouter() }));
}

vi.doMock("../platformOrganizations", () => {
  const router: IRouter = Router();
  router.use("/platform/organizations", (_req, _res, next) => next());
  router.post("/platform/organizations", (_req, res) =>
    res.status(201).json({ name: "Created" }),
  );
  return { default: router };
});

vi.doMock("../invitationAcceptance", () => {
  const router: IRouter = Router();
  router.use("/invitations/accept", (_req, _res, next) => next());
  router.post("/invitations/accept", (_req, res) =>
    res.status(200).json({ accepted: true }),
  );
  return { default: router };
});

vi.doMock("../licensingWorkspace", () => {
  const router: IRouter = Router();
  router.use("/licensing/workspace", (_req, _res, next) => next());
  router.get("/licensing/workspace", (_req, res) =>
    res.status(200).json({ organizationName: "Assigned licensing workspace" }),
  );
  return { default: router };
});

vi.doMock("../dashboard", () => {
  const router: IRouter = Router();

  // Models the clinical routers' pathless requireTenant middleware for an
  // authenticated user who does not yet have organization membership.
  router.use((_req, res) =>
    res.status(403).json({
      error: "Your account is not attached to an organization.",
      code: "unattached",
    }),
  );

  return { default: router };
});

const { default: apiRouter } = await import("../index");

const app = express();
app.use(express.json());
app.use(apiRouter);

describe("top-level route composition", () => {
  it("lets an unattached platform administrator reach organization creation", async () => {
    const response = await request(app)
      .post("/platform/organizations")
      .send({
        name: "Created",
        seatLimit: 4,
        firstAdminEmail: "admin@example.com",
      });

    expect(response.status).toBe(201);
  });

  it("lets an unattached invitee reach invitation acceptance", async () => {
    const response = await request(app).post("/invitations/accept");

    expect(response.status).toBe(200);
  });

  it("lets an unattached assigned user reach the licensing workspace", async () => {
    const response = await request(app).get("/licensing/workspace");

    expect(response.status).toBe(200);
    expect(response.body.organizationName).toBe(
      "Assigned licensing workspace",
    );
  });

  it("continues to deny an unattached identity on clinical routes", async () => {
    const response = await request(app).get("/dashboard");

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("unattached");
  });
});