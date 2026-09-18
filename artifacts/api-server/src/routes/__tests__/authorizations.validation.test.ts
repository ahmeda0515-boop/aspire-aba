import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({
  db: {},
  clientsTable: {},
  serviceAuthorizationsTable: {},
  sessionNotesTable: {},
}));

const { authorizationInputError } = await import("../authorizations");

const valid = {
  serviceCode: "97153",
  approvedUnits: 20,
  unitMinutes: 15,
  remainingUnitWarningThreshold: 2,
  expirationDaysWarningThreshold: 14,
};

describe("authorization route input validation", () => {
  it.each([
    ["approved units", { approvedUnits: 1.5 }],
    ["unit minutes", { unitMinutes: 7.5 }],
    ["remaining warning threshold", { remainingUnitWarningThreshold: 0.5 }],
    ["expiration warning threshold", { expirationDaysWarningThreshold: 2.5 }],
  ])("rejects fractional %s before persistence", (_label, patch) => {
    expect(authorizationInputError({ ...valid, ...patch })).toMatch(/integer/);
  });

  it("rejects whitespace-only service codes before persistence", () => {
    expect(authorizationInputError({ ...valid, serviceCode: "   " })).toBe("serviceCode must not be blank");
  });

  it("permits an outer-whitespace code so the route can normalize it", () => {
    expect(authorizationInputError({ ...valid, serviceCode: " 97153 " })).toBeNull();
  });
});