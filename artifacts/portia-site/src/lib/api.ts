// Typed fetch helpers for app API calls
import type { LearnerAuthorizationUtilization } from "@workspace/api-client-react";

const BASE = "/api";

type AuthTokenGetter = () => Promise<string | null>;
type AuthSessionInvalidHandler = () => Promise<void> | void;

let authTokenGetter: AuthTokenGetter | null = null;
let authSessionInvalidHandler: AuthSessionInvalidHandler | null = null;
let sessionInvalidation: Promise<void> | null = null;
let sessionInvalidated = false;

/**
 * Raised after Clerk has confirmed that the browser session is no longer
 * usable. Callers should not retry this error: the app is signing the user out.
 */
export class SessionInvalidError extends Error {
  constructor() {
    super("Your session has expired. Please sign in again.");
    this.name = "SessionInvalidError";
  }
}

export function setAuthTokenGetter(getter: AuthTokenGetter | null): void {
  authTokenGetter = getter;
}

/**
 * Lets the app shell cleanly sign the user out after a terminal Clerk session
 * failure without coupling this API module to Clerk's React hooks.
 */
export function setAuthSessionInvalidHandler(
  handler: AuthSessionInvalidHandler | null,
): void {
  authSessionInvalidHandler = handler;
}

/** Reset the one-shot guard after Clerk establishes a new signed-in session. */
export function resetAuthSessionInvalidation(): void {
  sessionInvalidation = null;
  sessionInvalidated = false;
}

function isTerminalClerkSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const clerkError = error as {
    status?: unknown;
    errors?: Array<{ code?: unknown }>;
  };
  const status = Number(clerkError.status);
  if (status === 400 || status === 401 || status === 403) return true;

  return clerkError.errors?.some(({ code }) =>
    [
      "session_expired",
      "session_not_found",
      "session_revoked",
      "session_token_invalid",
    ].includes(String(code)),
  ) ?? false;
}

