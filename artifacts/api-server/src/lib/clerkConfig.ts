import { createClerkClient } from "@clerk/express";

export type AspireClerkSource = "managed" | "external";

export interface ActiveClerkConfig {
  source: AspireClerkSource;
  environment: "development" | "production";
  publishableKey: string;
  secretKey: string;
}

type ClerkEnvironment = Record<string, string | undefined>;

function required(
  environment: ClerkEnvironment,
  key: string,
): string {
  const value = environment[key]?.trim();
  if (!value) {
    throw new Error(`Missing required Clerk configuration: ${key}`);
  }
  return value;
}

/**
 * Resolve one coherent Clerk key pair for the current runtime.
 *
 * External keys remain under migration-specific secret names so switching
 * ASPIRE_CLERK_SOURCE back to "managed" is an immediate rollback that does not
 * require reconstructing the Replit-managed credentials.
 */
export function resolveClerkConfig(
  environment: ClerkEnvironment = process.env,
): ActiveClerkConfig {
  const source: AspireClerkSource =
    environment.ASPIRE_CLERK_SOURCE === "external"
      ? "external"
      : "managed";
  const production = environment.NODE_ENV === "production";

  if (source === "external") {
    return {
      source,
      environment: production ? "production" : "development",
      publishableKey: required(
        environment,
        production
          ? "EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY"
          : "EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY",
      ),
      secretKey: required(
        environment,
        production
          ? "EXTERNAL_CLERK_LIVE_SECRET_KEY"
          : "EXTERNAL_CLERK_TEST_SECRET_KEY",
      ),
    };
  }

  return {
    source,
    environment: production ? "production" : "development",
    publishableKey: required(environment, "CLERK_PUBLISHABLE_KEY"),
    secretKey: required(environment, "CLERK_SECRET_KEY"),
  };
}

let cachedClient:
  | {
      signature: string;
      client: ReturnType<typeof createClerkClient>;
    }
  | undefined;

export function getActiveClerkClient() {
  const config = resolveClerkConfig();
  const signature = `${config.source}:${config.environment}:${config.publishableKey}`;
  if (cachedClient?.signature === signature) return cachedClient.client;

  const client = createClerkClient({
    publishableKey: config.publishableKey,
    secretKey: config.secretKey,
  });
  cachedClient = { signature, client };
  return client;
}
