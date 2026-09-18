import {
  type Appointment,
  type AppointmentServiceType,
  type AppointmentStatus,
  type AppointmentUpdateInput,
} from "@/lib/api";

export type AppointmentEditValues = {
  learnerId: number;
  serviceType: AppointmentServiceType;
  participantIds: string[];
  title: string;
  timezone: string;
  location: string;
  notes: string;
  status: AppointmentStatus;
};

function sameIds(left: string[], right: string[]) {
  const leftSorted = [...left].sort();
  const rightSorted = [...right].sort();
  return leftSorted.length === rightSorted.length &&
    leftSorted.every((id, index) => id === rightSorted[index]);
}

export function changedAppointmentFields(
  appointment: Appointment,
  values: AppointmentEditValues,
  startsAt: string,
  endsAt: string,
): AppointmentUpdateInput {
  const changes: AppointmentUpdateInput = {};
  if (values.learnerId !== appointment.learnerId) changes.learnerId = values.learnerId;
  if (values.serviceType !== appointment.serviceType) changes.serviceType = values.serviceType;
  if (!sameIds(values.participantIds, appointment.participants.map(({ id }) => id))) {
    changes.participantIds = values.participantIds;
  }
  if (values.title.trim() !== appointment.title) changes.title = values.title.trim();
  if (Date.parse(startsAt) !== Date.parse(appointment.startsAt)) changes.startsAt = startsAt;
  if (Date.parse(endsAt) !== Date.parse(appointment.endsAt)) changes.endsAt = endsAt;
  if (values.timezone !== appointment.timezone) changes.timezone = values.timezone;
  if (values.location.trim() !== (appointment.location ?? "")) {
    changes.location = values.location.trim();
  }
  if (values.notes.trim() !== (appointment.notes ?? "")) changes.notes = values.notes.trim();
  if (values.status !== appointment.status) changes.status = values.status;
  return changes;
}