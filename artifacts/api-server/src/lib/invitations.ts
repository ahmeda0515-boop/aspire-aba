/**
 * Migration-independent helpers for the first-administrator invitation flow.
 *
 * These pure functions contain the security-critical decision logic and are
 * unit-tested in isolation (no DB, no live Clerk). Route handlers wire them to
 * Clerk and the database.
 */

/** Normalize an email for storage/comparison: trim + lowercase. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Basic email shape validation (server-side; never trust the client). */
export function isValidEmail(raw: string): boolean {
  const email = raw.trim();
  if (email.length === 0 || email.length > 320) return false;
  // Deliberately conservative single-@ check with a dotted domain.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Clerk individual-invitation lifecycle status. */
export type ClerkInvitationStatus = "pending" | "accepted" | "revoked" | "expired";

/** Our stored invitation lifecycle status. */
export type StoredInvitationStatus =
  | "pending"
  | "accepted"
  | "expired"
  | "revoked"
  | "failed";

/**
 * Map a Clerk invitation status onto our stored status. Kept separate so the
 * mapping is explicit and testable.
 */
export function mapClerkStatus(status: ClerkInvitationStatus): StoredInvitationStatus {
  switch (status) {
    case "pending":
      return "pending";
    case "accepted":
      return "accepted";
    case "expired":
      return "expired";
    case "revoked":
      return "revoked";
  }
}

/**
 * Decide whether an authenticated Clerk identity may be bound to a stored
 * invitation on acceptance / JIT reconciliation.
 *
 * ALL of the following must hold:
 *   - the stored invitation is still pending,
 *   - the authenticated user's verified primary email (normalized) matches the
 *     invitation email (normalized),
 *   - Clerk reports the underlying invitation as accepted.
 *
 * No client-supplied value participates in this decision — the caller must pass
 * the server-fetched Clerk identity email and the server-fetched Clerk
 * invitation status.
 */
export function canBindInvitation(args: {
  storedStatus: StoredInvitationStatus;
  invitationEmail: string;
  authenticatedEmail: string | null;
  emailVerified: boolean;
  clerkInvitationStatus: ClerkInvitationStatus;
}): { ok: true } | { ok: false; reason: string } {
  if (args.storedStatus !== "pending") {
    return { ok: false, reason: "invitation_not_pending" };
  }
  if (args.clerkInvitationStatus !== "accepted") {
    return { ok: false, reason: "clerk_invitation_not_accepted" };
  }
  if (!args.emailVerified) {
    return { ok: false, reason: "email_not_verified" };
  }
  if (args.authenticatedEmail == null) {
    return { ok: false, reason: "no_authenticated_email" };
  }
  if (normalizeEmail(args.authenticatedEmail) !== normalizeEmail(args.invitationEmail)) {
    return { ok: false, reason: "email_mismatch" };
  }
  return { ok: true };
}

/**
 * Produce a sanitized failure reason from an unknown error, safe to persist and
 * return to a platform admin. Never includes tokens, invitation URLs, or PII
 * beyond what the admin already supplied.
 */
export function sanitizeFailureReason(err: unknown): string {
  if (err instanceof Error) {
    // Strip anything that looks like a URL or long token.
    const cleaned = err.message
      .replace(/https?:\/\/\S+/gi, "[url]")
      .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]");
    return cleaned.slice(0, 300);
  }
  return "Unknown invitation error";
}
