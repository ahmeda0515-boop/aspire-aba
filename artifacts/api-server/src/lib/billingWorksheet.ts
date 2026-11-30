import { parseBillingCodes, type AuthorizationPeriod } from "./authorizationUtilization";

/**
 * Billing worksheet
 *
 * Turns session notes for a date range into one line per billable session,
 * matched to the learner's service authorization, with every problem that
 * would get the claim denied or clawed back listed on the line. The output is
 * a pre-billing check for the clinic's biller; it never submits anything.
 *
 * Units use the authorization's unit length (15 minutes by default) and the
 * CMS "8-minute rule": a partial unit is billed when at least half of it was
 * delivered. The biller must confirm this matches the payer's rule.
 */

export type BillingIssue =
  | "not_submitted"
  | "unsigned"
  | "missing_documentation"
  | "missing_duration"
  | "no_billing_code"
  | "multiple_billing_codes"
  | "no_authorization"
  | "authorization_exhausted"
  | "missing_member_id";

export const BILLING_ISSUE_LABELS: Record<BillingIssue, string> = {
  not_submitted: "Note not submitted",
  unsigned: "Note not signed",
  missing_documentation: "Note missing required documentation",
  missing_duration: "No session duration",
  no_billing_code: "No billing code on note",
  multiple_billing_codes: "Several codes on one note: split the minutes before billing",
  no_authorization: "No active authorization covers this code and date",
  authorization_exhausted: "Authorization has no units left",
  missing_member_id: "Learner has no MA member ID",
};

export type WorksheetNote = {
  id: number;
  sessionDate: string;
  learnerId: number;
  learnerName: string;
  learnerDateOfBirth: string | null;
  learnerDiagnosis: string | null;
  learnerMemberId: string | null;
  learnerPayer: string | null;
  providerId: string;
  providerName: string;
  providerRole: string | null;
  billingCodes: string | null;
  durationMinutes: number | null;
  status: string | null;
  signature: string | null;
  content: string | null;
  targetsAddressed: string | null;
  nextSteps: string | null;
};

export type WorksheetAuthorization = AuthorizationPeriod & {
  learnerId: number;
  payerReference: string | null;
};

export type BillingWorksheetLine = {
  noteId: number;
  sessionDate: string;
  learnerId: number;
  learnerName: string;
  learnerDateOfBirth: string | null;
  learnerDiagnosis: string | null;
  learnerMemberId: string | null;
  learnerPayer: string | null;
  providerId: string;
  providerName: string;
  providerRole: string | null;
  billingCode: string | null;
  minutes: number | null;
  units: number | null;
  authorizationId: number | null;
  payerReference: string | null;
  authorizationRemainingUnits: number | null;
  issues: BillingIssue[];
  ready: boolean;
};

export type BillingWorksheetCodeTotal = {
  billingCode: string;
  lines: number;
  readyLines: number;
  minutes: number;
  units: number;
  readyUnits: number;
};

export type BillingWorksheet = {
  lines: BillingWorksheetLine[];
  totals: {
    lines: number;
    readyLines: number;
    blockedLines: number;
    units: number;
    readyUnits: number;
    byCode: BillingWorksheetCodeTotal[];
    byIssue: { issue: BillingIssue; label: string; lines: number }[];
  };
};

function isBlank(value: string | null): boolean {
  return value == null || value.trim().length === 0;
}

/** Billable units for a session using the half-unit (8-minute) rule. */
export function billableUnits(minutes: number, unitMinutes: number): number {
  if (!(minutes > 0) || !(unitMinutes > 0)) return 0;
  const whole = Math.floor(minutes / unitMinutes);
  const remainder = minutes - whole * unitMinutes;
  return whole + (remainder * 2 >= unitMinutes ? 1 : 0);
}

/** Same selection order as authorization utilization, so both screens agree. */
function findAuthorization(
  authorizations: WorksheetAuthorization[],
  learnerId: number,
  sessionDate: string,
  code: string,
): WorksheetAuthorization | undefined {
  return authorizations
    .filter((authorization) =>
      authorization.learnerId === learnerId
      && authorization.status === "active"
      && authorization.serviceCode.trim() === code
      && sessionDate >= authorization.startDate
      && sessionDate <= authorization.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id - a.id)[0];
}

