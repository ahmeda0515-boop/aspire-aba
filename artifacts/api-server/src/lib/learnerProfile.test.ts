import { describe, expect, it } from "vitest";
import { parseLearnerProfile, shapeLearnerForRole } from "./learnerProfile";

const today = "2026-11-30";

describe("parseLearnerProfile", () => {
  it("ignores absent fields so a PATCH leaves them unchanged", () => {
    expect(parseLearnerProfile({ name: "Ignored" }, today)).toEqual({ ok: true, values: {} });
  });

  it("trims text, clears empty values, and keeps valid dates", () => {
    expect(parseLearnerProfile({
      maMemberId: " 00123456 ",
      guardianName: "",
      guardianEmail: "parent@example.com",
      cmdeDate: "2025-01-15",
      itpEffectiveDate: null,
      preferredLanguage: "somali",
    }, today)).toEqual({
      ok: true,
      values: {
        maMemberId: "00123456",
        guardianName: null,
        guardianEmail: "parent@example.com",
        cmdeDate: "2025-01-15",
        itpEffectiveDate: null,
        preferredLanguage: "somali",
      },
    });
  });

  it.each([
    [{ maMemberId: 123 }, "maMemberId must be text"],
    [{ guardianName: "x".repeat(201) }, "guardianName must be 200 characters or fewer"],
    [{ guardianEmail: "not-an-email" }, "guardianEmail must be a valid email address"],
    [{ cmdeDate: "2026-02-30" }, "cmdeDate must be a YYYY-MM-DD date"],
    [{ consentSignedDate: "2026-12-01" }, "consentSignedDate cannot be in the future"],
    [{ preferredLanguage: "french" }, "preferredLanguage must be one of english, somali, spanish, other"],
  ])("rejects %o", (body, error) => {
    expect(parseLearnerProfile(body, today)).toEqual({ ok: false, error });
  });
});

describe("shapeLearnerForRole", () => {
  const learner = { id: 1, name: "A", maMemberId: "1", primaryPayer: "MA", secondaryPayer: null, secondaryMemberId: null, guardianPhone: "555" };

  it("keeps payer fields for privileged roles", () => {
    expect(shapeLearnerForRole(learner, true)).toBe(learner);
  });

  it("removes payer fields but keeps guardian contact for RBTs", () => {
    expect(shapeLearnerForRole(learner, false)).toEqual({ id: 1, name: "A", guardianPhone: "555" });
  });
});
