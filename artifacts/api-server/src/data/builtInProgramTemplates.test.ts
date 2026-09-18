import { describe, expect, it } from "vitest";
import { builtInProgramTemplates } from "./builtInProgramTemplates";

describe("built-in curriculum program templates", () => {
  it("provides starter programs for every curriculum shown in the library", () => {
    const expectedCurricula = [
      "VB-MAPP",
      "EIBI",
      "ABLLS-R",
      "AFLS",
      "Life Skills",
    ];

    for (const curriculum of expectedCurricula) {
      expect(
        builtInProgramTemplates.filter(
          (template) => template.curriculum === curriculum,
        ),
      ).toHaveLength(6);
    }
  });

  it("uses unique natural identities and complete assignment fields", () => {
    const keys = builtInProgramTemplates.map(
      (template) => `${template.curriculum}\u0000${template.name}`,
    );

    expect(new Set(keys).size).toBe(keys.length);
    expect(builtInProgramTemplates).toHaveLength(30);
    for (const template of builtInProgramTemplates) {
      expect(template.organizationId).toBeNull();
      expect(template.isBuiltIn).toBe(true);
      expect(template.isActive).toBe(true);
      expect(template.skillArea).toBeTruthy();
      expect(template.targetBehavior).toBeTruthy();
      expect(template.teachingProcedure).toBeTruthy();
      expect(template.materials).toBeTruthy();
    }
  });
});