import { describe, expect, it } from "vitest";
import {
  PRODUCTION_APP_ORIGIN,
  resolveAppOrigin,
  resolveGeneratedDeploymentRedirect,
} from "./appOrigin";

describe("Aspire application origin", () => {
  it("routes apex-domain sign-in links to the application subdomain", () => {
    expect(resolveAppOrigin(undefined, "aspireaba.net"))
      .toBe(PRODUCTION_APP_ORIGIN);
    expect(resolveAppOrigin(undefined, "www.aspireaba.net"))
      .toBe(PRODUCTION_APP_ORIGIN);
  });

  it("uses an explicit valid origin and rejects invalid configuration", () => {
    expect(resolveAppOrigin("https://example.com/path", "aspireaba.net"))
      .toBe("https://example.com");
    expect(resolveAppOrigin("not a URL", "app.aspireaba.net")).toBeNull();
  });

  it("redirects generated deployment URLs to the Clerk-approved app domain", () => {
    expect(
      resolveGeneratedDeploymentRedirect(
        "https://aspire-pro-streamlined.replit.app/sign-in?from=team#start",
      ),
    ).toBe("https://app.aspireaba.net/sign-in?from=team#start");
    expect(
      resolveGeneratedDeploymentRedirect("https://app.aspireaba.net/sign-in"),
    ).toBeNull();
    expect(
      resolveGeneratedDeploymentRedirect("https://example.com/sign-in"),
    ).toBeNull();
  });
});