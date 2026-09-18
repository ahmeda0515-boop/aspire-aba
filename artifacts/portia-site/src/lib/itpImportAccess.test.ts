import { describe, expect, it } from "vitest";
import { canManageItpImport } from "./itpImportAccess";

describe("ITP import access", () => {
  it.each(["admin", "org_admin", "bcba"])("allows %s", (role) => {
    expect(canManageItpImport(role)).toBe(true);
  });

  it.each(["rbt", "bt", "", null, undefined])("denies %s", (role) => {
    expect(canManageItpImport(role)).toBe(false);
  });
});