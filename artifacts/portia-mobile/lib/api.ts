/**
 * Typed API client for the Aspire Pro mobile app.
 * Auth tokens are injected via setAuthTokenGetter (from @workspace/api-client-react),
 * which is wired up in (tabs)/_layout.tsx using Clerk's getToken().
 */

const DOMAIN = process.env.EXPO_PUBLIC_DOMAIN ?? '';
const BASE = `https://${DOMAIN}/api`;

// Module-level token getter — set externally by the auth layer.
let _getToken: (() => Promise<string | null>) | null = null;

/** Called from (tabs)/_layout.tsx to wire up Clerk token retrieval. */
export function setMobileAuthTokenGetter(getter: () => Promise<string | null>) {
  _getToken = getter;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = _getToken ? await _getToken() : null;
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(body || `HTTP ${res.status}`);
  }
  // 204 No Content (and any other empty response) — return undefined cast to T
  const contentLength = res.headers.get('content-length');
  const contentType = res.headers.get('content-type') ?? '';
  if (res.status === 204 || contentLength === '0' || !contentType.includes('application/json')) {
    return undefined as unknown as T;
  }
  return res.json() as Promise<T>;
}

// ─── Types ──────────────────────────────────────────────────────────────────

export type Learner = {
  id: number;
  name: string;
  dateOfBirth: string | null;
  diagnosis: string | null;
  notes: string | null;
  createdAt: string;
};

export type SessionNote = {
  id: number;
  clientId: number;
  sessionDate: string;
  content: string;
  targetsAddressed: string | null;
  nextSteps: string | null;
  durationMinutes: number | null;
  billingCodes: string[];
  programIds: number[];
  signature: string | null;
  status: 'draft' | 'submitted' | null;
  appointmentId: number | null;
  submittedAt: string | null;
  appointmentEndAtSnapshot: string | null;
  isLate: boolean | null;
  submissionStatus: 'draft' | 'submitted' | 'unknown';
  lateStatus: 'late' | 'on_time' | 'unknown';
  appointmentLinkage: 'linked' | 'unlinked';
  createdAt: string;
};

export type Program = {
  id: number;
  learnerId: number;
  name: string;
  domain: string | null;
  status: string;
  targetDescription: string | null;
  phase: string | null;
  promptLevel: string | null;
  masteryCriteria: string | null;
  /** Structured mastery threshold — percentage correct (0–100). */
  masteryPct: number | null;
  /** Structured mastery threshold — number of consecutive sessions required. */
  masterySessions: number | null;
  startDate: string | null;
  masteredDate: string | null;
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
};

export type CreateTrialInput = {
  sessionDate: string;
  correct: number;
  incorrect: number;
  prompted: number;
  notes?: string;
};

export type UpdateTrialInput = {
  sessionDate?: string;
  correct?: number;
  incorrect?: number;
  prompted?: number;
  notes?: string | null;
};

export type TreatmentPlanObjective = {
  id: number;
  planId: number;
  objective: string;
  targetBehavior: string | null;
  masteryNotes: string | null;
  status: string; // active | mastered | discontinued
  sortOrder: number;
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

export type CreateVbmappInput = {
  assessmentDate: string;
  notes?: string;
  scores: Record<string, { level1: number; level2: number; level3: number }>;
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

export type TeamMember = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  role: string;
  status: string;
};

export type AppointmentParticipant = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
};

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';
export type AppointmentRecurrence = 'none' | 'weekly';
export type AppointmentScope = 'occurrence' | 'future' | 'series';
export const APPOINTMENT_SERVICE_TYPES = [
  'direct_therapy',
  'bcba_supervision',
  'caregiver_training',
  'assessment',
  'treatment_planning',
  'team_meeting',
  'observation',
  'direction',
  'other',
] as const;
export type AppointmentServiceType = typeof APPOINTMENT_SERVICE_TYPES[number];
export const APPOINTMENT_SERVICE_TYPE_LABELS: Record<AppointmentServiceType, string> = {
  direct_therapy: 'Direct Therapy',
  bcba_supervision: 'BCBA Supervision',
  caregiver_training: 'Caregiver Training',
  assessment: 'Assessment',
  treatment_planning: 'Treatment Planning',
  team_meeting: 'Team Meeting',
  observation: 'Observation',
  direction: 'Direction',
  other: 'Other',
};

