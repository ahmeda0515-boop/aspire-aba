import { describe, expect, it } from "vitest";
import { changedAppointmentFields, type AppointmentEditValues } from "./appointmentEdit";
import type { Appointment } from "./api";

const appointment: Appointment = {
  id: 42,
  learnerId: 7,
  learnerName: "Test Learner",
  title: "Direct treatment",
  startsAt: "2026-06-01T14:00:00.000Z",
  endsAt: "2026-06-01T15:00:00.000Z",
  timezone: "America/Chicago",
  location: "Room 2",
  notes: "Bring materials",
  status: "scheduled",
  recurrenceSeriesId: "f60c04a2-8c8a-43ae-a829-87e2b43d1a1b",
  participants: [{
    id: "user-1",
    email: "therapist@example.com",
    firstName: "Test",
    lastName: "Therapist",
    role: "rbt",
  }],
  createdAt: "2026-05-01T00:00:00.000Z",
  updatedAt: "2026-05-01T00:00:00.000Z",
};

const values: AppointmentEditValues = {
  learnerId: appointment.learnerId,
  participantIds: ["user-1"],
  title: appointment.title,
  timezone: appointment.timezone,
  location: appointment.location!,
  notes: appointment.notes!,
  status: "scheduled",
};

describe("changedAppointmentFields", () => {
  it("omits unchanged schedule fields from a metadata-only edit", () => {
    expect(changedAppointmentFields(
      appointment,
      { ...values, title: "Renamed series" },
      "2026-06-01T09:00:00-05:00",
      "2026-06-01T10:00:00-05:00",
    )).toEqual({ title: "Renamed series" });
  });

  it("includes schedule fields only when the manager changes them", () => {
    expect(changedAppointmentFields(
      appointment,
      values,
      "2026-06-01T09:30:00-05:00",
      "2026-06-01T10:30:00-05:00",
    )).toEqual({
      startsAt: "2026-06-01T09:30:00-05:00",
      endsAt: "2026-06-01T10:30:00-05:00",
    });
  });
});