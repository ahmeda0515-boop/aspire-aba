import { request, test as setup } from "@playwright/test";
import { clerkSetup } from "@clerk/testing/playwright";

setup(
  "verify services and configure the selected Clerk test tenant",
  async ({ baseURL }) => {
    if (!baseURL) {
      throw new Error("Browser test base URL is not configured.");
    }

    const client = await request.newContext({
      baseURL,
      timeout: 10_000,
    });

    try {
      const siteResponse = await client.get("/");
      if (!siteResponse.ok()) {
        throw new Error(`web app returned HTTP ${siteResponse.status()}`);
      }

      const apiResponse = await client.get("/api/healthz");
      if (!apiResponse.ok()) {
        throw new Error(`API returned HTTP ${apiResponse.status()}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Portia browser-test service preflight failed for ${baseURL}: ${detail}. ` +
          "The web app and API must both be reachable before Clerk setup runs.",
      );
    } finally {
      await client.dispose();
    }

    await clerkSetup({ debug: false });
  },
);