export type Appointment = {
  id: string;
  learnerId: number;
  learnerName: string;
  serviceType: AppointmentServiceType;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus | string;
  recurrenceSeriesId: string | null;
  /** ISO weekday numbers, Sunday = 0 through Saturday = 6. */
  recurrenceWeekdays?: number[];
  participants: AppointmentParticipant[];
  createdAt: string;
  updatedAt: string;
};

export type CreateAppointmentInput = {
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

export type UpdateAppointmentInput = Partial<
  Omit<CreateAppointmentInput, 'recurrence' | 'recurrenceUntil'>
> & {
  status?: AppointmentStatus;
  scope?: AppointmentScope;
};

export type AppointmentRange = {
  from: string;
  to: string;
  learnerId?: number;
  serviceTypes?: AppointmentServiceType[];
};

function appointmentQuery(range: AppointmentRange): string {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  if (range.learnerId != null) params.set('learnerId', String(range.learnerId));
  if (range.serviceTypes?.length) params.set('serviceTypes', range.serviceTypes.join(','));
  return params.toString();
}

export function appointmentOverlaps(
  startsAt: string,
  endsAt: string,
  other: Pick<Appointment, 'startsAt' | 'endsAt'>,
): boolean {
  return new Date(startsAt).getTime() < new Date(other.endsAt).getTime()
    && new Date(endsAt).getTime() > new Date(other.startsAt).getTime();
}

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
export type LearnerInput = {
  name: string;
  dateOfBirth?: string | null;
  diagnosis?: string | null;
  notes?: string | null;
  /** Optional: therapist to assign immediately after creation (create mode only). */
  assignTherapistId?: string | null;
};

// ─── /api/me response types ─────────────────────────────────────────────────

/**
 * The tenant block returned by GET /api/me when the user has an org membership.
 * Maps exactly to the server contract in artifacts/api-server/src/routes/me.ts.
 */
export type MeTenant = {
  organizationId: number;
  organizationName: string;
  /** 'active' | 'suspended' | … — the org's own status */
  orgStatus: string;
  /** 'active' | 'pending' | 'deactivated' — the membership status */
  membershipStatus: string;
  /** 'org_admin' | 'bcba' | 'rbt' */
  role: string;
  seatLimit: number;
  activeSeats: number;
};

/**
 * Represents the caller's access state, derived from membership + org status.
 * The mobile app uses this to decide what to render.
 *
 * - 'active'        — fully provisioned, show clinical tabs
 * - 'unattached'    — signed in but has no org membership yet (invitation pending)
 * - 'pending'       — membership row exists but status is 'pending'
 * - 'deactivated'   — membership was deactivated by an admin
 * - 'org_suspended' — the organization itself is suspended
 */
export type TenantState =
  | 'active'
  | 'unattached'
  | 'pending'
  | 'deactivated'
  | 'org_suspended';

/**
 * Full shape of the GET /api/me response as defined in
 * artifacts/api-server/src/routes/me.ts.
 */
export type MeResponse = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  platformAdmin: boolean;
  tenantState: TenantState;
  tenant: MeTenant | null;
};

// ─── API methods ─────────────────────────────────────────────────────────────

