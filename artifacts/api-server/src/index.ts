import app from "./app";
import { logger } from "./lib/logger";
import { startAutomaticInvitationReconciliation } from "./lib/invitationReconciliation";
import { startAutomaticLicensingProvisioning } from "./lib/privateLicensingProvisioning";
import {
  startAutomaticAuthorizationNotificationGeneration,
  stopAutomaticAuthorizationNotificationGeneration,
} from "./lib/authorizationNotificationGeneration";
import {
  startAutomaticAppointmentReminders,
  stopAutomaticAppointmentReminders,
} from "./lib/appointmentReminderGeneration";
import { ensureBuiltInProgramTemplates } from "./lib/programTemplateSeed";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function startServer() {
  const seededTemplateCount = await ensureBuiltInProgramTemplates();
  if (seededTemplateCount > 0) {
    logger.info(
      { seededTemplateCount },
      "Seeded built-in curriculum program templates",
    );
  }

  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port }, "Server listening");
    startAutomaticInvitationReconciliation();
    startAutomaticLicensingProvisioning();
    startAutomaticAuthorizationNotificationGeneration();
    startAutomaticAppointmentReminders();
  });
}

void startServer().catch((err) => {
  logger.fatal({ err }, "Failed to initialize API server");
  process.exit(1);
});

let notificationShutdownWired = false;
if (!notificationShutdownWired) {
  notificationShutdownWired = true;
  const stopNotifications = () => {
    stopAutomaticAuthorizationNotificationGeneration();
    stopAutomaticAppointmentReminders();
  };
  process.once("SIGTERM", stopNotifications);
  process.once("SIGINT", stopNotifications);
}
