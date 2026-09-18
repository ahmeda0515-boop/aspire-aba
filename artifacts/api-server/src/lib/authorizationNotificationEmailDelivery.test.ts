import { describe, expect, it } from "vitest";
import {
  authorizationEmailRetryDelayMinutes,
  currentVerifiedPrimaryEmail,
} from "./authorizationNotificationEmailDelivery";

describe("authorization notification email delivery", () => {
  it("backs off retries without ever delaying them for more than a day", () => {
    expect(authorizationEmailRetryDelayMinutes(1)).toBe(2);
    expect(authorizationEmailRetryDelayMinutes(5)).toBe(32);
    expect(authorizationEmailRetryDelayMinutes(20)).toBe(1024);
  });

  it("uses only the current verified Clerk primary email", () => {
    expect(currentVerifiedPrimaryEmail({
      primaryEmailAddressId: "new",
      emailAddresses: [
        { id: "old", emailAddress: "old@example.com", verification: { status: "verified" } },
        { id: "new", emailAddress: "new@example.com", verification: { status: "verified" } },
      ],
    })).toBe("new@example.com");
    expect(currentVerifiedPrimaryEmail({
      primaryEmailAddressId: "new",
      emailAddresses: [
        { id: "old", emailAddress: "old@example.com", verification: { status: "verified" } },
        { id: "new", emailAddress: "new@example.com", verification: { status: "unverified" } },
      ],
    })).toBeNull();
    expect(currentVerifiedPrimaryEmail({
      primaryEmailAddressId: null,
      emailAddresses: [
        { id: "old", emailAddress: "old@example.com", verification: { status: "verified" } },
      ],
    })).toBeNull();
  });
});