export function buildBillingWorksheet(
  notes: WorksheetNote[],
  authorizations: WorksheetAuthorization[],
  usedMinutesByAuthorization: ReadonlyMap<number, number>,
): BillingWorksheet {
  const lines: BillingWorksheetLine[] = notes.map((note) => {
    const codes = [...new Set(parseBillingCodes(note.billingCodes).map((code) => code.trim()).filter(Boolean))];
    const issues: BillingIssue[] = [];

    if (note.status !== "submitted") issues.push("not_submitted");
    if (isBlank(note.signature)) issues.push("unsigned");
    if (isBlank(note.content) || isBlank(note.targetsAddressed) || isBlank(note.nextSteps)) {
      issues.push("missing_documentation");
    }
    const minutes = note.durationMinutes != null && note.durationMinutes > 0 ? note.durationMinutes : null;
    if (minutes == null) issues.push("missing_duration");
    if (codes.length === 0) issues.push("no_billing_code");
    if (codes.length > 1) issues.push("multiple_billing_codes");
    if (isBlank(note.learnerMemberId)) issues.push("missing_member_id");

    const billingCode = codes.length === 1 ? codes[0] : codes.length > 1 ? codes.join(", ") : null;
    let authorization: WorksheetAuthorization | undefined;
    let remainingUnits: number | null = null;
    if (codes.length === 1) {
      authorization = findAuthorization(authorizations, note.learnerId, note.sessionDate, codes[0]);
      if (!authorization) {
        issues.push("no_authorization");
      } else {
        const usedUnits = (usedMinutesByAuthorization.get(authorization.id) ?? 0) / authorization.unitMinutes;
        remainingUnits = Math.max(authorization.approvedUnits - usedUnits, 0);
        if (usedUnits > authorization.approvedUnits) issues.push("authorization_exhausted");
      }
    }

    const units = minutes != null && codes.length === 1
      ? billableUnits(minutes, authorization?.unitMinutes ?? 15)
      : null;

    return {
      noteId: note.id,
      sessionDate: note.sessionDate,
      learnerId: note.learnerId,
      learnerName: note.learnerName,
      learnerDateOfBirth: note.learnerDateOfBirth,
      learnerDiagnosis: note.learnerDiagnosis,
      learnerMemberId: note.learnerMemberId,
      learnerPayer: note.learnerPayer,
      providerId: note.providerId,
      providerName: note.providerName,
      providerRole: note.providerRole,
      billingCode,
      minutes,
      units,
      authorizationId: authorization?.id ?? null,
      payerReference: authorization?.payerReference ?? null,
      authorizationRemainingUnits: remainingUnits,
      issues,
      ready: issues.length === 0,
    };
  }).sort((a, b) =>
    a.sessionDate.localeCompare(b.sessionDate)
    || a.learnerName.localeCompare(b.learnerName)
    || a.noteId - b.noteId);

  const byCode = new Map<string, BillingWorksheetCodeTotal>();
  for (const line of lines) {
    if (line.billingCode == null || line.issues.includes("multiple_billing_codes")) continue;
    const total = byCode.get(line.billingCode) ?? {
      billingCode: line.billingCode, lines: 0, readyLines: 0, minutes: 0, units: 0, readyUnits: 0,
    };
    total.lines += 1;
    total.minutes += line.minutes ?? 0;
    total.units += line.units ?? 0;
    if (line.ready) {
      total.readyLines += 1;
      total.readyUnits += line.units ?? 0;
    }
    byCode.set(line.billingCode, total);
  }

  const issueCounts = new Map<BillingIssue, number>();
  for (const line of lines) {
    for (const issue of line.issues) issueCounts.set(issue, (issueCounts.get(issue) ?? 0) + 1);
  }

  const readyLines = lines.filter((line) => line.ready);
  return {
    lines,
    totals: {
      lines: lines.length,
      readyLines: readyLines.length,
      blockedLines: lines.length - readyLines.length,
      units: lines.reduce((sum, line) => sum + (line.units ?? 0), 0),
      readyUnits: readyLines.reduce((sum, line) => sum + (line.units ?? 0), 0),
      byCode: [...byCode.values()].sort((a, b) => a.billingCode.localeCompare(b.billingCode)),
      byIssue: (Object.keys(BILLING_ISSUE_LABELS) as BillingIssue[])
        .filter((issue) => issueCounts.has(issue))
        .map((issue) => ({ issue, label: BILLING_ISSUE_LABELS[issue], lines: issueCounts.get(issue)! })),
    },
  };
}
