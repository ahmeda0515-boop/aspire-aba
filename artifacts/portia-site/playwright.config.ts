import { defineConfig, devices } from "@playwright/test";

const e2ePort = Number(process.env.PORTIA_SITE_E2E_PORT ?? "4173");
const e2eApiPort = Number(process.env.PORTIA_SITE_E2E_API_PORT ?? "4174");
const configuredBaseUrl = process.env.PORTIA_SITE_E2E_BASE_URL?.trim();
const baseURL = configuredBaseUrl || `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: "line",
  outputDir: "../../test-results/portia-site",
  use: {
    baseURL,
    ...devices["Desktop Chrome"],
    screenshot: "off",
    trace: "off",
    video: "off",
  },
  projects: [
    {
      name: "clerk-setup",
      testMatch: /global\.setup\.ts/,
    },
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
      },
      dependencies: ["clerk-setup"],
    },
  ],
  webServer: configuredBaseUrl
    ? undefined
    : [
        {
          command: "pnpm --filter @workspace/api-server run dev",
          url: `http://127.0.0.1:${e2eApiPort}/api/healthz`,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            ...process.env,
            PORT: String(e2eApiPort),
          },
        },
        {
          command: "pnpm --filter @workspace/portia-site run dev",
          url: baseURL,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            ...process.env,
            PORT: String(e2ePort),
            PORTIA_SITE_E2E_API_TARGET: `http://127.0.0.1:${e2eApiPort}`,
          },
        },
      ],
});
