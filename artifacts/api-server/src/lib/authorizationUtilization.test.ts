import { describe, expect, it } from "vitest";
import {
  calculateAuthorizationUtilization,
  calculateAuthorizationUtilizationFromMinutes,
  parseBillingCodes,
} from "./authorizationUtilization";

const period = {
  id: 1,
  startDate: "2025-01-01",
  endDate: "2025-12-31",
  serviceCode: "97153",
  approvedUnits: 10,
  unitMinutes: 15,
  remainingUnitWarningThreshold: 2,
  expirationDaysWarningThreshold: 30,
  status: "active",
};

describe("authorization utilization", () => {
  it("converts duration minutes to units and emits threshold alerts", () => {
    const [result] = calculateAuthorizationUtilization([period], [
      { sessionDate: "2025-12-15", durationMinutes: 120, billingCodes: '["97153"]' },
    ], "2025-12-10");
    expect(result.usedUnits).toBe(8);
    expect(result.remainingUnits).toBe(2);
    expect(result.alertReasons).toEqual(["low_remaining_units", "expiring_soon"]);
    expect(result.alertSeverity).toBe("warning");
  });

  it("assigns an overlapping note only to latest start date then highest id", () => {
    const newer = { ...period, id: 2, startDate: "2025-06-01" };
    const tie = { ...newer, id: 3 };
    const results = calculateAuthorizationUtilization([period, newer, tie], [
      { sessionDate: "2025-07-01", durationMinutes: 30, billingCodes: '["97153"]' },
    ], "2025-07-01");
    expect(results.map((result) => result.usedUnits)).toEqual([0, 0, 2]);
  });

  it("gives an active overlapping period precedence over an archived period", () => {
    const archivedLater = { ...period, id: 2, startDate: "2025-06-01", status: "archived" };
    const results = calculateAuthorizationUtilization([period, archivedLater], [
      { sessionDate: "2025-07-01", durationMinutes: 30, billingCodes: '["97153"]' },
    ], "2025-07-01");
    expect(results.map((result) => result.usedUnits)).toEqual([2, 0]);
  });

  it("does not fabricate usage for missing durations and clamps display remaining", () => {
    const [missing] = calculateAuthorizationUtilization([period], [
      { sessionDate: "2025-07-01", durationMinutes: null, billingCodes: '["97153"]' },
    ], "2025-07-01");
    expect(missing.usedUnits).toBe(0);
    const [over] = calculateAuthorizationUtilization([period], [
      { sessionDate: "2025-07-01", durationMinutes: 300, billingCodes: '["97153"]' },
    ], "2025-07-01");
    expect(over.remainingUnits).toBe(0);
    expect(over.alertSeverity).toBe("critical");
  });

  it("treats malformed or non-array billing JSON as no codes", () => {
    expect(parseBillingCodes("{bad")).toEqual([]);
    expect(parseBillingCodes('{"code":"97153"}')).toEqual([]);
    expect(parseBillingCodes('["97153", 123]')).toEqual(["97153"]);
  });

  it("formats database-aggregated minutes without reassigning overlapping periods", () => {
    const newer = { ...period, id: 2, startDate: "2025-06-01" };
    const results = calculateAuthorizationUtilizationFromMinutes(
      [period, newer],
      new Map([[period.id, 30], [newer.id, 45]]),
      "2025-07-01",
    );
    expect(results.map((result) => result.usedUnits)).toEqual([2, 3]);
  });
});