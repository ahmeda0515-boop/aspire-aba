import { Router, type IRouter } from "express";
import { eq, inArray, and, max } from "drizzle-orm";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import {
  db,
  clientsTable,
  programsTable,
  programTrialsTable,
  sessionNotesTable,
  vbmappAssessmentsTable,
  vbmappDomainScoresTable,
  learnerAssignmentsTable,
  organizationMembershipsTable,
  usersTable,
  serviceAuthorizationsTable,
} from "@workspace/db";
import {
  calculateAuthorizationUtilizationFromMinutes,
} from "../lib/authorizationUtilization";
import { loadAuthorizationUsageMinutes } from "../lib/authorizationUtilizationRepository";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const MISSED_DAYS = 7; // days without a note = "missed"

router.get("/dashboard", async (req, res): Promise<void> => {

  const role = req.tenant!.membership.role;
  const userId = req.dbUser.id;
  const orgId = req.tenant!.organization.id;

  // ── 1. Learners (org-scoped, role-filtered) ──────────────────────────────
  let learners: (typeof clientsTable.$inferSelect)[];
  if (role === "rbt") {
    const rows = await db
      .select({
        id: clientsTable.id, therapistId: clientsTable.therapistId,
        organizationId: clientsTable.organizationId,
        name: clientsTable.name, dateOfBirth: clientsTable.dateOfBirth,
        diagnosis: clientsTable.diagnosis, notes: clientsTable.notes,
        createdAt: clientsTable.createdAt, updatedAt: clientsTable.updatedAt,
      })
      .from(clientsTable)
      .innerJoin(learnerAssignmentsTable, eq(learnerAssignmentsTable.learnerId, clientsTable.id))
      .where(and(eq(clientsTable.organizationId, orgId), eq(learnerAssignmentsTable.therapistId, userId)))
      .orderBy(clientsTable.name);
    learners = rows;
  } else {
    learners = await db.select().from(clientsTable)
      .where(eq(clientsTable.organizationId, orgId))
      .orderBy(clientsTable.name);
  }

  if (learners.length === 0) {
    res.json({ learners: [], missedNotes: [], teamSize: 0, authorizationUtilization: [] });
    return;
  }
  const learnerIds = learners.map((l) => l.id);

  // ── 2. Batch fetch everything ────────────────────────────────────────────
  // learnerIds are already org-scoped (from clientsTable filtered by orgId), and
  // every table below that carries organizationId is also filtered by orgId for
  // defense-in-depth. learner_assignments and vbmapp_domain_scores have no
  // organizationId column and are scoped via these org-derived parent ids.
  const [programs, noteDates, assessments, allScores, assignments, team, authorizations, usedMinutes] = await Promise.all([
    db.select().from(programsTable)
      .where(and(eq(programsTable.organizationId, orgId), inArray(programsTable.learnerId, learnerIds))),
    db.select({
      clientId: sessionNotesTable.clientId,
      therapistId: sessionNotesTable.therapistId,
      lastNoteDate: max(sessionNotesTable.sessionDate),
    }).from(sessionNotesTable)
      .where(and(eq(sessionNotesTable.organizationId, orgId), inArray(sessionNotesTable.clientId, learnerIds)))
      .groupBy(sessionNotesTable.clientId, sessionNotesTable.therapistId),
    db.select().from(vbmappAssessmentsTable)
      .where(and(eq(vbmappAssessmentsTable.organizationId, orgId), inArray(vbmappAssessmentsTable.learnerId, learnerIds)))
      .orderBy(vbmappAssessmentsTable.assessmentDate),
    // scores fetched below after we have assessment IDs
    Promise.resolve([] as (typeof vbmappDomainScoresTable.$inferSelect)[]),
    db.select().from(learnerAssignmentsTable).where(inArray(learnerAssignmentsTable.learnerId, learnerIds)),
    db.select({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      role: organizationMembershipsTable.role,
    }).from(organizationMembershipsTable)
      .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
      .where(and(
        eq(organizationMembershipsTable.organizationId, orgId),
        eq(organizationMembershipsTable.status, "active"),
      )),
    db.select().from(serviceAuthorizationsTable)
      .where(and(eq(serviceAuthorizationsTable.organizationId, orgId), inArray(serviceAuthorizationsTable.learnerId, learnerIds))),
    loadAuthorizationUsageMinutes(orgId, learnerIds),
  ]);

  // Fetch domain scores for those assessments
  const assessmentIds = assessments.map((a) => a.id);
  const scores = assessmentIds.length > 0
    ? await db.select().from(vbmappDomainScoresTable).where(inArray(vbmappDomainScoresTable.assessmentId, assessmentIds))
    : [];

  // ── 3. Build lookup maps ─────────────────────────────────────────────────
  const programsByLearner: Record<number, typeof programs> = {};
  for (const p of programs) {
    (programsByLearner[p.learnerId] ??= []).push(p);
  }

  // Last note date per learner (latest across all therapists)
  const lastNoteByLearner: Record<number, string> = {};
  const lastNoteByLearnerTherapist = new Map<string, string>();
  for (const n of noteDates) {
    const cur = lastNoteByLearner[n.clientId];
    if (n.lastNoteDate && (!cur || n.lastNoteDate > cur)) lastNoteByLearner[n.clientId] = n.lastNoteDate;
    if (n.lastNoteDate) {
      lastNoteByLearnerTherapist.set(`${n.clientId}:${n.therapistId}`, n.lastNoteDate);
    }
  }

  // Score map: assessmentId → scores[]
  const scoresByAssessment: Record<number, typeof scores> = {};
  for (const s of scores) {
    (scoresByAssessment[s.assessmentId] ??= []).push(s);
  }

  // VB-MAPP trend per learner: [{date, total}]
  const vbmappByLearner: Record<number, { date: string; total: number }[]> = {};
  for (const a of assessments) {
    const aScores = scoresByAssessment[a.id] ?? [];
    const total = aScores.reduce((s, x) => s + (x.level1 ?? 0) + (x.level2 ?? 0) + (x.level3 ?? 0), 0);
    (vbmappByLearner[a.learnerId] ??= []).push({ date: a.assessmentDate, total });
  }

  const teamById: Record<string, (typeof team)[number]> = {};
  for (const u of team) teamById[u.id] = u;

  const today = new Date();
  const daysSince = (dateStr: string) =>
    Math.floor((today.getTime() - new Date(dateStr + "T00:00:00").getTime()) / 86_400_000);

  // ── 4. Learner summaries ─────────────────────────────────────────────────
  const learnerSummaries = learners.map((l) => {
    const lp = programsByLearner[l.id] ?? [];
    const lastNote = lastNoteByLearner[l.id] ?? null;
    return {
      id: l.id,
      name: l.name,
      diagnosis: l.diagnosis,
      programs: {
        total: lp.length,
        active: lp.filter((p) => p.status === "active").length,
        mastered: lp.filter((p) => p.status === "mastered").length,
        onHold: lp.filter((p) => p.status === "on_hold").length,
        discontinued: lp.filter((p) => p.status === "discontinued").length,
      },
      lastNoteDate: lastNote,
      daysSinceLastNote: lastNote ? daysSince(lastNote) : null,
      vbmappTrend: vbmappByLearner[l.id] ?? [],
    };
  });

  // ── 5. Missed notes (per therapist-learner assignment) ───────────────────
  const missedNotes: {
    therapist: { id: string; name: string; role: string };
    learner: { id: number; name: string };
    lastNoteDate: string | null;
    daysSinceLastNote: number | null;
  }[] = [];

  for (const assign of assignments) {
    const learner = learners.find((l) => l.id === assign.learnerId);
    const therapist = teamById[assign.therapistId];
    if (!learner || !therapist) continue;

    // Last note by this specific therapist for this learner
    const therapistLastNote = lastNoteByLearnerTherapist.get(
      `${assign.learnerId}:${assign.therapistId}`,
    ) ?? null;

    const days = therapistLastNote ? daysSince(therapistLastNote) : null;
    if (days === null || days >= MISSED_DAYS) {
      const tName = therapist.firstName
        ? `${therapist.firstName}${therapist.lastName ? " " + therapist.lastName : ""}`
        : (therapist.email ?? "Unknown");
      missedNotes.push({
        therapist: { id: therapist.id, name: tName, role: therapist.role ?? "bcba" },
        learner: { id: learner.id, name: learner.name },
        lastNoteDate: therapistLastNote,
        daysSinceLastNote: days,
      });
    }
  }

  // Sort: never-logged first, then most stale
  missedNotes.sort((a, b) => {
    if (a.daysSinceLastNote === null && b.daysSinceLastNote === null) return 0;
    if (a.daysSinceLastNote === null) return -1;
    if (b.daysSinceLastNote === null) return 1;
    return b.daysSinceLastNote - a.daysSinceLastNote;
  });

  const todayString = today.toISOString().slice(0, 10);
  const authorizationUtilization = learners.map((learner) => ({
    learnerId: learner.id,
    learnerName: learner.name,
    utilization: calculateAuthorizationUtilizationFromMinutes(
      authorizations.filter((authorization) => authorization.learnerId === learner.id),
      usedMinutes,
      todayString,
    ),
  }));
  res.json({ learners: learnerSummaries, missedNotes, teamSize: team.length, authorizationUtilization });
});

export default router;
