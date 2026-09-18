import { randomUUID } from "node:crypto";
import { createClerkClient } from "@clerk/backend";
import { clerk } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";

const publishableKey = process.env.CLERK_PUBLISHABLE_KEY;
const secretKey = process.env.CLERK_SECRET_KEY;

if (!publishableKey || !secretKey) {
  throw new Error("The selected Clerk test tenant is not configured");
}

const clerkClient = createClerkClient({ publishableKey, secretKey });
let testUserId: string | undefined;
let testEmail: string;

test.beforeAll(async () => {
  testEmail = `stale-session-${randomUUID()}@example.com`;
  const user = await clerkClient.users.createUser({
    emailAddress: [testEmail],
    phoneNumber: ["+15555550137"],
    firstName: "Session",
    lastName: "Recovery",
    skipPasswordRequirement: true,
  });
  testUserId = user.id;
});

test.afterAll(async () => {
  if (testUserId) {
    await clerkClient.users.deleteUser(testUserId);
  }
});

test("recovers only after Clerk establishes a genuinely new session", async ({
  page,
}) => {
  let signOutCalls = 0;
  let releaseSignOut: (() => void) | undefined;
  const signOutGate = new Promise<void>((resolve) => {
    releaseSignOut = resolve;
  });

  await page.exposeFunction("__recordAndWaitForSignOut", async () => {
    signOutCalls += 1;
    await signOutGate;
  });

  let responseMode: "healthy" | "stale" = "healthy";
  let healthyBearerRequests = 0;
  let staleRequests = 0;

  await page.route("**/api/me", async (route) => {
    const authorization = route.request().headers().authorization;

    if (responseMode === "stale") {
      staleRequests += 1;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Unauthorized" }),
      });
      return;
    }

    if (/^Bearer \S+$/.test(authorization ?? "")) {
      healthyBearerRequests += 1;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "browser-test-user",
        email: null,
        firstName: "Session",
        lastName: "Recovery",
        profileImageUrl: null,
        platformAdmin: false,
        licensingWorkspace: null,
        tenantState: "unattached",
        tenant: null,
      }),
    });
  });

  await page.goto("/about");
  await clerk.loaded({ page });

  await expect
    .poll(() =>
      page.evaluate(
        (selectedPublishableKey) =>
          window.Clerk.publishableKey === selectedPublishableKey,
        publishableKey,
      ),
    )
    .toBe(true);

  await page.evaluate(() => {
    const originalSignOut = window.Clerk.signOut.bind(window.Clerk);
    window.Clerk.signOut = async (options) => {
      await (
        window as typeof window & {
          __recordAndWaitForSignOut: () => Promise<void>;
        }
      ).__recordAndWaitForSignOut();
      return originalSignOut(options);
    };
  });

  await clerk.signIn({ page, emailAddress: testEmail });
  await expect
    .poll(() => page.evaluate(() => Boolean(window.Clerk.session?.id)))
    .toBe(true);

  const firstSessionId = await page.evaluate(
    () => window.Clerk.session?.id ?? null,
  );
  expect(firstSessionId).not.toBeNull();
  const runtimeMarker = randomUUID();
  await page.evaluate((marker) => {
    (
      window as typeof window & {
        __authRecoveryRuntime?: string;
      }
    ).__authRecoveryRuntime = marker;
  }, runtimeMarker);

  const healthyResult = await page.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    return api.auth.me();
  });
  expect(healthyResult.id).toBe("browser-test-user");
  expect(healthyBearerRequests).toBe(1);

  responseMode = "stale";
  try {
    await page.evaluate(async () => {
      const { api } = await import("/src/lib/api.ts");
      (
        window as typeof window & {
          __staleRequestResult?: Promise<string>;
        }
      ).__staleRequestResult = api.auth.me().then(
        () => "resolved",
        (error: unknown) =>
          error instanceof Error ? error.name : "unknown-error",
      );
    });

    await expect.poll(() => signOutCalls).toBe(1);
    expect(staleRequests).toBe(1);

    await page.evaluate(() => {
      window.history.pushState({}, "", "/features?auth-recovery-rerender=1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(
      page.getByRole("heading", { name: /Powerful features/i }),
    ).toBeVisible();
    const sameSessionSurvivedRerender = await page.evaluate(
      (sessionId) => window.Clerk.session?.id === sessionId,
      firstSessionId,
    );
    expect(sameSessionSurvivedRerender).toBe(true);

    const guardedResult = await page.evaluate(async () => {
      const { api } = await import("/src/lib/api.ts");
      try {
        await api.auth.me();
        return "resolved";
      } catch (error) {
        return error instanceof Error ? error.name : "unknown-error";
      }
    });
    expect(guardedResult).toBe("SessionInvalidError");
    expect(staleRequests).toBe(1);
    expect(signOutCalls).toBe(1);
  } finally {
    releaseSignOut?.();
  }

  await expect
    .poll(() => page.evaluate(() => window.Clerk.session === null))
    .toBe(true);
  await expect(page).toHaveURL(/\/sign-in/);
  const staleResult = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __staleRequestResult?: Promise<string>;
        }
      ).__staleRequestResult,
  );
  expect(staleResult).toBe("SessionInvalidError");
  const sameRuntime = await page.evaluate(
    (marker) =>
      (
        window as typeof window & {
          __authRecoveryRuntime?: string;
        }
      ).__authRecoveryRuntime === marker,
    runtimeMarker,
  );
  expect(sameRuntime).toBe(true);

  responseMode = "healthy";
  await clerk.signIn({ page, emailAddress: testEmail });
  await expect
    .poll(() => page.evaluate(() => Boolean(window.Clerk.session?.id)))
    .toBe(true);

  const newSessionEstablished = await page.evaluate(
    (previousSessionId) =>
      Boolean(window.Clerk.session?.id) &&
      window.Clerk.session?.id !== previousSessionId,
    firstSessionId,
  );
  expect(newSessionEstablished).toBe(true);

  const recoveredResult = await page.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    return api.auth.me();
  });
  expect(recoveredResult.id).toBe("browser-test-user");
  expect(healthyBearerRequests).toBe(2);
  expect(signOutCalls).toBe(1);
});
