import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, clientsTable } from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { isPrivileged } from "../lib/rbac";
import { shapeLearnerForRole } from "../lib/learnerProfile";

const router: IRouter = Router();
// Clinical routes require verified identity + an active membership in an active
// organization on every request. req.tenant is guaranteed after requireTenant.
router.use(requireAuth, requireTenant);

router.get("/clients", async (req, res): Promise<void> => {
  const clients = await db
    .select()
    .from(clientsTable)
    .where(
      and(
        eq(clientsTable.organizationId, req.tenant!.organization.id),
        eq(clientsTable.therapistId, req.dbUser.id),
      ),
    )
    .orderBy(clientsTable.name);
  const privileged = isPrivileged(req.tenant!.membership.role);
  res.json({ clients: clients.map((client) => shapeLearnerForRole(client, privileged)) });
});

router.post("/clients", async (req, res): Promise<void> => {
  const { name, dateOfBirth, diagnosis, notes } = req.body;
  if (!name) { res.status(400).json({ error: "name is required" }); return; }
  const [client] = await db
    .insert(clientsTable)
    .values({
      organizationId: req.tenant!.organization.id,
      therapistId: req.dbUser.id,
      name,
      dateOfBirth,
      diagnosis,
      notes,
    })
    .returning();
  res.status(201).json({ client: shapeLearnerForRole(client, isPrivileged(req.tenant!.membership.role)) });
});

router.get("/clients/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  const [client] = await db
    .select()
    .from(clientsTable)
    .where(and(
      eq(clientsTable.id, id),
      eq(clientsTable.organizationId, req.tenant!.organization.id),
      eq(clientsTable.therapistId, req.dbUser.id),
    ));
  if (!client) { res.status(404).json({ error: "Client not found" }); return; }
  res.json({ client: shapeLearnerForRole(client, isPrivileged(req.tenant!.membership.role)) });
});

router.patch("/clients/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  const { name, dateOfBirth, diagnosis, notes } = req.body;
  const [client] = await db
    .update(clientsTable)
    .set({ ...(name && { name }), dateOfBirth, diagnosis, notes })
    .where(and(
      eq(clientsTable.id, id),
      eq(clientsTable.organizationId, req.tenant!.organization.id),
      eq(clientsTable.therapistId, req.dbUser.id),
    ))
    .returning();
  if (!client) { res.status(404).json({ error: "Client not found" }); return; }
  res.json({ client: shapeLearnerForRole(client, isPrivileged(req.tenant!.membership.role)) });
});

router.delete("/clients/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  const [deleted] = await db
    .delete(clientsTable)
    .where(and(
      eq(clientsTable.id, id),
      eq(clientsTable.organizationId, req.tenant!.organization.id),
      eq(clientsTable.therapistId, req.dbUser.id),
    ))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Client not found" }); return; }
  res.sendStatus(204);
});

export default router;