async function invalidateSessionOnce(): Promise<void> {
  if (!sessionInvalidation) {
    // Stop all subsequent callers from asking Clerk for another token before
    // signOut clears the stale browser session.
    sessionInvalidated = true;
    authTokenGetter = null;
    sessionInvalidation = Promise.resolve()
      .then(() => authSessionInvalidHandler?.())
      .catch(() => undefined);
  }

  await sessionInvalidation;
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (sessionInvalidated) {
    throw new SessionInvalidError();
  }

  const headers = new Headers(init?.headers);
  let token: string | null = null;
  try {
    token = authTokenGetter ? await authTokenGetter() : null;
  } catch (error) {
    if (!isTerminalClerkSessionError(error)) throw error;
    await invalidateSessionOnce();
    throw new SessionInvalidError();
  }

  if (token && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${token}`);
  }

  return fetch(input, {
    ...init,
    credentials: init?.credentials ?? "include",
    headers,
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authorizedFetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!res.ok) {
    if (res.status === 401) {
      await invalidateSessionOnce();
      throw new SessionInvalidError();
    }

    const body = await res.json().catch(() => ({}));
    throw new ApiError(
      (body as { error?: string; message?: string }).error ??
        (body as { message?: string }).message ??
        `HTTP ${res.status}`,
      res.status,
    );
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type AuthUser = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  role: string; // admin | bcba | rbt
  btLevel: string | null; // '1' | '2' | null
};

export type MeResponse = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  platformAdmin: boolean;
  licensingWorkspace: {
    organizationId: number;
    organizationName: string;
  } | null;
  tenantState:
    | "active"
    | "unattached"
    | "pending"
    | "deactivated"
    | "org_suspended"
    | "org_archived";
  tenant: {
    organizationId: number;
    organizationName: string;
    orgStatus: string;
    membershipStatus: string;
    role: string;
    seatLimit: number;
    activeSeats: number;
    accessFingerprint: string;
  } | null;
};

export type Organization = {
  id: number;
  name: string;
  status: "active" | "suspended" | "archived";
  seatLimit: number;
  isSample: boolean;
  isOperatingOrganization?: boolean;
  activeSeats: number;
  archivedAt?: string | null;
  archivedByUserId?: string | null;
  createdAt: string;
};

export type Invitation = {
  id: number;
  organizationId: number;
  email: string;
  role: string;
  intendedBtLevel: string | null;
  status: string;
  invitedByUserId: string | null;
  acceptedMembershipId: number | null;
  clerkInvitationId: string | null;
  expiresAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OrgAudit = {
  id: number;
  organizationId: number;
  organizationName: string | null;
  actorUserId: string | null;
  actorName: string;
  eventType: string;
  beforeState: any;
  afterState: any;
  createdAt: string;
};

export type LicensingWorkspace = {
  organizationId: number;
  organizationName: string;
  organizationStatus: string;
  seatLimit: number;
  activeSeats: number;
  availableSeats: number;
  createdAt: string;
};

export type PreferredLanguage = "english" | "somali" | "spanish" | "other";

export const PREFERRED_LANGUAGE_LABELS: Record<PreferredLanguage, string> = {
  english: "English",
  somali: "Somali",
  spanish: "Spanish",
  other: "Other",
};

/** Editable payer, guardian and EIDBI compliance fields on a learner. */
export type LearnerProfile = {
  /** Payer fields are omitted from the API response for RBTs. */
  maMemberId?: string | null;
  primaryPayer?: string | null;
  secondaryPayer?: string | null;
  secondaryMemberId?: string | null;
  guardianName: string | null;
  guardianRelationship: string | null;
  guardianPhone: string | null;
  guardianEmail: string | null;
  preferredLanguage: PreferredLanguage | null;
  cmdeDate: string | null;
  cmdeProvider: string | null;
  itpEffectiveDate: string | null;
  consentSignedDate: string | null;
  /** Synced from Airtable; read-only in Portia. */
  clientStatus?: "active" | "intake" | "on_hold" | "discharged" | null;
  serviceStartDate?: string | null;
  serviceSetting?: "center" | "home" | "community" | "hybrid" | null;
  transportationNeeded?: boolean | null;
  dietaryFormOnFile?: boolean | null;
};

export type Learner = {
  id: number;
  therapistId: string;
  name: string;
  dateOfBirth: string | null;
  diagnosis: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
} & LearnerProfile;

export type ComplianceStatus = "ok" | "due_soon" | "overdue" | "missing";

export type LearnerComplianceItem = {
  item: "cmde" | "itp_review" | "consent" | "ma_member_id";
  label: string;
  status: ComplianceStatus;
  lastDate: string | null;
  dueDate: string | null;
  daysUntilDue: number | null;
};

export type LearnerComplianceSummary = {
  learnerId: number;
  learnerName: string;
  items: LearnerComplianceItem[];
};

type LearnerWrite = {
  name: string;
  dateOfBirth: string | null;
  diagnosis: string | null;
  notes: string | null;
} & { [K in keyof LearnerProfile]-?: LearnerProfile[K] };

/** @deprecated use Learner */
export type Client = Learner;

export type SessionNote = {
  id: number;
  clientId: number;
  therapistId: string;
  sessionDate: string;
  content: string;
  targetsAddressed: string | null;
  nextSteps: string | null;
  durationMinutes: number | null;
  programIds: number[];
  billingCodes: string[];
  signature: string | null;
  status: "draft" | "submitted" | null;
  appointmentId: number | null;
  submittedAt: string | null;
  appointmentEndAtSnapshot: string | null;
  isLate: boolean | null;
  submissionStatus: "draft" | "submitted" | "unknown";
  lateStatus: "late" | "on_time" | "unknown";
  appointmentLinkage: "linked" | "unlinked";
  createdAt: string;
  updatedAt: string;
};

export type VbmappDomainScore = {
  id: number;
  assessmentId: number;
  domain: string;
  level1: number;
  level2: number;
  level3: number;
};

export type VbmappAssessment = {
  id: number;
  learnerId: number;
  assessorId: string;
  assessmentDate: string;
  notes: string | null;
  scores?: VbmappDomainScore[];
  createdAt: string;
  updatedAt: string;
};

export type Program = {
  id: number;
  learnerId: number;
  therapistId: string;
  name: string;
  domain: string | null;
  targetDescription: string | null;
  promptLevel: string | null;
  masteryCriteria: string | null;
  masteryPct: number | null;
  masterySessions: number | null;
  phase: string | null;
  status: string;
  notes: string | null;
  startDate: string | null;
  masteredDate: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProgramTrial = {
  id: number;
  programId: number;
  learnerId: number;
  therapistId: string;
  sessionDate: string;
  correct: number;
  incorrect: number;
  prompted: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EidbiTherapistSummary = {
  therapist: { id: string; email: string | null; firstName: string | null; lastName: string | null };
  /** Hours used for the mandate: note hours, or the manual entry when one exists. */
  directHours: number;
  directHoursSource: "notes" | "manual";
  /** Submitted direct-service (97153/97154) session note hours. */
  noteHours: number;
  /** Direct-service hours in notes that are still drafts (not counted). */
  draftNoteHours: number;
  /** Manual entries for the period, which replace note hours. */
  manualHours: number | null;
  supHours: number;
  requiredSupHours: number;
  compliant: boolean;
  shortfallHours: number;
  ratio: number;
};

export type EidbiSummaryResponse = {
  summary: EidbiTherapistSummary[];
  periodStart: string;
  periodEnd: string;
  mandateRatio: number;
  directServiceCodes: string[];
};

export type EidbiDirectHoursEntry = {
  id: number;
  therapistId: string;
  loggedById: string;
  periodStart: string;
  periodEnd: string;
  directHours: string;
  notes: string | null;
  createdAt: string;
};

export type EidbiSupervisionEntry = {
  id: number;
  supervisorId: string;
  superviseeId: string;
  supervisionDate: string;
  durationMinutes: number;
  supervisionType: string;
  notes: string | null;
  createdAt: string;
};

export type EidbiDirectSession = {
  id: number;
  sessionDate: string;
  learnerId: number;
  learnerName: string;
  durationMinutes: number;
  submitted: boolean;
};

export type EidbiTherapistDetail = {
  directHours: EidbiDirectHoursEntry[];
  supervisionLogs: EidbiSupervisionEntry[];
  directSessions: EidbiDirectSession[];
  periodStart: string;
  periodEnd: string;
};

export type AirtableClientResolution =
  | { type: "linked"; learnerId: number; learnerName: string; source: "saved" | "decision" }
  | { type: "create"; name: string }
  | { type: "ignored" }
  | { type: "unmatched"; suggestedLearnerId: number | null };

export type AirtableClientDecision =
  | { action: "link"; learnerId: number }
  | { action: "create"; name: string }
  | { action: "ignore" };

export type AirtableSyncDecisions = {
  clients?: Record<string, AirtableClientDecision>;
  authorizationCodes?: Record<string, string>;
};

export type AirtableSyncPlan = {
  clients: {
    airtableId: string;
    code: string | null;
    status: string | null;
    payer: string | null;
    startDate: string | null;
    serviceSetting: string | null;
    cmdeDate: string | null;
    itpDate: string | null;
    resolution: AirtableClientResolution;
    assignTherapistIds: string[];
  }[];
  staff: {
    airtableId: string;
    name: string;
    email: string | null;
    role: string | null;
    status: string | null;
    memberUserId: string | null;
    memberRole: string | null;
    invitation: { role: "bcba" } | { role: "rbt"; btLevel: "1" | "2" } | null;
  }[];
  authorizations: {
    airtableId: string;
    authNumber: string | null;
    clientCode: string | null;
    startDate: string | null;
    endDate: string | null;
    unitsApproved: number | null;
    serviceCode: string | null;
    existingAuthorizationId: number | null;
    blocked: "incomplete_in_airtable" | "client_not_matched" | "needs_service_code" | null;
  }[];
  conflicts: { learnersLinkedTwice: number[] };
  summary: {
    clients: { total: number; linked: number; toCreate: number; ignored: number; unmatched: number };
    staff: { total: number; inPortia: number; canInvite: number };
    authorizations: { total: number; ready: number; needsServiceCode: number; clientNotMatched: number; incomplete: number };
    supervision: { total: number; ready: number; staffNotInPortia: number; incomplete: number };
  };
};

export type AirtableSyncResult = {
  learnersCreated: number;
  learnersUpdated: number;
  clientsIgnored: number;
  assignmentsAdded: number;
  staffSynced: number;
  authorizationsCreated: number;
  authorizationsUpdated: number;
  supervisionCreated: number;
  supervisionUpdated: number;
  skipped: { clientsUnmatched: number; authorizations: number; supervision: number };
};

export type StaffRosterEntry = {
  id: number;
  name: string;
  email: string | null;
  role: string | null;
  status: string | null;
  hireDate: string | null;
  backgroundStudyStatus: string | null;
  backgroundStudyDate: string | null;
  cprExpiresOn: string | null;
  firstAidExpiresOn: string | null;
  annualTrainingHours: string | null;
  providesObservationDirection: boolean;
  lastSyncedAt: string;
};

export type GuardianAccessGrant = {
  id: number;
  learnerId: number;
  email: string;
  guardianName: string | null;
  relationship: string | null;
  status: "active" | "revoked";
  /** True once the guardian has signed in and the grant is bound to their account. */
  claimed: boolean;
  grantedAt: string;
  claimedAt: string | null;
  lastViewedAt: string | null;
  revokedAt: string | null;
};

export type PortalLearnerLink = {
  learnerId: number;
  learnerName: string;
  organizationName: string;
  relationship: string | null;
};

export type PortalGoal = {
  id: number;
  name: string;
  domain: string | null;
  description: string | null;
  status: "active" | "mastered";
  masteryPct: number | null;
  startDate: string | null;
  masteredDate: string | null;
  progress: { date: string; percentCorrect: number }[];
};

export type PortalLearnerSummary = {
  learner: { id: number; name: string };
  organizationName: string;
  appointments: {
    startsAt: string;
    endsAt: string;
    timezone: string;
    serviceType: AppointmentServiceType;
    title: string;
    location: string | null;
    staff: string[];
  }[];
  goals: PortalGoal[];
  treatmentPlan: {
    effectiveDate: string;
    reviewDate: string | null;
    longTermGoals: string | null;
    objectives: { objective: string; status: string }[];
  } | null;
};

export type StaffHoursRow = {
  staffId: string;
  name: string;
  email: string | null;
  role: string;
  sessionMinutes: number;
  sessionCount: number;
  minutesByCode: { code: string; minutes: number }[];
  meetingMinutes: number;
  payableMinutes: number;
  draftNoteMinutes: number;
  undocumentedAppointmentMinutes: number;
  undocumentedAppointmentCount: number;
  missingDurationNoteCount: number;
  supervisionGivenMinutes: number;
  supervisionReceivedMinutes: number;
  weeks: { weekStart: string; payableMinutes: number; overtime: boolean }[];
};

export type StaffHoursReport = {
  dateFrom: string;
  dateTo: string;
  staff: StaffHoursRow[];
  totals: {
    payableMinutes: number;
    draftNoteMinutes: number;
    undocumentedAppointmentMinutes: number;
    overtimeStaff: number;
  };
};

export type TeamMember = {
  id: string;
  membershipId: number;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  role: string;
  btLevel: string | null;
  credentialNumber: string | null;
  credentialExpiresOn: string | null;
  status: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  caseload?: Array<{ id: number; name: string }>;
};

export type ComplianceAuditEvent = {
  id: number;
  actorUserId: string | null;
  actorName: string;
  targetUserId: string | null;
  targetName: string;
  eventType: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  createdAt: string;
};

export type TreatmentPlanObjective = {
  id: number;
  planId: number;
  objective: string;
  targetBehavior: string | null;
  masteryNotes: string | null;
  status: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type TreatmentPlanStatus = "draft" | "ready_for_review" | "approved" | "superseded";
export type TreatmentPlan = {
  id: number;
  learnerId: number;
  createdById: string;
  version: number;
  status: TreatmentPlanStatus;
  effectiveDate: string;
  assignedBcbaId: string | null;
  assignedBcbaName: string | null;
  reviewDate: string | null;
  renewalDate: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  signature: string | null;
  longTermGoals: string | null;
  behaviorTargets: string | null;
  teachingMethods: string | null;
  reinforcementStrategies: string | null;
  dataCollectionMethod: string | null;
  notes: string | null;
  objectives?: TreatmentPlanObjective[];
  events?: TreatmentPlanEvent[];
  createdAt: string;
  updatedAt: string;
};

export type TreatmentPlanInput = {
  effectiveDate: string;
  status?: TreatmentPlanStatus;
  assignedBcbaId?: string | null;
  reviewDate?: string | null;
  renewalDate?: string | null;
  longTermGoals?: string | null;
  behaviorTargets?: string | null;
  teachingMethods?: string | null;
  reinforcementStrategies?: string | null;
  dataCollectionMethod?: string | null;
  notes?: string | null;
  objectives?: Array<{ objective: string; targetBehavior?: string | null; masteryNotes?: string | null; status?: string; sortOrder?: number }>;
};

export type TreatmentPlanReminder = {
  learnerId: number;
  learnerName: string;
  planId: number;
  version: number;
  reminderType: "review" | "renewal";
  dueDate: string;
  daysUntilDue: number;
  assignedBcbaId: string | null;
  assignedBcbaName: string | null;
};
export type LearnerDashboardItem = {
  id: number;
  name: string;
  diagnosis: string | null;
  programs: { total: number; active: number; mastered: number; onHold: number; discontinued: number };
  lastNoteDate: string | null;
  daysSinceLastNote: number | null;
  vbmappTrend: { date: string; total: number }[];
};

export type MissedNote = {
  therapist: { id: string; name: string; role: string };
  learner: { id: number; name: string };
  lastNoteDate: string | null;
  daysSinceLastNote: number | null;
};

export type DashboardData = {
  learners: LearnerDashboardItem[];
  missedNotes: MissedNote[];
  teamSize: number;
  authorizationUtilization: LearnerAuthorizationUtilization[];
};

export type AllProgramItem = {
  id: number;
  learnerId: number;
  learnerName: string;
  assignedTherapistIds: string[];
  name: string;
  domain: string | null;
  status: string;
  masteryPct: number | null;
  masterySessions: number | null;
  latestTrialPct: number | null;
  totalTrials: number;
  sessionsMetSoFar: number;
  sessionsNeeded: number | null;
  isCloseToMastery: boolean;
};

export type ProgramTemplate = {
  id: number;
  name: string;
  category: string;
  method: string;
  description: string;
  notes: string | null;
  isActive: boolean;
  curriculum: string | null;
  skillArea: string | null;
  targetBehavior: string | null;
  teachingProcedure: string | null;
  materials: string | null;
  isBuiltIn: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ClinicSettings = {
  clinicName: string | null;
  logoData: string | null;
};

export type AppointmentStatus = "scheduled" | "completed" | "cancelled";
export type AppointmentRecurrence = "none" | "weekly";
export type AppointmentScope = "occurrence" | "future" | "series";
export const APPOINTMENT_SERVICE_TYPES = [
  "direct_therapy",
  "bcba_supervision",
  "caregiver_training",
  "assessment",
  "treatment_planning",
  "team_meeting",
  "observation",
  "direction",
  "other",
] as const;
export type AppointmentServiceType = typeof APPOINTMENT_SERVICE_TYPES[number];
export const APPOINTMENT_SERVICE_TYPE_LABELS: Record<AppointmentServiceType, string> = {
  direct_therapy: "Direct Therapy",
  bcba_supervision: "BCBA Supervision",
  caregiver_training: "Caregiver Training",
  assessment: "Assessment",
  treatment_planning: "Treatment Planning",
  team_meeting: "Team Meeting",
  observation: "Observation",
  direction: "Direction",
  other: "Other",
};

export type AppointmentParticipant = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
};

export type Appointment = {
  id: number;
  learnerId: number;
  learnerName: string;
  serviceType: AppointmentServiceType;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus;
  recurrenceSeriesId: string | null;
  /** ISO weekday numbers, Sunday = 0 through Saturday = 6. */
  recurrenceWeekdays?: number[];
  participants: AppointmentParticipant[];
  createdAt: string;
  updatedAt: string;
};

export type AppointmentCreateInput = {
  learnerId: number;
  serviceType: AppointmentServiceType;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string;
  notes?: string;
  participantIds: string[];
  recurrence: AppointmentRecurrence;
  recurrenceUntil?: string;
  recurrenceWeekdays?: number[];
};

export type AppointmentUpdateInput = Partial<
  Pick<
    AppointmentCreateInput,
    "learnerId" | "serviceType" | "title" | "startsAt" | "endsAt" | "timezone" | "location" | "notes" | "participantIds"
  > & { status: AppointmentStatus }
> & { scope?: AppointmentScope };

export type AppointmentReminderPreference = {
  enabled: boolean;
  leadMinutes: number;
  updatedAt: string | null;
};

export type AppointmentReminderDelivery = {
  id: number;
  appointmentId: number;
  title: string;
  learnerName: string;
  participantName: string;
  recipient: string | null;
  startsAt: string;
  scheduledFor: string;
  status: "pending" | "retrying" | "sent" | "cancelled" | "failed" |
    "awaiting_reconciliation" | "reconciled_delivered" | "reconciled_not_delivered";
  attemptCount: number;
  providerMessageId: string | null;
  lastError: string | null;
  sentAt: string | null;
  cancelledAt: string | null;
  failedAt: string | null;
  createdAt: string;
};

export const api = {
  auth: {
    me: () => request<MeResponse>("/me"),
    /** @deprecated legacy endpoint kept for reference */
    user: () => request<{ user: AuthUser | null }>("/auth/user"),
  },
  platform: {
    organizations: {
      list: () => request<{ organizations: Organization[] }>("/platform/organizations"),
      get: (id: number) => request<Organization>(`/platform/organizations/${id}`),
      create: (data: { name: string; status?: string; seatLimit: number; firstAdminEmail: string }) =>
        request<Organization & { invitation: Invitation }>("/platform/organizations", { method: "POST", body: JSON.stringify(data) }),
      update: (id: number, data: { status?: string; seatLimit?: number }) =>
        request<Organization>(`/platform/organizations/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
      markSample: (id: number, confirmationName: string) =>
        request<Organization>(`/platform/organizations/${id}/mark-sample`, {
          method: "POST",
          body: JSON.stringify({ confirmationName }),
        }),
      archive: (id: number, confirmationName: string) =>
        request<Organization>(`/platform/organizations/${id}/archive`, {
          method: "POST",
          body: JSON.stringify({ confirmationName }),
        }),
      delete: (id: number) =>
        request<{ deletedOrganizationId: number; deletedOrganizationName: string }>(
          `/platform/organizations/${id}`,
          { method: "DELETE" },
        ),
      invitations: {
        list: (id: number) => request<{ invitations: Invitation[] }>(`/platform/organizations/${id}/invitations`),
        resend: (orgId: number, invId: number) =>
          request<{ invitation: Invitation }>(`/platform/organizations/${orgId}/invitations/${invId}/resend`, { method: "POST" }),
      },
      audit: {
        list: (id: number) => request<{ events: OrgAudit[] }>(`/platform/organizations/${id}/audit`),
      }
    }
  },
  licensing: {
    workspace: {
      get: () => request<LicensingWorkspace>("/licensing/workspace"),
      updateSeatLimit: (seatLimit: number) =>
        request<LicensingWorkspace>("/licensing/workspace", {
          method: "PATCH",
          body: JSON.stringify({ seatLimit }),
        }),
      audit: () =>
        request<{ events: OrgAudit[] }>("/licensing/workspace/audit"),
    },
  },
  invitations: {
    staff: {
      list: () => request<{ invitations: Invitation[] }>("/invitations/staff"),
      create: (data: { email: string; role: string; btLevel?: string }) =>
        request<{ invitation: Invitation }>("/invitations/staff", { method: "POST", body: JSON.stringify(data) }),
      resend: (id: number) => request<{ invitation: Invitation }>(`/invitations/staff/${id}/resend`, { method: "POST" }),
    },
    accept: () => request<{ organizationId: number; role: string; status: string; idempotent?: boolean }>("/invitations/accept", { method: "POST" }),
  },
  dashboard: {
    get: () => request<DashboardData>("/dashboard"),
  },
  clients: {
    list: () => request<{ clients: Learner[] }>("/clients"),
    get: (id: number) => request<{ client: Learner }>(`/clients/${id}`),
    create: (data: { name: string; dateOfBirth?: string; diagnosis?: string; notes?: string }) =>
      request<{ client: Learner }>("/clients", { method: "POST", body: JSON.stringify(data) }),
    update: (id: number, data: Partial<{ name: string; dateOfBirth: string | null; diagnosis: string | null; notes: string | null }>) =>
      request<{ client: Learner }>(`/clients/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    delete: (id: number) => request<void>(`/clients/${id}`, { method: "DELETE" }),
  },
  learners: {
    list: () => request<{ learners: Learner[] }>("/learners"),
    get: (id: number) => request<{ learner: Learner; compliance?: LearnerComplianceItem[] }>(`/learners/${id}`),
    compliance: () => request<{ learners: LearnerComplianceSummary[] }>("/learners/compliance"),
    create: (data: { name: string; dateOfBirth?: string; diagnosis?: string; notes?: string }) =>
      request<{ learner: Learner }>("/learners", { method: "POST", body: JSON.stringify(data) }),
    update: (id: number, data: Partial<LearnerWrite>) =>
      request<{ learner: Learner }>(`/learners/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    delete: (id: number) => request<void>(`/learners/${id}`, { method: "DELETE" }),
    appointments: (id: number, params: { from: string; to: string }) => {
      const query = new URLSearchParams(params).toString();
      return request<{ appointments: Appointment[] }>(`/learners/${id}/appointments?${query}`);
    },
  },
  appointments: {
    list: (params: { from: string; to: string; learnerId?: number; serviceTypes?: AppointmentServiceType[] }) => {
      const query = new URLSearchParams({
        from: params.from,
        to: params.to,
        ...(params.learnerId != null ? { learnerId: String(params.learnerId) } : {}),
        ...(params.serviceTypes?.length ? { serviceTypes: params.serviceTypes.join(",") } : {}),
      }).toString();
      return request<{ appointments: Appointment[] }>(`/appointments?${query}`);
    },
    create: (data: AppointmentCreateInput) =>
      request<{ appointments: Appointment[] }>("/appointments", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    update: (id: number, data: AppointmentUpdateInput) =>
      request<{ appointment: Appointment }>(`/appointments/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    delete: (id: number, scope: AppointmentScope = "occurrence") =>
      request<void>(`/appointments/${id}?scope=${scope}`, { method: "DELETE" }),
    reminders: {
      preferences: () =>
        request<AppointmentReminderPreference>("/appointment-reminders/preferences"),
      updatePreferences: (data: Pick<AppointmentReminderPreference, "enabled" | "leadMinutes">) =>
        request<AppointmentReminderPreference>("/appointment-reminders/preferences", {
          method: "PUT",
          body: JSON.stringify(data),
        }),
      deliveries: () =>
        request<{ deliveries: AppointmentReminderDelivery[] }>("/appointment-reminders/deliveries"),
      reconcile: (id: number, data: { outcome: "delivered" | "not_delivered"; note?: string }) =>
        request<{ id: number; outcome: string; reconciledAt: string }>(
          `/appointment-reminders/deliveries/${id}/reconciliation`,
          { method: "PUT", body: JSON.stringify(data) },
        ),
    },
  },
  notes: {
    list: (learnerId: number) => request<{ notes: SessionNote[] }>(`/learners/${learnerId}/notes`),
    get: (learnerId: number, noteId: number) =>
      request<{ note: SessionNote }>(`/learners/${learnerId}/notes/${noteId}`),
    create: (learnerId: number, data: { sessionDate: string; content?: string; targetsAddressed?: string; nextSteps?: string; durationMinutes?: number; programIds?: number[]; billingCodes?: string[]; signature?: string | null; status?: "draft" | "submitted"; appointmentId?: number | null }) =>
      request<{ note: SessionNote }>(`/learners/${learnerId}/notes`, { method: "POST", body: JSON.stringify(data) }),
    update: (learnerId: number, noteId: number, data: Partial<{ sessionDate: string; content: string; targetsAddressed: string | null; nextSteps: string | null; durationMinutes: number | null; programIds: number[]; billingCodes: string[]; signature: string | null; status: "draft" | "submitted"; appointmentId: number | null }>) =>
      request<{ note: SessionNote }>(`/learners/${learnerId}/notes/${noteId}`, { method: "PATCH", body: JSON.stringify(data) }),
    submit: (learnerId: number, noteId: number, signature?: string | null) =>
      request<{ note: SessionNote }>(`/learners/${learnerId}/notes/${noteId}/submit`, {
        method: "POST",
        body: JSON.stringify(signature === undefined ? {} : { signature }),
      }),
    delete: (learnerId: number, noteId: number) =>
      request<void>(`/learners/${learnerId}/notes/${noteId}`, { method: "DELETE" }),
  },
  vbmapp: {
    list: (learnerId: number) => request<{ assessments: VbmappAssessment[] }>(`/learners/${learnerId}/vbmapp`),
    get: (learnerId: number, assessmentId: number) =>
      request<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp/${assessmentId}`),
    create: (learnerId: number, data: { assessmentDate: string; notes?: string; scores: Record<string, { level1: number; level2: number; level3: number }> }) =>
      request<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp`, { method: "POST", body: JSON.stringify(data) }),
    update: (learnerId: number, assessmentId: number, data: { assessmentDate?: string; notes?: string; scores?: Record<string, { level1: number; level2: number; level3: number }> }) =>
      request<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp/${assessmentId}`, { method: "PATCH", body: JSON.stringify(data) }),
    delete: (learnerId: number, assessmentId: number) =>
      request<void>(`/learners/${learnerId}/vbmapp/${assessmentId}`, { method: "DELETE" }),
  },
  programs: {
    listAll: () => request<{ programs: AllProgramItem[] }>("/programs"),
    list: (learnerId: number) => request<{ programs: Program[] }>(`/learners/${learnerId}/programs`),
    create: (learnerId: number, data: Partial<Program> & { name: string }) =>
      request<{ program: Program }>(`/learners/${learnerId}/programs`, { method: "POST", body: JSON.stringify(data) }),
    update: (learnerId: number, programId: number, data: Partial<Program>) =>
      request<{ program: Program }>(`/learners/${learnerId}/programs/${programId}`, { method: "PATCH", body: JSON.stringify(data) }),
    delete: (learnerId: number, programId: number) =>
      request<void>(`/learners/${learnerId}/programs/${programId}`, { method: "DELETE" }),
    trials: {
      list: (learnerId: number, programId: number) =>
        request<{ trials: ProgramTrial[] }>(`/learners/${learnerId}/programs/${programId}/trials`),
      create: (learnerId: number, programId: number, data: { sessionDate: string; correct?: number; incorrect?: number; prompted?: number; notes?: string; idempotencyKey?: string }) =>
        request<{ trial: ProgramTrial; program: Program }>(`/learners/${learnerId}/programs/${programId}/trials`, { method: "POST", body: JSON.stringify(data) }),
      update: (learnerId: number, programId: number, trialId: number, data: Partial<{ sessionDate: string; correct: number; incorrect: number; prompted: number; notes: string | null }>) =>
        request<{ trial: ProgramTrial; program: Program }>(`/learners/${learnerId}/programs/${programId}/trials/${trialId}`, { method: "PUT", body: JSON.stringify(data) }),
      delete: (learnerId: number, programId: number, trialId: number) =>
        request<void>(`/learners/${learnerId}/programs/${programId}/trials/${trialId}`, { method: "DELETE" }),
    },
  },
  programTemplates: {
    list: () => request<ProgramTemplate[]>("/program-templates"),
    create: (data: Partial<ProgramTemplate>) =>
      request<ProgramTemplate>("/program-templates", { method: "POST", body: JSON.stringify(data) }),
    update: (id: number, data: Partial<ProgramTemplate>) =>
      request<ProgramTemplate>(`/program-templates/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    delete: (id: number) =>
      request<void>(`/program-templates/${id}`, { method: "DELETE" }),
    assignToLearner: (templateId: number, learnerId: number) =>
      request<{ program: Program }>(`/program-templates/${templateId}/assign`, {
        method: "POST",
        body: JSON.stringify({ learnerId }),
      }),
  },
  airtable: {
    status: () => request<{ configured: boolean; baseId: string | null; lastSyncedAt: string | null }>("/integrations/airtable"),
    preview: (decisions: AirtableSyncDecisions) =>
      request<{ plan: AirtableSyncPlan; learners: { id: number; name: string }[] }>("/integrations/airtable/preview", {
        method: "POST", body: JSON.stringify({ decisions }),
      }),
    sync: (decisions: AirtableSyncDecisions) =>
      request<{ result: AirtableSyncResult }>("/integrations/airtable/sync", { method: "POST", body: JSON.stringify({ decisions }) }),
    roster: () => request<{ roster: StaffRosterEntry[] }>("/staff-roster"),
  },
  portal: {
    me: () => request<{ learners: PortalLearnerLink[] }>("/portal/me"),
    learner: (learnerId: number) => request<PortalLearnerSummary>(`/portal/learners/${learnerId}`),
  },
  guardianAccess: {
    list: (learnerId: number) => request<{ access: GuardianAccessGrant[] }>(`/learners/${learnerId}/guardian-access`),
    grant: (learnerId: number, data: { email: string; guardianName?: string | null; relationship?: string | null }) =>
      request<{ access: GuardianAccessGrant }>(`/learners/${learnerId}/guardian-access`, { method: "POST", body: JSON.stringify(data) }),
    revoke: (id: number) => request<{ access: GuardianAccessGrant }>(`/guardian-access/${id}/revoke`, { method: "POST" }),
  },
  staffHours: (dateFrom: string, dateTo: string) =>
    request<StaffHoursReport>(`/reports/staff-hours?${new URLSearchParams({ dateFrom, dateTo })}`),
  eidbi: {
    summary: (params?: { start?: string; end?: string }) => {
      const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null) as [string, string][]).toString() : "";
      return request<EidbiSummaryResponse>(`/eidbi/summary${qs ? "?" + qs : ""}`);
    },
    therapistDetail: (therapistId: string, params?: { start?: string; end?: string }) => {
      const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null) as [string, string][]).toString() : "";
      return request<EidbiTherapistDetail>(`/eidbi/therapist/${therapistId}${qs ? "?" + qs : ""}`);
    },
    logDirectHours: (data: { therapistId: string; periodStart: string; periodEnd: string; directHours: number; notes?: string }) =>
      request<{ directHours: EidbiDirectHoursEntry }>("/eidbi/direct-hours", { method: "POST", body: JSON.stringify(data) }),
    updateDirectHours: (id: number, data: Partial<{ directHours: number; periodStart: string; periodEnd: string; notes: string }>) =>
      request<{ directHours: EidbiDirectHoursEntry }>(`/eidbi/direct-hours/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    deleteDirectHours: (id: number) =>
      request<void>(`/eidbi/direct-hours/${id}`, { method: "DELETE" }),
    logSupervision: (data: { superviseeId: string; supervisionDate: string; durationMinutes: number; supervisionType?: string; notes?: string }) =>
      request<{ supervisionLog: EidbiSupervisionEntry }>("/eidbi/supervision", { method: "POST", body: JSON.stringify(data) }),
    updateSupervision: (id: number, data: Partial<{ supervisionDate: string; durationMinutes: number; supervisionType: string; notes: string }>) =>
      request<{ supervisionLog: EidbiSupervisionEntry }>(`/eidbi/supervision/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    deleteSupervision: (id: number) =>
      request<void>(`/eidbi/supervision/${id}`, { method: "DELETE" }),
  },
  team: {
    list: () => request<{ members: TeamMember[] }>("/team"),
    getComplianceHistory: () =>
      request<{ events: ComplianceAuditEvent[] }>("/team/compliance-history"),
    setRole: (userId: string, role: string, btLevel?: string | null) =>
      request<{ member: TeamMember }>(`/team/${userId}/role`, { method: "PATCH", body: JSON.stringify({ role, btLevel }) }),
    setLevel: (userId: string, btLevel: string | null) =>
      request<{ member: TeamMember }>(`/team/${userId}/level`, { method: "PATCH", body: JSON.stringify({ btLevel }) }),
    updateCompliance: (userId: string, data: { btLevel?: string | null; credentialNumber?: string | null; credentialExpiresOn?: string | null }) =>
      request<{ member: TeamMember }>(`/team/${userId}/compliance`, { method: "PATCH", body: JSON.stringify(data) }),
    approve: (userId: string, role: string, data?: { btLevel?: string | null; credentialNumber?: string | null; credentialExpiresOn?: string | null }) =>
      request<{ member: TeamMember }>(`/team/${userId}/approve`, { method: "PATCH", body: JSON.stringify({ role, ...data }) }),
    approveAuthorization: (userId: string) =>
      request<{ member: TeamMember }>(`/team/${userId}/authorization`, { method: "PATCH" }),
    reject: (userId: string) =>
      request<void>(`/team/${userId}/reject`, { method: "DELETE" }),
    setStatus: (userId: string, status: "active" | "deactivated") =>
      request<{ member: { id: string; status: string } }>(`/team/${userId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
    remove: (userId: string) =>
      request<void>(`/team/${userId}`, { method: "DELETE" }),
  },
  assignments: {
    list: (learnerId: number) =>
      request<{ therapists: TeamMember[] }>(`/learners/${learnerId}/assignments`),
    set: (learnerId: number, therapistIds: string[]) =>
      request<{ ok: boolean }>(`/learners/${learnerId}/assignments`, { method: "PUT", body: JSON.stringify({ therapistIds }) }),
    add: (learnerId: number, therapistId: string) =>
      request<{ ok: boolean }>(`/learners/${learnerId}/assignments`, { method: "POST", body: JSON.stringify({ therapistId }) }),
    remove: (learnerId: number, therapistId: string) =>
      request<void>(`/learners/${learnerId}/assignments/${therapistId}`, { method: "DELETE" }),
  },
  settings: {
    getClinic: () => request<ClinicSettings>("/settings/clinic"),
    updateClinic: (data: Partial<{ clinicName: string | null; logoData: string | null }>) =>
      request<ClinicSettings>("/settings/clinic", { method: "PATCH", body: JSON.stringify(data) }),
  },
  treatmentPlans: {
    reminders: () =>
      request<{ reminders: TreatmentPlanReminder[] }>("/treatment-plans/reminders"),
    list: (learnerId: number) =>
      request<{ plans: TreatmentPlan[] }>(`/learners/${learnerId}/treatment-plans`),
    get: (learnerId: number, planId: number) =>
      request<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}`),
    create: (learnerId: number, data: TreatmentPlanInput) =>
      request<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans`, { method: "POST", body: JSON.stringify(data) }),
    update: (learnerId: number, planId: number, data: Partial<TreatmentPlanInput>) =>
      request<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}`, { method: "PATCH", body: JSON.stringify(data) }),
    submit: (learnerId: number, planId: number) =>
      request<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}/submit`, { method: "POST" }),
    approve: (learnerId: number, planId: number, signature: string) =>
      request<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}/approve`, { method: "POST", body: JSON.stringify({ signature }) }),
    delete: (learnerId: number, planId: number) =>
      request<void>(`/learners/${learnerId}/treatment-plans/${planId}`, { method: "DELETE" }),
    objectives: {
      add: (learnerId: number, planId: number, data: { objective: string; targetBehavior?: string | null; masteryNotes?: string | null; status?: string; sortOrder?: number }) =>
        request<{ objective: TreatmentPlanObjective }>(`/learners/${learnerId}/treatment-plans/${planId}/objectives`, { method: "POST", body: JSON.stringify(data) }),
      update: (learnerId: number, planId: number, objectiveId: number, data: Partial<{ objective: string; targetBehavior: string | null; masteryNotes: string | null; status: string; sortOrder: number }>) =>
        request<{ objective: TreatmentPlanObjective }>(`/learners/${learnerId}/treatment-plans/${planId}/objectives/${objectiveId}`, { method: "PATCH", body: JSON.stringify(data) }),
      delete: (learnerId: number, planId: number, objectiveId: number) =>
        request<void>(`/learners/${learnerId}/treatment-plans/${planId}/objectives/${objectiveId}`, { method: "DELETE" }),
    },
  },
};

export type TreatmentPlanEvent = {
  id: number;
  eventType: string;
  actorUserId: string | null;
  actorName: string | null;
  snapshot: Record<string, unknown> | null;
  createdAt: string;
};
