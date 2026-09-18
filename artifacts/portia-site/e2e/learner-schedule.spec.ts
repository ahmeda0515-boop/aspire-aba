import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import {
  appointmentReminderEmailOutboxTable,
  clientsTable,
  db,
} from "@workspace/db";
import {
  createClinicOperatorFixture,
  type ClinicOperator,
} from "./clinic-operator-fixture";
import { zonedDateTimeToIso } from "../src/lib/schedule";

const fixture = createClinicOperatorFixture("Learner schedule");
let manager: ClinicOperator;
let careTeamMember: ClinicOperator;
let learnerId: number;
let deliveredReminderId: number;
let notDeliveredReminderId: number;
const learnerName = `Schedule Learner ${Date.now()}`;
const appointmentTitle = `Care team visit ${Date.now()}`;

test.beforeAll(async () => {
  manager = await fixture.createOperator({
    firstName: "Schedule",
    lastName: "Manager",
    role: "org_admin",
    emailPrefix: "schedule-manager",
  });
  careTeamMember = await fixture.createOperator({
    firstName: "Schedule",
    lastName: "Therapist",
    role: "rbt",
    emailPrefix: "schedule-therapist",
  });
  const [learner] = await db
    .insert(clientsTable)
    .values({
      organizationId: fixture.organizationId,
      therapistId: manager.localUserId,
      name: learnerName,
    })
    .returning({ id: clientsTable.id });
  learnerId = learner.id;

  const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
  const inertDeliveryTime = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  const reminderPayload = {
    appointmentId: 900_000_000,
    appointmentRevision: 1,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    timezone: "UTC",
    title: "Reminder reconciliation fixture",
    learnerName,
    participantName: "Schedule Therapist",
    location: null,
  };
  const reminders = await db
    .insert(appointmentReminderEmailOutboxTable)
    .values([
      {
        organizationId: fixture.organizationId,
        appointmentRevision: 1,
        recipientUserId: careTeamMember.localUserId,
        recipientEmail: careTeamMember.email,
        scheduledFor: inertDeliveryTime,
        nextAttemptAt: inertDeliveryTime,
        deduplicationKey: `schedule-reconciliation-delivered-${Date.now()}`,
        payload: reminderPayload,
        reconciliationRequired: true,
      },
      {
        organizationId: fixture.organizationId,
        appointmentRevision: 1,
        recipientUserId: careTeamMember.localUserId,
        recipientEmail: careTeamMember.email,
        scheduledFor: inertDeliveryTime,
        nextAttemptAt: inertDeliveryTime,
        deduplicationKey: `schedule-reconciliation-not-delivered-${Date.now()}`,
        payload: reminderPayload,
        reconciliationRequired: true,
      },
    ])
    .returning({ id: appointmentReminderEmailOutboxTable.id });
  [deliveredReminderId, notDeliveredReminderId] = reminders.map(({ id }) => id);
});

test.afterAll(async () => {
  await fixture.cleanup();
});

