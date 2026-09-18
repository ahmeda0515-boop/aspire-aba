export const PRIVATE_LICENSING_AUDIT_EVENTS = {
  administratorAssigned: "private_licensing_administrator_assigned",
  seatLimitChanged: "private_licensing_seat_limit_changed",
} as const;

export const PRIVATE_LICENSING_AUDIT_EVENT_TYPES = Object.values(
  PRIVATE_LICENSING_AUDIT_EVENTS,
);