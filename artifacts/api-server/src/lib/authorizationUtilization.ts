export type AuthorizationPeriod = {
  id: number;
  startDate: string;
  endDate: string;
  serviceCode: string;
  approvedUnits: number;
  unitMinutes: number;
  remainingUnitWarningThreshold: number;
  expirationDaysWarningThreshold: number;
  status: string;
};

export type UtilizationNote = {
  sessionDate: string;
  durationMinutes: number | null;
  billingCodes: string | null;
};

export function parseBillingCodes(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((code): code is string => typeof code === "string") : [];
  } catch {
    return [];
  }
}

function calendarDayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00Z`) / 86_400_000;
}

export function calculateAuthorizationUtilization<T extends AuthorizationPeriod>(
  authorizations: T[],
  notes: UtilizationNote[],
  today: string,
) {
  const minutesByAuthorization = new Map<number, number>();

  for (const note of notes) {
    if (note.durationMinutes == null || note.durationMinutes <= 0) continue;
    const codes = parseBillingCodes(note.billingCodes);
    const matching = authorizations
      .filter((authorization) =>
        note.sessionDate >= authorization.startDate &&
        note.sessionDate <= authorization.endDate &&
        codes.includes(authorization.serviceCode))
      .sort((a, b) =>
        Number(b.status === "active") - Number(a.status === "active") ||
        b.startDate.localeCompare(a.startDate) ||
        b.id - a.id);
    const selected = matching[0];
    if (selected) {
      minutesByAuthorization.set(
        selected.id,
        (minutesByAuthorization.get(selected.id) ?? 0) + note.durationMinutes,
      );
    }
  }

  return buildAuthorizationUtilization(authorizations, minutesByAuthorization, today);
}

function buildAuthorizationUtilization<T extends AuthorizationPeriod>(
  authorizations: T[],
  minutesByAuthorization: ReadonlyMap<number, number>,
  today: string,
) {
  return authorizations.map((authorization) => {
    const usedUnits = (minutesByAuthorization.get(authorization.id) ?? 0) / authorization.unitMinutes;
    const remainingUnits = Math.max(authorization.approvedUnits - usedUnits, 0);
    const percentUsed = (usedUnits / authorization.approvedUnits) * 100;
    const daysUntilExpiration = calendarDayNumber(authorization.endDate) - calendarDayNumber(today);
    const alertReasons: ("low_remaining_units" | "expiring_soon" | "expired" | "exhausted")[] = [];
    if (usedUnits >= authorization.approvedUnits) alertReasons.push("exhausted");
    else if (remainingUnits <= authorization.remainingUnitWarningThreshold) alertReasons.push("low_remaining_units");
    if (daysUntilExpiration < 0) alertReasons.push("expired");
    else if (daysUntilExpiration <= authorization.expirationDaysWarningThreshold) alertReasons.push("expiring_soon");
    const alertSeverity = alertReasons.some((reason) => reason === "expired" || reason === "exhausted")
      ? "critical" as const
      : alertReasons.length > 0 ? "warning" as const : "none" as const;
    return { authorization, usedUnits, remainingUnits, percentUsed, daysUntilExpiration, alertSeverity, alertReasons };
  });
}

export function calculateAuthorizationUtilizationFromMinutes<T extends AuthorizationPeriod>(
  authorizations: T[],
  usedMinutesByAuthorization: ReadonlyMap<number, number>,
  today: string,
) {
  return buildAuthorizationUtilization(authorizations, usedMinutesByAuthorization, today);
}
