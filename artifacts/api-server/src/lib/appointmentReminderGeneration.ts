import { deliverDueAppointmentReminderEmails, generateDueAppointmentReminderEmails } from "./appointmentReminderDelivery";
import { logger } from "./logger";

const INTERVAL_MS = 60_000;
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight: Promise<void> | null = null;

export function processAppointmentReminders(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    await generateDueAppointmentReminderEmails();
    await deliverDueAppointmentReminderEmails();
  })().finally(() => { inFlight = null; });
  return inFlight;
}

export function startAutomaticAppointmentReminders(): void {
  if (timer) return;
  void processAppointmentReminders().catch((error) =>
    logger.error({ error }, "Initial appointment reminder pass failed"));
  timer = setInterval(() => {
    void processAppointmentReminders().catch((error) =>
      logger.error({ error }, "Scheduled appointment reminder pass failed"));
  }, INTERVAL_MS);
  timer.unref();
}

export function stopAutomaticAppointmentReminders(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}