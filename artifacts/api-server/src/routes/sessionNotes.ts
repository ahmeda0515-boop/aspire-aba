import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, sessionNotesTable, clientsTable } from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { maintainAuthorizationUsage } from "../lib/authorizationUsageMaintenance";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

// Helper: verify client belongs to therapist AND the caller's organization
async function getClientForTherapist(clientId: number, therapistId: string, organizationId: number) {
  const [client] = await db
    .select()
    .from(clientsTable)
    .where(and(
      eq(clientsTable.id, clientId),
      eq(clientsTable.therapistId, therapistId),
      eq(clientsTable.organizationId, organizationId),
    ));
  return client ?? null;
}

router.get("/clients/:clientId/notes", async (req, res): Promise<void> => {
  const clientId = parseInt(Array.isArray(req.params.clientId) ? req.params.clientId[0] : req.params.clientId, 10);
  const client = await getClientForTherapist(clientId, req.dbUser.id, req.tenant!.organization.id);
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const notes = await db
    .select()
    .from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.clientId, clientId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ))
    .orderBy(sessionNotesTable.sessionDate);
  res.json({ notes });
});

router.post("/clients/:clientId/notes", async (req, res): Promise<void> => {
  const clientId = parseInt(Array.isArray(req.params.clientId) ? req.params.clientId[0] : req.params.clientId, 10);
  const client = await getClientForTherapist(clientId, req.dbUser.id, req.tenant!.organization.id);
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const { sessionDate, content, targetsAddressed, nextSteps, durationMinutes } = req.body;
  if (!sessionDate) {
    res.status(400).json({ error: "sessionDate is required" });
    return;
  }
  if (durationMinutes !== undefined && (!Number.isInteger(durationMinutes) || durationMinutes <= 0)) {
    res.status(400).json({ error: "durationMinutes must be a positive integer" });
    return;
  }
  const [note] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId: clientId }],
    () => tx
    .insert(sessionNotesTable)
    .values({
      organizationId: req.tenant!.organization.id,
      clientId,
      therapistId: req.dbUser.id,
      authorRole: req.tenant!.membership.role,
      sessionDate,
      content: content ?? "",
      targetsAddressed,
      nextSteps,
      durationMinutes,
    })
    .returning(),
  ));
  res.status(201).json({ note });
});

router.get("/clients/:clientId/notes/:noteId", async (req, res): Promise<void> => {
  const clientId = parseInt(Array.isArray(req.params.clientId) ? req.params.clientId[0] : req.params.clientId, 10);
  const noteId = parseInt(Array.isArray(req.params.noteId) ? req.params.noteId[0] : req.params.noteId, 10);
  const client = await getClientForTherapist(clientId, req.dbUser.id, req.tenant!.organization.id);
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const [note] = await db
    .select()
    .from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, clientId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ));
  if (!note) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  res.json({ note });
});

router.patch("/clients/:clientId/notes/:noteId", async (req, res): Promise<void> => {
  const clientId = parseInt(Array.isArray(req.params.clientId) ? req.params.clientId[0] : req.params.clientId, 10);
  const noteId = parseInt(Array.isArray(req.params.noteId) ? req.params.noteId[0] : req.params.noteId, 10);
  const client = await getClientForTherapist(clientId, req.dbUser.id, req.tenant!.organization.id);
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const { sessionDate, content, targetsAddressed, nextSteps, durationMinutes } = req.body;
  if (durationMinutes !== undefined && durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes <= 0)) {
    res.status(400).json({ error: "durationMinutes must be a positive integer or null" });
    return;
  }
  const [note] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId: clientId }],
    () => tx
    .update(sessionNotesTable)
    .set({
      ...(sessionDate && { sessionDate }),
      ...(content != null && { content }),
      targetsAddressed,
      nextSteps,
      ...(durationMinutes !== undefined && { durationMinutes }),
    })
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, clientId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ))
    .returning(),
  ));
  if (!note) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  res.json({ note });
});

router.delete("/clients/:clientId/notes/:noteId", async (req, res): Promise<void> => {
  const clientId = parseInt(Array.isArray(req.params.clientId) ? req.params.clientId[0] : req.params.clientId, 10);
  const noteId = parseInt(Array.isArray(req.params.noteId) ? req.params.noteId[0] : req.params.noteId, 10);
  const client = await getClientForTherapist(clientId, req.dbUser.id, req.tenant!.organization.id);

  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const [deleted] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId: clientId }],
    () => tx
    .delete(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, clientId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ))
    .returning(),
  ));
  if (!deleted) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  res.sendStatus(204);
});

export default router;
