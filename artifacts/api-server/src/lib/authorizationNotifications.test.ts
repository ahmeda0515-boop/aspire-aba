import { describe, expect, it } from "vitest";
import {
  isAuthorizationNotificationManager,
  canClaimDailyDigest,
  isEligibleAuthorizationNotificationRecipient,
  isImmediateRefreshDue,
  isDailyDigestDue,
  parseNotificationId,
  usesImmediateGenerationCadence,
} from "./authorizationNotifications";
import { calculateAuthorizationUtilization } from "./authorizationUtilization";

describe("authorization notifications", () => {
  it("allows only active-tenant manager role names", () => {
    expect(isAuthorizationNotificationManager("org_admin")).toBe(true);
    expect(isAuthorizationNotificationManager("bcba")).toBe(true);
    expect(isAuthorizationNotificationManager("admin")).toBe(false);
    expect(isAuthorizationNotificationManager("rbt")).toBe(false);
  });

  it("generates a daily digest only after its UTC hour and once per UTC day", () => {
    const generatedYesterday = new Date("2025-04-08T22:00:00.000Z");
    expect(isDailyDigestDue(
      new Date("2025-04-09T07:59:59.000Z"),
      generatedYesterday,
      8,
    )).toBe(false);
    expect(isDailyDigestDue(
      new Date("2025-04-09T08:00:00.000Z"),
      generatedYesterday,
      8,
    )).toBe(true);
    expect(isDailyDigestDue(
      new Date("2025-04-09T18:00:00.000Z"),
      new Date("2025-04-09T08:00:00.000Z"),
      8,
    )).toBe(false);
    expect(isDailyDigestDue(
      new Date("2026-01-01T23:00:00.000Z"),
      null,
      23,
    )).toBe(true);
    expect(canClaimDailyDigest(
      new Date("2025-04-09T08:03:00.000Z"),
      generatedYesterday,
      new Date("2025-04-09T08:00:00.000Z"),
      8,
    )).toBe(false);
    expect(canClaimDailyDigest(
      new Date("2025-04-09T08:05:00.000Z"),
      generatedYesterday,
      new Date("2025-04-09T08:00:00.000Z"),
      8,
    )).toBe(true);
  });

  it("rejects invalid notification route identifiers", () => {
    expect(parseNotificationId("17")).toBe(17);
    expect(parseNotificationId("NaN")).toBeNull();
    expect(parseNotificationId("1.5")).toBeNull();
    expect(parseNotificationId("0")).toBeNull();
    expect(parseNotificationId("-1")).toBeNull();
  });

  it("refreshes immediate feeds at most once per minute", () => {
    const now = new Date("2025-04-09T08:00:00.000Z");
    expect(isImmediateRefreshDue(now, null)).toBe(true);
    expect(isImmediateRefreshDue(now, new Date("2025-04-09T07:59:01.000Z"))).toBe(false);
    expect(isImmediateRefreshDue(now, new Date("2025-04-09T07:59:00.000Z"))).toBe(true);
  });

  it("only considers active manager memberships in the same active organization eligible", () => {
    const valid = {
      enabled: true,
      preferenceOrganizationId: 7,
      membershipOrganizationId: 7,
      membershipRole: "bcba",
      membershipStatus: "active",
      organizationStatus: "active",
      userStatus: "active",
    };
    expect(isEligibleAuthorizationNotificationRecipient(valid)).toBe(true);
    expect(isEligibleAuthorizationNotificationRecipient({ ...valid, membershipRole: "rbt" })).toBe(false);
    expect(isEligibleAuthorizationNotificationRecipient({ ...valid, membershipStatus: "deactivated" })).toBe(false);
    expect(isEligibleAuthorizationNotificationRecipient({ ...valid, organizationStatus: "suspended" })).toBe(false);
    expect(isEligibleAuthorizationNotificationRecipient({ ...valid, userStatus: "deactivated" })).toBe(false);
    expect(isEligibleAuthorizationNotificationRecipient({ ...valid, membershipOrganizationId: 8 })).toBe(false);
  });

  it("refreshes immediately when immediate email is enabled independently of feed cadence", () => {
    expect(usesImmediateGenerationCadence({
      cadence: "daily_digest",
      immediateEmailEnabled: true,
    })).toBe(true);
    expect(usesImmediateGenerationCadence({
      cadence: "daily_digest",
      immediateEmailEnabled: false,
    })).toBe(false);
  });

  it("uses the shared dashboard calculation for risk severity and reasons", () => {
    const [risk] = calculateAuthorizationUtilization([{
      id: 9,
      startDate: "2025-01-01",
      endDate: "2025-01-10",
      serviceCode: "97153",
      approvedUnits: 10,
      unitMinutes: 15,
      remainingUnitWarningThreshold: 2,
      expirationDaysWarningThreshold: 3,
      status: "active",
    }], [{
      sessionDate: "2025-01-09",
      durationMinutes: 150,
      billingCodes: JSON.stringify(["97153"]),
    }], "2025-01-09");

    expect(risk.alertSeverity).toBe("critical");
    expect(risk.alertReasons).toEqual(["exhausted", "expiring_soon"]);
  });
});