test("manager creates, completes, conflicts, and deletes an appointment", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await fixture.signIn(page, manager);
  await page.goto("/app/schedule");
  await expect(page.getByRole("heading", { name: "Clinic schedule" })).toBeVisible();
  await expect(page.getByTestId("button-view-day")).toBeVisible();
  await expect(page.getByTestId("button-view-week")).toBeVisible();
  await expect(page.getByTestId("button-view-upcoming")).toBeVisible();

  const appointmentDate = new Date();
  appointmentDate.setDate(appointmentDate.getDate() + 1);
  const dateValue = appointmentDate.toISOString().slice(0, 10);

  async function fillAppointment(title: string) {
    await page.getByTestId("select-appointment-learner").selectOption(String(learnerId));
    await page.getByTestId("select-appointment-service-type").selectOption("caregiver_training");
    await page.getByTestId("input-appointment-title").fill(title);
    await page.getByTestId(`checkbox-participant-${manager.localUserId}`).check();
    await page.getByTestId("input-appointment-date").fill(dateValue);
    await page.getByTestId("input-appointment-start").fill("10:00");
    await page.getByTestId("input-appointment-end-date").fill(dateValue);
    await page.getByTestId("input-appointment-end").fill("11:00");
    await page.getByTestId("input-appointment-location").fill("Clinic room 2");
  }

  await page.getByTestId("button-create-appointment").click();
  await fillAppointment(appointmentTitle);
  await page.getByTestId("button-save-appointment").click();
  await expect(page.getByText("Appointment created", { exact: true })).toBeVisible();

  await page.getByTestId("button-view-upcoming").click();
  const card = page.getByRole("button", { name: new RegExp(appointmentTitle) });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Caregiver Training");

  await card.click();
  await page.getByTestId("select-appointment-status").selectOption("completed");
  await page.getByTestId("button-save-appointment").click();
  await expect(page.getByText("Appointment updated", { exact: true })).toBeVisible();
  await expect(card.getByText("completed", { exact: true })).toBeVisible();

  await page.goto(`/app/learners/${learnerId}`);
  await expect(page.getByTestId("card-learner-upcoming-appointments")).toBeVisible();
  await expect(page.getByText(appointmentTitle, { exact: true })).toBeVisible();
  await expect(page.getByTestId("link-learner-schedule").locator("..")).toHaveAttribute(
    "href",
    `/app/schedule?learnerId=${learnerId}`,
  );

  await page.goto("/app/schedule");
  await page.getByTestId("button-create-appointment").click();
  await fillAppointment(`${appointmentTitle} overlap`);
  await page.getByTestId("button-save-appointment").click();
  await expect(page.getByTestId("status-appointment-submit-error")).toContainText(
    "Scheduling conflict",
  );
  await expect(page.getByText(`${appointmentTitle} overlap`, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).first().click();

  await page.getByTestId("button-view-upcoming").click();
  await card.click();
  await page.getByTestId("button-delete-appointment").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Appointment deleted", { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Clinic schedule" })).toBeVisible();
  await expect(page.getByTestId("button-create-appointment")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
  expect(pageErrors).toEqual([]);
});

