import { describe, expect, it } from "vitest";
import { buildPortalGoals, staffDisplayName, type PortalProgramInput } from "./portalSummary";
import { parseGuardianGrant } from "./guardianGrant";

function program(overrides: Partial<PortalProgramInput> = {}): PortalProgramInput {
  return {
    id: 1, name: "Request items", domain: "Mand", targetDescription: "Asks for 5 items",
    status: "active", masteryPct: 80, startDate: "2026-09-01", masteredDate: null, ...overrides,
  };
}

describe("buildPortalGoals", () => {
  it("combines trials per session date into percent correct, oldest first", () => {
    const [goal] = buildPortalGoals([program()], [
      { programId: 1, sessionDate: "2026-11-03", correct: 6, incorrect: 2, prompted: 2 },
      { programId: 1, sessionDate: "2026-11-03", correct: 4, incorrect: 0, prompted: 0 },
      { programId: 1, sessionDate: "2026-11-01", correct: 1, incorrect: 1, prompted: 2 },
      { programId: 1, sessionDate: "2026-11-02", correct: 0, incorrect: 0, prompted: 0 },
    ], "2026-11-30");
    expect(goal.progress).toEqual([
      { date: "2026-11-01", percentCorrect: 25 },
      { date: "2026-11-03", percentCorrect: 71 },
    ]);
  });

  it("keeps only the most recent 10 sessions", () => {
    const trials = Array.from({ length: 14 }, (_, i) => ({
      programId: 1, sessionDate: `2026-11-${String(i + 1).padStart(2, "0")}`, correct: 1, incorrect: 0, prompted: 0,
    }));
    const [goal] = buildPortalGoals([program()], trials, "2026-11-30");
    expect(goal.progress).toHaveLength(10);
    expect(goal.progress[0].date).toBe("2026-11-05");
  });

  it("shows active goals and goals mastered in the last 180 days, active first", () => {
    const goals = buildPortalGoals([
      program({ id: 1, name: "Old win", status: "mastered", masteredDate: "2026-01-01" }),
      program({ id: 2, name: "Recent win", status: "mastered", masteredDate: "2026-10-01" }),
      program({ id: 3, name: "On hold", status: "on_hold" }),
      program({ id: 4, name: "Stopped", status: "discontinued" }),
      program({ id: 5, name: "Working on", status: "active" }),
    ], [], "2026-11-30");
    expect(goals.map((goal) => goal.name)).toEqual(["Working on", "Recent win"]);
  });

  it("does not pass internal program fields through", () => {
    const [goal] = buildPortalGoals([{ ...program(), notes: "internal", promptLevel: "full_physical" } as any], [], "2026-11-30");
    expect(goal).not.toHaveProperty("notes");
    expect(goal).not.toHaveProperty("promptLevel");
  });
});

describe("staffDisplayName", () => {
  it("shows first name and last initial only", () => {
    expect(staffDisplayName({ firstName: "Rita", lastName: "Tech" })).toBe("Rita T.");
    expect(staffDisplayName({ firstName: "Rita", lastName: null })).toBe("Rita");
    expect(staffDisplayName({ firstName: null, lastName: "Tech" })).toBe("Your therapist");
  });
});

describe("parseGuardianGrant", () => {
  it("normalizes the email and trims optional fields", () => {
    expect(parseGuardianGrant({ email: " Parent@Example.COM ", guardianName: " Amina ", relationship: "" })).toEqual({
      ok: true, value: { email: "parent@example.com", guardianName: "Amina", relationship: null },
    });
  });

  it.each([
    [{}, "A valid email address is required"],
    [{ email: "not-an-email" }, "A valid email address is required"],
    [{ email: "a@b.co", guardianName: 5 }, "guardianName must be text"],
    [{ email: "a@b.co", relationship: "x".repeat(201) }, "relationship must be 200 characters or fewer"],
  ])("rejects %o", (body, error) => {
    expect(parseGuardianGrant(body)).toEqual({ ok: false, error });
  });
});
