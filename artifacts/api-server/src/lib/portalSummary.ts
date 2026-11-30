/**
 * Shapes clinical records into the family-portal view. Only fields a parent
 * needs are passed through: no staff notes, prompt levels, billing, or
 * internal comments.
 */

export const PORTAL_PROGRESS_SESSIONS = 10;
export const PORTAL_MASTERED_LOOKBACK_DAYS = 180;

export type PortalProgramInput = {
  id: number;
  name: string;
  domain: string | null;
  targetDescription: string | null;
  status: string;
  masteryPct: number | null;
  startDate: string | null;
  masteredDate: string | null;
};

export type PortalTrialInput = {
  programId: number;
  sessionDate: string;
  correct: number;
  incorrect: number;
  prompted: number;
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
  /** Percent correct per session date, oldest first, most recent sessions only. */
  progress: { date: string; percentCorrect: number }[];
};

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

export function buildPortalGoals(
  programs: PortalProgramInput[],
  trials: PortalTrialInput[],
  today: string,
): PortalGoal[] {
  const byProgramDate = new Map<number, Map<string, { correct: number; total: number }>>();
  for (const trial of trials) {
    const total = trial.correct + trial.incorrect + trial.prompted;
    if (total <= 0) continue;
    const dates = byProgramDate.get(trial.programId) ?? new Map();
    const entry = dates.get(trial.sessionDate) ?? { correct: 0, total: 0 };
    entry.correct += trial.correct;
    entry.total += total;
    dates.set(trial.sessionDate, entry);
    byProgramDate.set(trial.programId, dates);
  }

  return programs
    .filter((program) =>
      program.status === "active"
      || (program.status === "mastered"
        && program.masteredDate != null
        && dayNumber(today) - dayNumber(program.masteredDate) <= PORTAL_MASTERED_LOOKBACK_DAYS))
    .map((program) => ({
      id: program.id,
      name: program.name,
      domain: program.domain,
      description: program.targetDescription,
      status: program.status as "active" | "mastered",
      masteryPct: program.masteryPct,
      startDate: program.startDate,
      masteredDate: program.masteredDate,
      progress: [...(byProgramDate.get(program.id) ?? new Map()).entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-PORTAL_PROGRESS_SESSIONS)
        .map(([date, { correct, total }]) => ({ date, percentCorrect: Math.round((correct / total) * 100) })),
    }))
    .sort((a, b) =>
      Number(a.status === "mastered") - Number(b.status === "mastered")
      || (a.domain ?? "").localeCompare(b.domain ?? "")
      || a.name.localeCompare(b.name));
}

/** "Rita T." — staff are shown to families by first name and last initial only. */
export function staffDisplayName(user: { firstName: string | null; lastName: string | null }): string {
  const first = user.firstName?.trim();
  const lastInitial = user.lastName?.trim().charAt(0);
  if (!first) return "Your therapist";
  return lastInitial ? `${first} ${lastInitial}.` : first;
}
