import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  clientsTable,
  db,
  learnerAssignmentsTable,
} from "@workspace/db";
import { createClinicOperatorFixture } from "./clinic-operator-fixture";

const fixtureTag = randomUUID();
const fixture = createClinicOperatorFixture("Team caseload");
const fixtureEmails = {
  admin: `team-admin-${fixtureTag}@example.com`,
  bcba: `team-bcba-${fixtureTag}@example.com`,
  rbt: `team-rbt-${fixtureTag}@example.com`,
  deactivatedRbt: `team-deactivated-rbt-${fixtureTag}@example.com`,
};
const learnerName = `Caseload Learner ${fixtureTag.slice(0, 8)}`;
let learnerId: number | undefined;

async function signInAndOpenTeam(page: Page, email: string) {
  await fixture.signIn(page, { email });
  await page.goto("/app/team");
  await expect(
    page.getByRole("heading", { level: 2, name: "Team", exact: true }),
  ).toBeVisible();
}

test.beforeAll(async () => {
  await fixture.setupOrganization();
  const admin = await fixture.createOperator({
    firstName: "Team",
    lastName: "Admin",
    role: "org_admin",
    emailPrefix: "team-admin",
  });
  fixtureEmails.admin = admin.email;
  const bcba = await fixture.createOperator({
    firstName: "Team",
    lastName: "BCBA",
    role: "bcba",
    emailPrefix: "team-bcba",
  });
  fixtureEmails.bcba = bcba.email;
  const rbt = await fixture.createOperator({
    firstName: "Team",
    lastName: "RBT",
    role: "rbt",
    emailPrefix: "team-rbt",
  });
  fixtureEmails.rbt = rbt.email;
  const deactivatedRbt = await fixture.createOperator({
    firstName: "Former",
    lastName: "RBT",
    role: "rbt",
    status: "deactivated",
    emailPrefix: "team-deactivated-rbt",
  });
  fixtureEmails.deactivatedRbt = deactivatedRbt.email;

  const [learner] = await db
    .insert(clientsTable)
    .values({
      organizationId: fixture.organizationId,
      therapistId: admin.localUserId,
      name: learnerName,
      dateOfBirth: "2018-04-12",
    })
    .returning({ id: clientsTable.id });
  learnerId = learner.id;
  await db.insert(learnerAssignmentsTable).values({
    learnerId,
    therapistId: rbt.localUserId,
  });
  await db.insert(learnerAssignmentsTable).values({
    learnerId,
    therapistId: deactivatedRbt.localUserId,
  });
});

test.afterAll(async () => {
  await fixture.cleanup();
});

test("administrator sees counts, expands the RBT caseload, and opens the learner", async ({
  page,
}) => {
  const teamResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/team",
  );
  await signInAndOpenTeam(page, fixtureEmails.admin);
  const teamResponse = await teamResponsePromise;
  expect(teamResponse.ok()).toBe(true);

  await expect(
    page.getByText("3 active members · 1 deactivated", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Administrators").locator("..").getByText("1", { exact: true })).toBeVisible();
  await expect(page.getByText("Therapists").locator("..").getByText("2", { exact: true })).toBeVisible();

  const payload = (await teamResponse.json()) as {
    members: Array<Record<string, unknown>>;
  };
  const deactivatedMember = payload.members.find(
    (member) => member.email === fixtureEmails.deactivatedRbt,
  );
  expect(deactivatedMember).toBeDefined();
  expect(deactivatedMember?.status).toBe("deactivated");
  expect(deactivatedMember).not.toHaveProperty("caseload");

  const deactivatedRbtCard = page
    .locator("div.bg-white.rounded-xl.border.p-4")
    .filter({ hasText: "Former RBT" });
  await expect(deactivatedRbtCard).toBeVisible();
  await expect(deactivatedRbtCard.getByText("Deactivated", { exact: true })).toBeVisible();
  await expect(deactivatedRbtCard.getByRole("button", { name: /assigned learner/ })).toHaveCount(0);
  await expect(deactivatedRbtCard.getByRole("link", { name: learnerName })).toHaveCount(0);

  const rbtCard = page
    .locator("div.bg-white.rounded-xl.border.p-4")
    .filter({ hasText: "Team RBT" });
  const caseloadToggle = rbtCard.getByRole("button", { name: "1 assigned learner" });
  await expect(caseloadToggle).toHaveAttribute("aria-expanded", "false");
  await caseloadToggle.click();
  await expect(caseloadToggle).toHaveAttribute("aria-expanded", "true");

  const learnerLink = rbtCard.getByRole("link", { name: learnerName });
  await expect(learnerLink).toBeVisible();
  await learnerLink.click();
  await expect(page).toHaveURL(new RegExp(`/app/learners/${learnerId}$`));
  await expect(
    page.getByRole("heading", { level: 2, name: learnerName, exact: true }),
  ).toBeVisible();
});

test("BCBA can see the assigned learner in the RBT caseload", async ({ page }) => {
  const teamResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/team",
  );
  await signInAndOpenTeam(page, fixtureEmails.bcba);
  const teamResponse = await teamResponsePromise;
  expect(teamResponse.ok()).toBe(true);

  const rbtCard = page
    .locator("div.bg-white.rounded-xl.border.p-4")
    .filter({ hasText: "Team RBT" });
  await rbtCard.getByRole("button", { name: "1 assigned learner" }).click();
  await expect(rbtCard.getByRole("link", { name: learnerName })).toBeVisible();

  const payload = (await teamResponse.json()) as {
    members: Array<Record<string, unknown>>;
  };
  expect(
    payload.members.some((member) => member.email === fixtureEmails.deactivatedRbt),
  ).toBe(false);
  await expect(page.getByText("Former RBT", { exact: true })).toHaveCount(0);
});

test("RBT callers receive no caseload data and cannot see it in Team", async ({
  page,
}) => {
  const teamResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/team",
  );
  await signInAndOpenTeam(page, fixtureEmails.rbt);
  const teamResponse = await teamResponsePromise;
  expect(teamResponse.ok()).toBe(true);

  const payload = (await teamResponse.json()) as {
    members: Array<Record<string, unknown>>;
  };
  expect(payload.members.length).toBe(3);
  expect(payload.members.every((member) => !("caseload" in member))).toBe(true);
  await expect(page.getByText(/assigned learner/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: learnerName })).toHaveCount(0);
});