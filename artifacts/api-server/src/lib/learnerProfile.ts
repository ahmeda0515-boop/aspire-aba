/**
 * Validation and role-based shaping for learner profile fields.
 */

export const PREFERRED_LANGUAGES = ["english", "somali", "spanish", "other"] as const;

const TEXT_FIELDS = [
  "maMemberId",
  "primaryPayer",
  "secondaryPayer",
  "secondaryMemberId",
  "guardianName",
  "guardianRelationship",
  "guardianPhone",
  "guardianEmail",
  "cmdeProvider",
] as const;

const DATE_FIELDS = ["cmdeDate", "itpEffectiveDate", "consentSignedDate"] as const;

/** Billing identifiers an RBT does not need to deliver therapy. */
export const PAYER_FIELDS = ["maMemberId", "primaryPayer", "secondaryPayer", "secondaryMemberId"] as const;

const MAX_TEXT = 200;

export type LearnerProfileValues = Partial<
  Record<(typeof TEXT_FIELDS)[number] | (typeof DATE_FIELDS)[number] | "preferredLanguage", string | null>
>;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/**
 * Reads the profile fields present in a request body. Absent fields are left
 * out (so PATCH leaves them unchanged); empty strings and null clear a field.
 */
export function parseLearnerProfile(
  body: Record<string, unknown>,
  today: string,
): { ok: true; values: LearnerProfileValues } | { ok: false; error: string } {
  const values: LearnerProfileValues = {};

  for (const field of TEXT_FIELDS) {
    if (!(field in body)) continue;
    const raw = body[field];
    if (raw === null || raw === "") { values[field] = null; continue; }
    if (typeof raw !== "string") return { ok: false, error: `${field} must be text` };
    const trimmed = raw.trim();
    if (trimmed.length > MAX_TEXT) return { ok: false, error: `${field} must be ${MAX_TEXT} characters or fewer` };
    values[field] = trimmed || null;
  }

  if (typeof values.guardianEmail === "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.guardianEmail)) {
    return { ok: false, error: "guardianEmail must be a valid email address" };
  }

  for (const field of DATE_FIELDS) {
    if (!(field in body)) continue;
    const raw = body[field];
    if (raw === null || raw === "") { values[field] = null; continue; }
    if (typeof raw !== "string" || !isCalendarDate(raw)) {
      return { ok: false, error: `${field} must be a YYYY-MM-DD date` };
    }
    if (raw > today) return { ok: false, error: `${field} cannot be in the future` };
    values[field] = raw;
  }

  if ("preferredLanguage" in body) {
    const raw = body.preferredLanguage;
    if (raw === null || raw === "") {
      values.preferredLanguage = null;
    } else if (typeof raw !== "string" || !(PREFERRED_LANGUAGES as readonly string[]).includes(raw)) {
      return { ok: false, error: `preferredLanguage must be one of ${PREFERRED_LANGUAGES.join(", ")}` };
    } else {
      values.preferredLanguage = raw;
    }
  }

  return { ok: true, values };
}

/** Removes payer identifiers for roles that should not see them. */
export function shapeLearnerForRole<T extends Record<string, unknown>>(learner: T, privileged: boolean): T {
  if (privileged) return learner;
  const shaped: Record<string, unknown> = { ...learner };
  for (const field of PAYER_FIELDS) delete shaped[field];
  return shaped as T;
}
