import { normalizeEmail } from "./invitations";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseGuardianGrant(body: Record<string, unknown>):
  | { ok: true; value: { email: string; guardianName: string | null; relationship: string | null } }
  | { ok: false; error: string } {
  const rawEmail = body.email;
  if (typeof rawEmail !== "string" || !EMAIL_PATTERN.test(rawEmail.trim()) || rawEmail.trim().length > 254) {
    return { ok: false, error: "A valid email address is required" };
  }
  const text = (value: unknown, field: string): string | null | { error: string } => {
    if (value == null || value === "") return null;
    if (typeof value !== "string") return { error: `${field} must be text` };
    const trimmed = value.trim();
    if (trimmed.length > 200) return { error: `${field} must be 200 characters or fewer` };
    return trimmed || null;
  };
  const guardianName = text(body.guardianName, "guardianName");
  if (guardianName && typeof guardianName === "object") return { ok: false, error: guardianName.error };
  const relationship = text(body.relationship, "relationship");
  if (relationship && typeof relationship === "object") return { ok: false, error: relationship.error };
  return {
    ok: true,
    value: {
      email: normalizeEmail(rawEmail),
      guardianName: guardianName as string | null,
      relationship: relationship as string | null,
    },
  };
}
