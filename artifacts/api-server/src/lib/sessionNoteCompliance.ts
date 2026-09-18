import { and, eq, inArray } from "drizzle-orm";
import { db, programTrialsTable } from "@workspace/db";

/**
 * Tenant roles used by direct-treatment technicians. "bt" is retained for
 * older tenant records; current invitations use "rbt".
 */
export const BT_ROLES = new Set(["bt", "rbt"]);

export const BT_PROGRAM_COMPLIANCE_CODE = "BT_PROGRAM_COMPLIANCE_REQUIRED";

export type ProgramCompliance = {
  required: boolean;
  /** Programs explicitly marked as worked on in the session note. */
  selectedProgramIds: number[];
  /** Selected programs without actual, non-fabricated data for this date. */
  missingProgramIds: number[];
  complete: boolean;
  legacy: boolean;
};

export type ProgramComplianceFailure = {
  code: typeof BT_PROGRAM_COMPLIANCE_CODE;
  message: string;
  selectedProgramIds: number[];
  missingProgramIds: number[];
};

/**
 * A program trial is session-specific only when all of these match. In
 * particular, a trial from a different day, learner, tenant, or therapist
 * cannot satisfy a BT/RBT note.
 */
export async function getProgramCompliance(
  selectedProgramIds: number[],
  options: {
    organizationId: number;
    learnerId: number;
    sessionDate: string;
    therapistId: string;
    required: boolean;
    legacy?: boolean;
  },
): Promise<ProgramCompliance> {
  const selected = [...new Set(selectedProgramIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (!options.required) {
    return {
      required: false,
      selectedProgramIds: selected,
      missingProgramIds: [],
      complete: true,
      legacy: options.legacy ?? false,
    };
  }

  if (selected.length === 0) {
    return {
      required: true,
      selectedProgramIds: [],
      missingProgramIds: [],
      complete: false,
      legacy: options.legacy ?? false,
    };
  }

  const rows = await db
    .select({ programId: programTrialsTable.programId })
    .from(programTrialsTable)
    .where(and(
      inArray(programTrialsTable.programId, selected),
      eq(programTrialsTable.organizationId, options.organizationId),
      eq(programTrialsTable.learnerId, options.learnerId),
      eq(programTrialsTable.therapistId, options.therapistId),
      eq(programTrialsTable.sessionDate, options.sessionDate),
    ));
  // A persisted trial row is the server-side evidence that the therapist
  // explicitly recorded this program for this session. The trial API applies
  // its own numeric validation; do not infer or synthesize values here.
  const recorded = new Set(rows.map((row) => row.programId));
  const missing = selected.filter((id) => !recorded.has(id));
  return {
    required: true,
    selectedProgramIds: selected,
    missingProgramIds: missing,
    complete: missing.length === 0,
    legacy: options.legacy ?? false,
  };
}

export function complianceFailure(
  compliance: ProgramCompliance,
): ProgramComplianceFailure | null {
  if (!compliance.required || compliance.complete) return null;
  if (compliance.selectedProgramIds.length === 0) {
    return {
      code: BT_PROGRAM_COMPLIANCE_CODE,
      message: "Before submitting this BT/RBT note, select every learner program worked on during the session and record actual program data for each one.",
      selectedProgramIds: [],
      missingProgramIds: [],
    };
  }
  return {
    code: BT_PROGRAM_COMPLIANCE_CODE,
    message: "Before submitting this BT/RBT note, record actual program data for every selected worked-on program. Do not estimate or fabricate data.",
    selectedProgramIds: compliance.selectedProgramIds,
    missingProgramIds: compliance.missingProgramIds,
  };
}