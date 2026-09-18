import { describe, expect, it } from "vitest";
import { canManageClinicalWorkflows } from "./tenantAccess";

describe("canManageClinicalWorkflows", () => {
  it.each(["admin", "org_admin", "bcba"])("allows %s", (role) => {
    expect(canManageClinicalWorkflows(role)).toBe(true);
  });

  it.each(["rbt", null, undefined])("denies %s", (role) => {
    expect(canManageClinicalWorkflows(role)).toBe(false);
  });
});