test("renders an appointment under its declared timezone date across a device-zone boundary", async ({
  page,
}) => {
  await fixture.signIn(page, manager);
  const target = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const targetDate = target.toISOString().slice(0, 10);
  const title = `Tokyo boundary ${Date.now()}`;
  const response = await page.request.post("/api/appointments", {
    data: {
      learnerId,
      serviceType: "direct_therapy",
      title,
      startsAt: zonedDateTimeToIso(targetDate, "00:30", "Asia/Tokyo"),
      endsAt: zonedDateTimeToIso(targetDate, "01:30", "Asia/Tokyo"),
      timezone: "Asia/Tokyo",
      participantIds: [manager.localUserId],
      recurrence: "none",
    },
  });
  expect(response.ok()).toBe(true);

  await page.goto("/app/schedule");
  await page.getByTestId("button-view-upcoming").click();
  const card = page.getByRole("button", { name: new RegExp(title) });
  await expect(card).toBeVisible();
  await expect(card).toContainText("12:30 AM–1:30 AM");
  await expect(card).toContainText("Asia/Tokyo");
  const expectedHeading = new Date(`${targetDate}T12:00:00Z`).toLocaleDateString(
    "en-US",
    { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" },
  );
  await expect(page.getByRole("heading", { name: expectedHeading })).toBeVisible();

  const overnightTitle = `Tokyo overnight ${Date.now()}`;
  const nextDate = new Date(`${targetDate}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  await page.getByTestId("button-create-appointment").click();
  await page.getByTestId("select-appointment-learner").selectOption(String(learnerId));
  await page.getByTestId("input-appointment-title").fill(overnightTitle);
  await page.getByTestId(`checkbox-participant-${manager.localUserId}`).check();
  await page.getByTestId("input-appointment-date").fill(targetDate);
  await page.getByTestId("input-appointment-start").fill("02:00");
  await page.getByTestId("input-appointment-end-date").fill(nextDate.toISOString().slice(0, 10));
  await page.getByTestId("input-appointment-end").fill("01:00");
  await page.getByTestId("input-appointment-timezone").fill("America/");
  await page.getByTestId("button-save-appointment").click();
  await expect(page.getByTestId("status-appointment-submit-error")).toBeVisible();
  await page.getByTestId("input-appointment-timezone").fill("Asia/Tokyo");
  await page.getByTestId("button-save-appointment").click();
  await expect(page.getByText("Appointment created", { exact: true })).toBeVisible();
  const overnightCard = page.getByRole("button", { name: new RegExp(overnightTitle) });
  await expect(overnightCard).toContainText("2:00 AM–1:00 AM");
});

test("manager persists disabled reminders and reconciles ambiguous deliveries", async ({
  page,
}) => {
  await fixture.signIn(page, manager);
  await page.goto("/app/schedule");

  const settings = page.getByTestId("appointment-reminder-settings");
  await expect(settings).toBeVisible();
  const enabledSwitch = page.getByTestId("switch-appointment-reminders-enabled");
  if ((await enabledSwitch.getAttribute("data-state")) === "checked") {
    await enabledSwitch.click();
  }
  await page.getByTestId("input-appointment-reminder-lead").fill("95");
  await page.getByTestId("button-save-appointment-reminders").click();
  await expect(
    page.getByText("Appointment reminder preference saved", { exact: true }),
  ).toBeVisible();

  await page.reload();
  await expect(settings).toBeVisible();
  await expect(enabledSwitch).toHaveAttribute("data-state", "unchecked");
  await expect(page.getByTestId("input-appointment-reminder-lead")).toHaveValue("95");

  const reconciliationNote = `Confirmed with provider ${Date.now()}`;
  await page
    .getByTestId(`input-reminder-reconciliation-note-${deliveredReminderId}`)
    .fill(reconciliationNote);
  await page
    .getByTestId(`button-reminder-mark-delivered-${deliveredReminderId}`)
    .click();
  await expect(
    page.getByText("Reminder marked delivered", { exact: true }),
  ).toBeVisible();

  await page
    .getByTestId(`button-reminder-mark-not-delivered-${notDeliveredReminderId}`)
    .click();
  await expect(
    page.getByText("Reminder marked not delivered", { exact: true }),
  ).toBeVisible();

  const stored = await db
    .select({
      id: appointmentReminderEmailOutboxTable.id,
      outcome: appointmentReminderEmailOutboxTable.reconciledOutcome,
      note: appointmentReminderEmailOutboxTable.reconciliationNote,
    })
    .from(appointmentReminderEmailOutboxTable)
    .where(eq(appointmentReminderEmailOutboxTable.organizationId, fixture.organizationId));
  expect(stored).toEqual(expect.arrayContaining([
    { id: deliveredReminderId, outcome: "delivered", note: reconciliationNote },
    { id: notDeliveredReminderId, outcome: "not_delivered", note: null },
  ]));
});

test("care-team members cannot see reminder controls or delivery audit data", async ({
  page,
}) => {
  await fixture.signIn(page, careTeamMember);
  await page.goto("/app/schedule");
  await expect(page.getByRole("heading", { name: "Clinic schedule" })).toBeVisible();
  await expect(page.getByTestId("appointment-reminder-settings")).toHaveCount(0);
  await expect(page.getByText("Recent delivery status", { exact: true })).toHaveCount(0);

  const preferencesResponse = await page.request.get(
    "/api/appointment-reminders/preferences",
  );
  const deliveriesResponse = await page.request.get(
    "/api/appointment-reminders/deliveries",
  );
  expect(preferencesResponse.status()).toBe(403);
  expect(deliveriesResponse.status()).toBe(403);
});
