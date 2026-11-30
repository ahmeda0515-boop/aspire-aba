import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { getAuth } from "@clerk/express";
import { and, asc, desc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import {
  appointmentParticipantsTable,
  appointmentsTable,
  db,
  guardianAccessTable,
  programTrialsTable,
  programsTable,
  treatmentPlanObjectivesTable,
  treatmentPlansTable,
  usersTable,
} from "@workspace/db";
import { fetchClerkIdentity, requireAuth } from "../middlewares/requireAuth";
import { resolveGuardianLearners, type GuardianLearner } from "../lib/guardianAccess";
import { buildPortalGoals, staffDisplayName } from "../lib/portalSummary";

/**
 * Family portal (read-only).
 *
 * These routes deliberately do not use requireTenant: guardians are not
 * organization members. Access comes only from active guardian_access grants,
 * resolved on every request, and every learner lookup is checked against that
 * list. An unknown or unauthorized learner is a 404 so the portal never
 * confirms that a learner exists.
 */
const router: IRouter = Router();

declare global {
  namespace Express {
    interface Request {
      guardianLearners?: GuardianLearner[];
    }
  }
}

const APPOINTMENT_WINDOW_DAYS = 60;
const TRIAL_LOOKBACK_DAYS = 120;

async function loadGuardianLearners(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const clerkUserId = getAuth(req)?.userId;
    req.guardianLearners = await resolveGuardianLearners(
      req.dbUser,
      async () => (clerkUserId ? fetchClerkIdentity(clerkUserId) : null),
    );
    next();
  } catch (error) {
    next(error);
  }
}

router.use("/portal", requireAuth, loadGuardianLearners);

const today = () => new Date().toISOString().slice(0, 10);

router.get("/portal/me", (req, res): void => {
  res.json({
    learners: req.guardianLearners!.map(({ learnerId, learnerName, organizationName, relationship }) => ({
      learnerId, learnerName, organizationName, relationship,
    })),
  });
});

router.get("/portal/learners/:learnerId", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  const access = req.guardianLearners!.find((item) => item.learnerId === learnerId);
  if (!access) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const orgId = access.organizationId;
  const now = new Date();
  const windowEnd = new Date(now.getTime() + APPOINTMENT_WINDOW_DAYS * 86_400_000);
  const trialsFrom = new Date(now.getTime() - TRIAL_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);

  const [appointments, programs, [plan]] = await Promise.all([
    db.select({
      id: appointmentsTable.id,
      title: appointmentsTable.title,
      serviceType: appointmentsTable.serviceType,
      startsAt: appointmentsTable.startsAt,
      endsAt: appointmentsTable.endsAt,
      timezone: appointmentsTable.timezone,
      location: appointmentsTable.location,
    }).from(appointmentsTable)
      .where(and(
        eq(appointmentsTable.organizationId, orgId),
        eq(appointmentsTable.learnerId, learnerId),
        ne(appointmentsTable.status, "cancelled"),
        gte(appointmentsTable.endsAt, now),
        lt(appointmentsTable.startsAt, windowEnd),
      ))
      .orderBy(asc(appointmentsTable.startsAt)),
    db.select({
      id: programsTable.id,
      name: programsTable.name,
      domain: programsTable.domain,
      targetDescription: programsTable.targetDescription,
      status: programsTable.status,
      masteryPct: programsTable.masteryPct,
      startDate: programsTable.startDate,
      masteredDate: programsTable.masteredDate,
    }).from(programsTable)
      .where(and(
        eq(programsTable.organizationId, orgId),
        eq(programsTable.learnerId, learnerId),
        inArray(programsTable.status, ["active", "mastered"]),
      )),
    db.select({
      id: treatmentPlansTable.id,
      effectiveDate: treatmentPlansTable.effectiveDate,
      reviewDate: treatmentPlansTable.reviewDate,
      longTermGoals: treatmentPlansTable.longTermGoals,
    }).from(treatmentPlansTable)
      .where(and(
        eq(treatmentPlansTable.organizationId, orgId),
        eq(treatmentPlansTable.learnerId, learnerId),
        eq(treatmentPlansTable.status, "approved"),
      ))
      .orderBy(desc(treatmentPlansTable.effectiveDate), desc(treatmentPlansTable.id))
      .limit(1),
  ]);

  const programIds = programs.map((program) => program.id);
  const appointmentIds = appointments.map((appointment) => appointment.id);
  const [trials, staff, objectives] = await Promise.all([
    programIds.length === 0 ? [] : db.select({
      programId: programTrialsTable.programId,
      sessionDate: programTrialsTable.sessionDate,
      correct: programTrialsTable.correct,
      incorrect: programTrialsTable.incorrect,
      prompted: programTrialsTable.prompted,
    }).from(programTrialsTable)
      .where(and(
        eq(programTrialsTable.organizationId, orgId),
        eq(programTrialsTable.learnerId, learnerId),
        inArray(programTrialsTable.programId, programIds),
        gte(programTrialsTable.sessionDate, trialsFrom),
      )),
    appointmentIds.length === 0 ? Promise.resolve([] as { appointmentId: number; firstName: string | null; lastName: string | null }[]) : db.select({
      appointmentId: appointmentParticipantsTable.appointmentId,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
    }).from(appointmentParticipantsTable)
      .innerJoin(usersTable, eq(usersTable.id, appointmentParticipantsTable.userId))
      .where(inArray(appointmentParticipantsTable.appointmentId, appointmentIds)),
    plan ? db.select({
      objective: treatmentPlanObjectivesTable.objective,
      status: treatmentPlanObjectivesTable.status,
    }).from(treatmentPlanObjectivesTable)
      .where(and(
        eq(treatmentPlanObjectivesTable.planId, plan.id),
        ne(treatmentPlanObjectivesTable.status, "discontinued"),
      ))
      .orderBy(asc(treatmentPlanObjectivesTable.sortOrder)) : [],
  ]);

  await db.update(guardianAccessTable)
    .set({ lastViewedAt: now })
    .where(eq(guardianAccessTable.id, access.accessId));

  res.json({
    learner: { id: learnerId, name: access.learnerName },
    organizationName: access.organizationName,
    appointments: appointments.map((appointment) => ({
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      timezone: appointment.timezone,
      serviceType: appointment.serviceType,
      title: appointment.title,
      location: appointment.location,
      staff: staff
        .filter((person) => person.appointmentId === appointment.id)
        .map(staffDisplayName),
    })),
    goals: buildPortalGoals(programs, trials, today()),
    treatmentPlan: plan
      ? {
        effectiveDate: plan.effectiveDate,
        reviewDate: plan.reviewDate,
        longTermGoals: plan.longTermGoals,
        objectives: objectives,
      }
      : null,
  });
});

export default router;
