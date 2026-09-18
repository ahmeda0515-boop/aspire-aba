import { expect, test } from "@playwright/test";
import {
  createClinicOperatorFixture,
  type ClinicOperator,
} from "./clinic-operator-fixture";

const fixture = createClinicOperatorFixture("Manager authentication");
let manager: ClinicOperator;

test.beforeAll(async () => {
  manager = await fixture.createOperator({
    firstName: "Browser",
    lastName: "Manager",
    role: "org_admin",
    emailPrefix: "manager-auth",
  });
});

test.afterAll(async () => {
  await fixture.cleanup();
});

test("programmatic Clerk sign-in resolves the linked clinic manager", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const meResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/me",
  );

  await fixture.signIn(page, manager);
  await page.goto("/app/settings");

  const meResponse = await meResponsePromise;
  expect(meResponse.ok()).toBe(true);
  const me = (await meResponse.json()) as {
    id: string;
    tenantState: string;
    tenant: {
      organizationId: number;
      role: string;
      accessFingerprint: string;
    } | null;
  };
  expect(me.id).toBe(manager.localUserId);
  expect(me.tenantState).toBe("active");
  expect(me.tenant).toMatchObject({
    organizationId: fixture.organizationId,
    role: "org_admin",
  });
  expect(me.tenant?.accessFingerprint).toEqual(expect.any(String));
  expect(me.tenant?.accessFingerprint.length).toBeGreaterThan(0);

  await expect(
    page.getByTestId("authorization-email-reconciliation-queue"),
  ).toBeVisible();

  await page.goto("/app/team");
  await expect(
    page.getByRole("main").getByText("Browser Manager", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Therapist", { exact: true })).toHaveCount(0);
  await expect(
    page.locator('select').filter({ has: page.locator('option[value="org_admin"]') }),
  ).toHaveValue("admin");

  await page.reload();
  await expect(
    page.getByRole("main").getByText("Browser Manager", { exact: true }),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});