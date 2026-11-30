import { Router, type IRouter } from "express";
import healthRouter from "./health";
import clientsRouter from "./clients";       // keep legacy /clients paths
import learnersRouter from "./learners";     // new /learners paths
import sessionNotesRouter from "./sessionNotes";
import learnerNotesRouter from "./learnerNotes";
import vbmappRouter from "./vbmapp";
import programsRouter from "./programs";
import programTemplatesRouter from "./programTemplates";
import aiNotesRouter from "./aiNotes";
import teamRouter from "./team";
import learnerAssignmentsRouter from "./learnerAssignments";
import dashboardRouter from "./dashboard";
import eidbiRouter from "./eidbi";
import meRouter from "./me";
import settingsRouter from "./settings";
import treatmentPlansRouter from "./treatmentPlans";
import platformOrganizationsRouter from "./platformOrganizations";
import licensingProvisioningRouter from "./licensingProvisioning";
import licensingWorkspaceRouter from "./licensingWorkspace";
import invitationAcceptanceRouter from "./invitationAcceptance";
import staffInvitationsRouter from "./staffInvitations";
import itpImportsRouter from "./itpImports";
import authorizationsRouter from "./authorizations";
import sessionNoteReportsRouter from "./sessionNoteReports";
import billingWorksheetRouter from "./billingWorksheet";
import staffHoursRouter from "./staffHours";
import portalRouter from "./portal";
import guardianAccessRouter from "./guardianAccess";
import airtableSyncRouter from "./airtableSync";
import authorizationNotificationsRouter from "./authorizationNotifications";
import appointmentsRouter from "./appointments";
import appointmentRemindersRouter from "./appointmentReminders";

const router: IRouter = Router();

router.use(healthRouter);
router.use(meRouter);

// These routes deliberately work without tenant membership. Keep them before
// the first clinical router: clinical route modules install pathless
// requireTenant middleware, which would otherwise reject these requests before
// Express reaches their handlers.
router.use(platformOrganizationsRouter);
router.use(licensingProvisioningRouter);
router.use(licensingWorkspaceRouter);
router.use(invitationAcceptanceRouter);
// Family portal: guardians are not organization members, so this must be
// registered before any router that installs pathless requireTenant.
router.use(portalRouter);

router.use(dashboardRouter);
router.use(clientsRouter);
router.use(learnersRouter);
router.use(sessionNotesRouter);
router.use(learnerNotesRouter);
router.use(authorizationsRouter);
router.use(authorizationNotificationsRouter);
router.use(appointmentsRouter);
router.use(appointmentRemindersRouter);
router.use(vbmappRouter);
router.use(programsRouter);
router.use(programTemplatesRouter);
router.use(aiNotesRouter);
router.use(teamRouter);
router.use(learnerAssignmentsRouter);
router.use(eidbiRouter);
router.use(settingsRouter);
router.use(treatmentPlansRouter);
router.use(staffInvitationsRouter);
router.use(itpImportsRouter);
router.use(billingWorksheetRouter);
router.use(staffHoursRouter);
router.use(guardianAccessRouter);
router.use(airtableSyncRouter);
router.use(sessionNoteReportsRouter);

export default router;
