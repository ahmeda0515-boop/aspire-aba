import { parseBillingCodes } from "./authorizationUtilization";

/**
 * EIDBI 1:16 supervision mandate.
 *
 * Minnesota EIDBI requires one hour of supervision by a qualified supervising
 * professional for every 16 hours of direct EIDBI service a practitioner
 * delivers. Direct hours come from the practitioner's session notes, so the
 * mandate check uses the same hours that are billed. A manual entry for the
 * period replaces the note total (for services documented outside Portia).
 */

export const MANDATE_RATIO = 16;

/**
 * Codes that count as a practitioner's direct service: adaptive behavior
 * treatment by protocol, individual (97153) and group (97154).
 */
export const DIRECT_SERVICE_CODES: readonly string[] = ["97153", "97154"];

export type MandateNote = {
  therapistId: string;
  durationMinutes: number | null;
  billingCodes: string | null;
  /** null = legacy note written before the submission workflow existed. */
  status: string | null;
};

export type MandateTherapist = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isDirectServiceNote(note: Pick<MandateNote, "billingCodes" | "durationMinutes">): boolean {
  if (!(note.durationMinutes != null && note.durationMinutes > 0)) return false;
  return parseBillingCodes(note.billingCodes).some((code) => DIRECT_SERVICE_CODES.includes(code.trim()));
}

/** Submitted and legacy note hours per therapist, plus hours still in draft. */
export function directHoursFromNotes(notes: MandateNote[]): Map<string, { submitted: number; draft: number }> {
  const minutes = new Map<string, { submitted: number; draft: number }>();
  for (const note of notes) {
    if (!isDirectServiceNote(note)) continue;
    const entry = minutes.get(note.therapistId) ?? { submitted: 0, draft: 0 };
    if (note.status === "submitted" || note.status == null) entry.submitted += note.durationMinutes!;
    else entry.draft += note.durationMinutes!;
    minutes.set(note.therapistId, entry);
  }
  return new Map([...minutes].map(([id, entry]) => [id, {
    submitted: round2(entry.submitted / 60),
    draft: round2(entry.draft / 60),
  }]));
}

export function buildMandateSummary(
  therapists: MandateTherapist[],
  noteHours: ReadonlyMap<string, { submitted: number; draft: number }>,
  manualHours: ReadonlyMap<string, number>,
  supervisionHours: ReadonlyMap<string, number>,
) {
  return therapists.map((therapist) => {
    const fromNotes = noteHours.get(therapist.id) ?? { submitted: 0, draft: 0 };
    const manual = manualHours.get(therapist.id);
    const directHoursSource = manual != null ? "manual" as const : "notes" as const;
    const directHours = round2(manual ?? fromNotes.submitted);
    const supHours = round2(supervisionHours.get(therapist.id) ?? 0);
    const requiredSupHours = Math.ceil((directHours / MANDATE_RATIO) * 100) / 100;
    return {
      therapist,
      directHours,
      directHoursSource,
      noteHours: fromNotes.submitted,
      draftNoteHours: fromNotes.draft,
      manualHours: manual ?? null,
      supHours,
      requiredSupHours,
      compliant: supHours >= requiredSupHours,
      shortfallHours: Math.max(0, round2(requiredSupHours - supHours)),
      ratio: directHours > 0 ? Math.round((directHours / Math.max(supHours, 0.01)) * 10) / 10 : 0,
    };
  });
}