export const api = {
  me: {
    get: () => apiFetch<MeResponse>('/me'),
  },

  invitations: {
    accept: () =>
      apiFetch<{ organizationId: number; role: string; status: string }>(
        '/invitations/accept',
        { method: 'POST' },
      ),
  },

  learners: {
    list: () => apiFetch<{ learners: Learner[] }>('/learners'),
    get: (id: number) => apiFetch<{ learner: Learner }>(`/learners/${id}`),
    create: (data: LearnerInput) =>
      apiFetch<{ learner: Learner }>('/learners', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: number, data: LearnerInput) =>
      apiFetch<{ learner: Learner }>(`/learners/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
  },

  appointments: {
    list: (range: AppointmentRange) =>
      apiFetch<{ appointments: Appointment[] }>(`/appointments?${appointmentQuery(range)}`),
    listForLearner: (learnerId: number, range: Omit<AppointmentRange, 'learnerId'>) =>
      apiFetch<{ appointments: Appointment[] }>(
        `/learners/${learnerId}/appointments?${appointmentQuery(range)}`,
      ),
    create: (data: CreateAppointmentInput) =>
      apiFetch<{ appointments: Appointment[] }>('/appointments', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, data: UpdateAppointmentInput) =>
      apiFetch<{ appointment: Appointment }>(`/appointments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
    delete: (id: string, scope: AppointmentScope = 'occurrence') =>
      apiFetch<void>(`/appointments/${id}?scope=${scope}`, { method: 'DELETE' }),
  },

  programs: {
    listAll: () => apiFetch<{ programs: AllProgramItem[] }>('/programs'),
    list: (learnerId: number) =>
      apiFetch<{ programs: Program[] }>(`/learners/${learnerId}/programs`),
    trials: {
      list: (learnerId: number, programId: number) =>
        apiFetch<{ trials: ProgramTrial[] }>(
          `/learners/${learnerId}/programs/${programId}/trials`,
        ),
      create: (learnerId: number, programId: number, data: CreateTrialInput, idempotencyKey?: string) =>
        apiFetch<{ trial: ProgramTrial; program: Program }>(
          `/learners/${learnerId}/programs/${programId}/trials`,
          {
            method: 'POST',
            body: JSON.stringify(idempotencyKey ? { ...data, idempotencyKey } : data),
          },
        ),
      update: (learnerId: number, programId: number, trialId: number, data: UpdateTrialInput) =>
        apiFetch<{ trial: ProgramTrial; program: Program }>(
          `/learners/${learnerId}/programs/${programId}/trials/${trialId}`,
          { method: 'PATCH', body: JSON.stringify(data) },
        ),
      delete: (learnerId: number, programId: number, trialId: number) =>
        apiFetch<void>(
          `/learners/${learnerId}/programs/${programId}/trials/${trialId}`,
          { method: 'DELETE' },
        ),
    },
  },

  notes: {
    create: (learnerId: number, data: {
      sessionDate: string;
      content?: string;
      durationMinutes?: number;
      billingCodes?: string[];
      targetsAddressed?: string;
      nextSteps?: string;
      programIds?: number[];
      status?: 'draft' | 'submitted';
      idempotencyKey?: string;
      appointmentId?: number | null;
    }) =>
      apiFetch<{ note: SessionNote }>(`/learners/${learnerId}/notes`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    submit: (learnerId: number, noteId: number) =>
      apiFetch<{ note: SessionNote }>(`/learners/${learnerId}/notes/${noteId}/submit`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
  },

  treatmentPlans: {
    list: (learnerId: number) =>
      apiFetch<{ plans: TreatmentPlan[] }>(`/learners/${learnerId}/treatment-plans`),
    get: (learnerId: number, planId: number) =>
      apiFetch<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}`),
    create: (learnerId: number, data: {
      effectiveDate: string;
      status?: string;
      longTermGoals?: string | null;
      behaviorTargets?: string | null;
      teachingMethods?: string | null;
      reinforcementStrategies?: string | null;
      dataCollectionMethod?: string | null;
      notes?: string | null;
      objectives?: Array<{ objective: string; targetBehavior?: string | null; masteryNotes?: string | null; status?: string; sortOrder?: number }>;
    }) =>
      apiFetch<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (learnerId: number, planId: number, data: {
      effectiveDate?: string;
      status?: string;
      longTermGoals?: string | null;
      behaviorTargets?: string | null;
      teachingMethods?: string | null;
      reinforcementStrategies?: string | null;
      dataCollectionMethod?: string | null;
      notes?: string | null;
      objectives?: Array<{ objective: string; targetBehavior?: string | null; masteryNotes?: string | null; status?: string; sortOrder?: number }>;
    }) =>
      apiFetch<{ plan: TreatmentPlan }>(`/learners/${learnerId}/treatment-plans/${planId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
    delete: (learnerId: number, planId: number) =>
      apiFetch<void>(`/learners/${learnerId}/treatment-plans/${planId}`, { method: 'DELETE' }),
    objectives: {
      add: (learnerId: number, planId: number, data: { objective: string; targetBehavior?: string | null; masteryNotes?: string | null; status?: string; sortOrder?: number }) =>
        apiFetch<{ objective: TreatmentPlanObjective }>(`/learners/${learnerId}/treatment-plans/${planId}/objectives`, {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      update: (learnerId: number, planId: number, objId: number, data: Partial<{ objective: string; targetBehavior: string | null; masteryNotes: string | null; status: string; sortOrder: number }>) =>
        apiFetch<{ objective: TreatmentPlanObjective }>(`/learners/${learnerId}/treatment-plans/${planId}/objectives/${objId}`, {
          method: 'PATCH',
          body: JSON.stringify(data),
        }),
      delete: (learnerId: number, planId: number, objId: number) =>
        apiFetch<void>(`/learners/${learnerId}/treatment-plans/${planId}/objectives/${objId}`, { method: 'DELETE' }),
    },
  },

  vbmapp: {
    list: (learnerId: number) =>
      apiFetch<{ assessments: VbmappAssessment[] }>(`/learners/${learnerId}/vbmapp`),
    get: (learnerId: number, assessmentId: number) =>
      apiFetch<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp/${assessmentId}`),
    create: (learnerId: number, data: CreateVbmappInput) =>
      apiFetch<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (learnerId: number, assessmentId: number, data: CreateVbmappInput) =>
      apiFetch<{ assessment: VbmappAssessment }>(`/learners/${learnerId}/vbmapp/${assessmentId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
    delete: (learnerId: number, assessmentId: number) =>
      apiFetch<void>(`/learners/${learnerId}/vbmapp/${assessmentId}`, { method: 'DELETE' }),
  },

  assignments: {
    list: (learnerId: number) =>
      apiFetch<{ therapists: TeamMember[] }>(`/learners/${learnerId}/assignments`),
    add: (learnerId: number, therapistId: string) =>
      apiFetch<{ ok: boolean }>(`/learners/${learnerId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({ therapistId }),
      }),
    remove: (learnerId: number, therapistId: string) =>
      apiFetch<void>(`/learners/${learnerId}/assignments/${therapistId}`, {
        method: 'DELETE',
      }),
  },

  team: {
    list: () => apiFetch<{ members: TeamMember[] }>('/team'),
  },

  eidbi: {
    summary: (start?: string, end?: string) => {
      const params = new URLSearchParams();
      if (start) params.set('start', start);
      if (end) params.set('end', end);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return apiFetch<EidbiSummaryResponse>(`/eidbi/summary${qs}`);
    },
    logSupervision: (data: CreateSupervisionInput) =>
      apiFetch<{ supervisionLog: SupervisionLog }>('/eidbi/supervision', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
};

export type EidbiTherapistSummary = {
  therapist: { id: string; email: string | null; firstName: string | null; lastName: string | null };
  directHours: number;
  supHours: number;
  requiredSupHours: number;
  compliant: boolean;
  shortfallHours: number;
  ratio: number;
};
export const qk = {
  learners: () => ['learners'] as const,
  learner: (id: number) => ['learner', id] as const,
  notes: (learnerId: number) => ['notes', learnerId] as const,
  programs: (learnerId: number) => ['programs', learnerId] as const,
  assignments: (learnerId: number) => ['assignments', learnerId] as const,
  eidbiSummary: (start?: string, end?: string) => ['eidbi-summary', start, end] as const,
  appointments: (from: string, to: string, learnerId?: number, serviceTypes?: AppointmentServiceType[]) =>
    ['appointments', from, to, learnerId, serviceTypes?.join(',') ?? 'all'] as const,
  learnerAppointments: (learnerId: number, from: string, to: string) =>
    ['learner-appointments', learnerId, from, to] as const,
};

export type SupervisionLog = {
  id: number;
  supervisorId: string;
  superviseeId: string;
  supervisionDate: string;
  durationMinutes: number;
  supervisionType: string;
  notes: string | null;
  createdAt: string;
};

export type EidbiSummaryResponse = {
  summary: EidbiTherapistSummary[];
  periodStart: string;
  periodEnd: string;
  mandateRatio: number;
};

export type CreateSupervisionInput = {
  superviseeId: string;
  supervisionDate: string;
  durationMinutes: number;
  supervisionType?: string;
  notes?: string;
};

export type TreatmentPlan = {
  id: number;
  learnerId: number;
  createdById: string;
  version: number;
  status: string; // draft | active | archived
  effectiveDate: string;
  longTermGoals: string | null;
  behaviorTargets: string | null;
  teachingMethods: string | null;
  reinforcementStrategies: string | null;
  dataCollectionMethod: string | null;
  notes: string | null;
  objectives?: TreatmentPlanObjective[];
  createdAt: string;
  updatedAt: string;
};
