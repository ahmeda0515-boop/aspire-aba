/**
 * Unit tests for the migration-independent invitation helpers.
 *
 * These are pure functions (no DB, no live Clerk) covering the security-critical
 * binding decision logic and the sanitization that keeps secrets out of logs.
 */

import { describe, it, expect } from "vitest";
import {
  normalizeEmail,
  isValidEmail,
  mapClerkStatus,
  canBindInvitation,
  sanitizeFailureReason,
  type StoredInvitationStatus,
} from "../invitations";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Admin@Aspire.COM ")).toBe("admin@aspire.com");
  });
});

describe("isValidEmail", () => {
  it("accepts a normal address", () => {
    expect(isValidEmail("person@example.com")).toBe(true);
  });
  it("rejects empty / malformed / no-dot-domain", () => {
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("no-at-sign")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a b@c.com")).toBe(false);
  });
  it("rejects absurdly long input", () => {
    expect(isValidEmail("a".repeat(310) + "@example.com")).toBe(false);
  });
});

describe("mapClerkStatus", () => {
  it("maps each Clerk status to a stored status", () => {
    expect(mapClerkStatus("pending")).toBe("pending");
    expect(mapClerkStatus("accepted")).toBe("accepted");
    expect(mapClerkStatus("expired")).toBe("expired");
    expect(mapClerkStatus("revoked")).toBe("revoked");
  });
});

describe("canBindInvitation", () => {
  const base = {
    storedStatus: "pending" as StoredInvitationStatus,
    invitationEmail: "owner@org.com",
    authenticatedEmail: "Owner@Org.com",
    emailVerified: true,
    clerkInvitationStatus: "accepted" as const,
  };

  it("binds when everything lines up (case-insensitive email)", () => {
    expect(canBindInvitation(base)).toEqual({ ok: true });
  });

  it("refuses when the stored invitation is not pending", () => {
    const r = canBindInvitation({ ...base, storedStatus: "accepted" });
    expect(r).toEqual({ ok: false, reason: "invitation_not_pending" });
  });

  it("refuses when Clerk has not marked it accepted", () => {
    const r = canBindInvitation({ ...base, clerkInvitationStatus: "pending" });
    expect(r).toEqual({ ok: false, reason: "clerk_invitation_not_accepted" });
  });

  it("refuses when the email is unverified", () => {
    const r = canBindInvitation({ ...base, emailVerified: false });
    expect(r).toEqual({ ok: false, reason: "email_not_verified" });
  });

  it("refuses when there is no authenticated email", () => {
    const r = canBindInvitation({ ...base, authenticatedEmail: null });
    expect(r).toEqual({ ok: false, reason: "no_authenticated_email" });
  });

  it("refuses when the emails do not match", () => {
    const r = canBindInvitation({ ...base, authenticatedEmail: "someone@else.com" });
    expect(r).toEqual({ ok: false, reason: "email_mismatch" });
  });
});

describe("sanitizeFailureReason", () => {
  it("redacts URLs", () => {
    const out = sanitizeFailureReason(new Error("failed at https://clerk.example.com/inv/abc"));
    expect(out).not.toContain("https://");
    expect(out).toContain("[url]");
  });
  it("redacts long tokens", () => {
    const token = "x".repeat(40);
    const out = sanitizeFailureReason(new Error(`bad token ${token}`));
    expect(out).not.toContain(token);
    expect(out).toContain("[redacted]");
  });
  it("caps length at 300 chars", () => {
    const out = sanitizeFailureReason(new Error("z".repeat(1000)));
    expect(out.length).toBeLessThanOrEqual(300);
  });
  it("handles non-Error input", () => {
    expect(sanitizeFailureReason("nope")).toBe("Unknown invitation error");
  });
});
