import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const source =
  process.env.ASPIRE_CLERK_SOURCE === "external" ? "external" : "managed";
const publishableKeyName =
  source === "external"
    ? "EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY"
    : "CLERK_PUBLISHABLE_KEY";
const secretKeyName =
  source === "external" ? "EXTERNAL_CLERK_TEST_SECRET_KEY" : "CLERK_SECRET_KEY";
const baseUrl = process.env.PORTIA_SITE_E2E_BASE_URL?.trim();
const playwrightArgs = process.argv.slice(2);
if (playwrightArgs[0] === "--") {
  playwrightArgs.shift();
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required Clerk test configuration: ${name}`);
  }
  return value;
}

const child = spawn(
  "pnpm",
  [
    "exec",
    "playwright",
    "test",
    "--config",
    fileURLToPath(new URL("../playwright.config.ts", import.meta.url)),
    ...playwrightArgs,
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      ASPIRE_CLERK_SOURCE: source,
      CLERK_PUBLISHABLE_KEY: required(publishableKeyName),
      CLERK_SECRET_KEY: required(secretKeyName),
      ...(baseUrl
        ? { PORTIA_SITE_E2E_BASE_URL: baseUrl }
        : { PORTIA_SITE_E2E_BASE_URL: "" }),
    },
  },
);

child.on("error", (error) => {
  console.error(`Unable to start the browser test runner: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`Browser test runner stopped by signal ${signal}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = code ?? 1;
});
