import { describe, expect, it } from "vitest";
import { resolveClerkConfig } from "./clerkConfig";

describe("resolveClerkConfig", () => {
  it("uses the external test pair in development", () => {
    expect(
      resolveClerkConfig({
        ASPIRE_CLERK_SOURCE: "external",
        NODE_ENV: "development",
        EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY: "pk_test_external",
        EXTERNAL_CLERK_TEST_SECRET_KEY: "sk_test_external",
      }),
    ).toEqual({
      source: "external",
      environment: "development",
      publishableKey: "pk_test_external",
      secretKey: "sk_test_external",
    });
  });

  it("uses the external live pair in production", () => {
    expect(
      resolveClerkConfig({
        ASPIRE_CLERK_SOURCE: "external",
        NODE_ENV: "production",
        EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY: "pk_live_external",
        EXTERNAL_CLERK_LIVE_SECRET_KEY: "sk_live_external",
      }),
    ).toEqual({
      source: "external",
      environment: "production",
      publishableKey: "pk_live_external",
      secretKey: "sk_live_external",
    });
  });

  it("keeps the managed pair as the rollback default", () => {
    expect(
      resolveClerkConfig({
        NODE_ENV: "production",
        CLERK_PUBLISHABLE_KEY: "pk_live_managed",
        CLERK_SECRET_KEY: "sk_live_managed",
      }),
    ).toEqual({
      source: "managed",
      environment: "production",
      publishableKey: "pk_live_managed",
      secretKey: "sk_live_managed",
    });
  });

  it("fails closed when the selected pair is incomplete", () => {
    expect(() =>
      resolveClerkConfig({
        ASPIRE_CLERK_SOURCE: "external",
        NODE_ENV: "production",
        EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY: "pk_live_external",
      }),
    ).toThrow("EXTERNAL_CLERK_LIVE_SECRET_KEY");
  });
});
