/**
 * EIDBI learner compliance due dates.
 *
 * Minnesota EIDBI requires a Comprehensive Multi-Disciplinary Evaluation
 * (CMDE) to be updated at least every three years, and the Individual
 * Treatment Plan (ITP) to have a progress review at least every six months.
 * The intervals are constants so the clinic can confirm them against the
 * current DHS EIDBI manual. Nothing is stored: due dates are always derived
 * from the dates on the learner record.
 */

export const CMDE_INTERVAL_MONTHS = 36;
export const ITP_REVIEW_INTERVAL_MONTHS = 6;
export const DUE_SOON_DAYS = 30;

export type ComplianceItemKey = "cmde" | "itp_review" | "consent" | "ma_member_id";
export type ComplianceStatus = "ok" | "due_soon" | "overdue" | "missing";

export type ComplianceItem = {
  item: ComplianceItemKey;
  label: string;
  status: ComplianceStatus;
  /** Last completed date the due date is derived from, if any. */
  lastDate: string | null;
  dueDate: string | null;
  /** Negative when overdue. Null when there is no due date. */
  daysUntilDue: number | null;
};

export type LearnerComplianceInput = {
  maMemberId: string | null;
  cmdeDate: string | null;
  itpEffectiveDate: string | null;
  consentSignedDate: string | null;
};

const LABELS: Record<ComplianceItemKey, string> = {
  cmde: "CMDE re-evaluation",
  itp_review: "ITP progress review",
  consent: "Signed consent",
  ma_member_id: "MA member ID",
};

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/** Adds calendar months, clamping to the last day of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function dueItem(item: ComplianceItemKey, lastDate: string | null, months: number, today: string): ComplianceItem {
  if (!lastDate) {
    return { item, label: LABELS[item], status: "missing", lastDate: null, dueDate: null, daysUntilDue: null };
  }
  const dueDate = addMonths(lastDate, months);
  const daysUntilDue = dayNumber(dueDate) - dayNumber(today);
  const status: ComplianceStatus = daysUntilDue < 0 ? "overdue" : daysUntilDue <= DUE_SOON_DAYS ? "due_soon" : "ok";
  return { item, label: LABELS[item], status, lastDate, dueDate, daysUntilDue };
}

/**
 * The next ITP progress review: every six months from the ITP effective date,
 * the first review date that is not more than one interval in the past. A
 * review that came due and has not been followed by a newer ITP is overdue.
 */
function itpReviewItem(effectiveDate: string | null, today: string): ComplianceItem {
  if (!effectiveDate) return dueItem("itp_review", null, ITP_REVIEW_INTERVAL_MONTHS, today);
  let periods = 1;
  // Advance to the most recent review date on or before today, so an ITP
  // that is years old reports the latest missed review, not the first one.
  while (dayNumber(addMonths(effectiveDate, (periods + 1) * ITP_REVIEW_INTERVAL_MONTHS)) <= dayNumber(today)) {
    periods += 1;
  }
  return dueItem("itp_review", effectiveDate, periods * ITP_REVIEW_INTERVAL_MONTHS, today);
}

export function learnerComplianceItems(learner: LearnerComplianceInput, today: string): ComplianceItem[] {
  const hasMemberId = learner.maMemberId != null && learner.maMemberId.trim().length > 0;
  return [
    dueItem("cmde", learner.cmdeDate, CMDE_INTERVAL_MONTHS, today),
    itpReviewItem(learner.itpEffectiveDate, today),
    learner.consentSignedDate
      ? { item: "consent", label: LABELS.consent, status: "ok", lastDate: learner.consentSignedDate, dueDate: null, daysUntilDue: null }
      : { item: "consent", label: LABELS.consent, status: "missing", lastDate: null, dueDate: null, daysUntilDue: null },
    hasMemberId
      ? { item: "ma_member_id", label: LABELS.ma_member_id, status: "ok", lastDate: null, dueDate: null, daysUntilDue: null }
      : { item: "ma_member_id", label: LABELS.ma_member_id, status: "missing", lastDate: null, dueDate: null, daysUntilDue: null },
  ];
}

const SEVERITY: Record<ComplianceStatus, number> = { overdue: 0, missing: 1, due_soon: 2, ok: 3 };

/** Items that need attention, most urgent first. */
export function complianceAttention(items: ComplianceItem[]): ComplianceItem[] {
  return items
    .filter((item) => item.status !== "ok")
    .sort((a, b) =>
      SEVERITY[a.status] - SEVERITY[b.status]
      || (a.daysUntilDue ?? 0) - (b.daysUntilDue ?? 0));
}
