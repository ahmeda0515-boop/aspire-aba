import {
  invitationRoleFor,
  type AirtableAuthorization,
  type AirtableClient,
  type AirtableStaff,
  type AirtableSupervision,
} from "./mapping";

/**
 * Works out what a sync would do, without writing anything. The same function
 * produces the preview shown to the administrator and the plan that is applied,
 * so what they approve is what happens.
 */

export type AirtableSnapshot = {
  clients: AirtableClient[];
  staff: AirtableStaff[];
  authorizations: AirtableAuthorization[];
  assessmentDates: Map<string, { cmdeDate: string | null; itpDate: string | null }>;
  supervision: AirtableSupervision[];
};

export type PortiaState = {
  learners: { id: number; name: string }[];
  learnerLinks: Map<string, { learnerId: number | null; ignored: boolean }>;
  authorizationLinks: Map<string, { authorizationId: number | null; serviceCode: string | null }>;
  supervisionLinks: Map<string, number>;
  members: { userId: string; email: string | null; role: string; status: string }[];
};

export type ClientDecision =
  | { action: "link"; learnerId: number }
  | { action: "create"; name: string }
  | { action: "ignore" };

export type SyncDecisions = {
  clients?: Record<string, ClientDecision>;
  authorizationCodes?: Record<string, string>;
};

export type ClientResolution =
  | { type: "linked"; learnerId: number; learnerName: string; source: "saved" | "decision" }
  | { type: "create"; name: string }
  | { type: "ignored" }
  | { type: "unmatched"; suggestedLearnerId: number | null };

const SERVICE_CODE_PATTERN = /^[A-Z0-9]{4,6}$/;

/** Splits an Airtable client code like "IsHur" into ["Is", "Hur"]. */
export function codeParts(code: string): string[] {
  return code.match(/[A-Z][a-z]*|[a-z]+|\d+/g) ?? [code];
}

/**
 * Suggests the learner whose name fits the code: first name starts with the
 * first part, a later name starts with the second. Only a unique fit is
 * suggested; the administrator still confirms it.
 */
export function suggestLearner(code: string | null, learners: { id: number; name: string }[]): number | null {
  if (!code) return null;
  const [first, second] = codeParts(code).map((part) => part.toLowerCase());
  const matches = learners.filter((learner) => {
    const words = learner.name.toLowerCase().split(/[\s-]+/).filter(Boolean);
    if (!words[0]?.startsWith(first)) return false;
    return second ? words.slice(1).some((word) => word.startsWith(second)) : true;
  });
  return matches.length === 1 ? matches[0].id : null;
}

export function buildSyncPlan(snapshot: AirtableSnapshot, portia: PortiaState, decisions: SyncDecisions = {}) {
  const learnerName = new Map(portia.learners.map((learner) => [learner.id, learner.name]));
  const activeMemberByEmail = new Map(
    portia.members
      .filter((member) => member.status === "active" && member.email)
      .map((member) => [member.email!.toLowerCase(), member]),
  );
  const staffMember = new Map(snapshot.staff.map((staff) => [
    staff.airtableId,
    staff.email ? activeMemberByEmail.get(staff.email) ?? null : null,
  ]));

  // ── Clients ──────────────────────────────────────────────────────────────
  const clients = snapshot.clients.map((client) => {
    const decision = decisions.clients?.[client.airtableId];
    const saved = portia.learnerLinks.get(client.airtableId);
    let resolution: ClientResolution;
    if (decision?.action === "link" && learnerName.has(decision.learnerId)) {
      resolution = { type: "linked", learnerId: decision.learnerId, learnerName: learnerName.get(decision.learnerId)!, source: "decision" };
    } else if (decision?.action === "create" && decision.name.trim()) {
      resolution = { type: "create", name: decision.name.trim().slice(0, 200) };
    } else if (decision?.action === "ignore") {
      resolution = { type: "ignored" };
    } else if (saved?.ignored) {
      resolution = { type: "ignored" };
    } else if (saved?.learnerId != null && learnerName.has(saved.learnerId)) {
      resolution = { type: "linked", learnerId: saved.learnerId, learnerName: learnerName.get(saved.learnerId)!, source: "saved" };
    } else {
      resolution = { type: "unmatched", suggestedLearnerId: suggestLearner(client.code, portia.learners) };
    }
    const dates = snapshot.assessmentDates.get(client.airtableId) ?? { cmdeDate: null, itpDate: null };
    const assignTherapistIds = [...new Set(client.staffIds
      .map((staffId) => staffMember.get(staffId))
      .filter((member): member is NonNullable<typeof member> => member != null && member.role === "rbt")
      .map((member) => member.userId))];
    return { ...client, ...dates, resolution, assignTherapistIds };
  });

  const learnerFor = new Map(clients.map((client) => [client.airtableId, client.resolution]));
  const clientCode = new Map(snapshot.clients.map((client) => [client.airtableId, client.code]));

  // A learner may be linked to only one Airtable client.
  const linkedTwice = new Set<number>();
  const seen = new Set<number>();
  for (const client of clients) {
    if (client.resolution.type !== "linked") continue;
    if (seen.has(client.resolution.learnerId)) linkedTwice.add(client.resolution.learnerId);
    seen.add(client.resolution.learnerId);
  }

  // ── Staff ────────────────────────────────────────────────────────────────
  const staff = snapshot.staff.map((entry) => {
    const member = staffMember.get(entry.airtableId);
    return {
      ...entry,
      memberUserId: member?.userId ?? null,
      memberRole: member?.role ?? null,
      invitation: !member && entry.email && entry.status !== "Inactive" ? invitationRoleFor(entry.role) : null,
    };
  });

  // ── Authorizations ───────────────────────────────────────────────────────
  const authorizations = snapshot.authorizations.map((auth) => {
    const saved = portia.authorizationLinks.get(auth.airtableId);
    const rawCode = decisions.authorizationCodes?.[auth.airtableId] ?? saved?.serviceCode ?? null;
    const serviceCode = rawCode && SERVICE_CODE_PATTERN.test(rawCode.trim().toUpperCase()) ? rawCode.trim().toUpperCase() : null;
    const resolution = auth.clientId ? learnerFor.get(auth.clientId) : undefined;
    const blocked =
      !auth.startDate || !auth.endDate || auth.endDate < auth.startDate || !(auth.unitsApproved != null && auth.unitsApproved > 0)
        ? "incomplete_in_airtable" as const
        : !resolution || (resolution.type !== "linked" && resolution.type !== "create")
          ? "client_not_matched" as const
          : !serviceCode
            ? "needs_service_code" as const
            : null;
    return {
      ...auth,
      clientCode: auth.clientId ? clientCode.get(auth.clientId) ?? null : null,
      serviceCode,
      existingAuthorizationId: saved?.authorizationId ?? null,
      blocked,
    };
  });

  // ── Supervision ──────────────────────────────────────────────────────────
  const supervision = snapshot.supervision.map((entry) => {
    const supervisor = entry.supervisorStaffId ? staffMember.get(entry.supervisorStaffId) : null;
    const supervisee = entry.superviseeStaffId ? staffMember.get(entry.superviseeStaffId) : null;
    const blocked =
      !entry.date || entry.minutes == null
        ? "incomplete_in_airtable" as const
        : !supervisor || !supervisee
          ? "staff_not_in_portia" as const
          : null;
    return {
      ...entry,
      supervisorUserId: supervisor?.userId ?? null,
      superviseeUserId: supervisee?.userId ?? null,
      existingLogId: portia.supervisionLinks.get(entry.airtableId) ?? null,
      blocked,
    };
  });

  const count = <T,>(items: T[], predicate: (item: T) => boolean) => items.filter(predicate).length;
  return {
    clients,
    staff,
    authorizations,
    supervision,
    conflicts: { learnersLinkedTwice: [...linkedTwice] },
    summary: {
      clients: {
        total: clients.length,
        linked: count(clients, (c) => c.resolution.type === "linked"),
        toCreate: count(clients, (c) => c.resolution.type === "create"),
        ignored: count(clients, (c) => c.resolution.type === "ignored"),
        unmatched: count(clients, (c) => c.resolution.type === "unmatched"),
      },
      staff: {
        total: staff.length,
        inPortia: count(staff, (s) => s.memberUserId != null),
        canInvite: count(staff, (s) => s.invitation != null),
      },
      authorizations: {
        total: authorizations.length,
        ready: count(authorizations, (a) => a.blocked == null),
        needsServiceCode: count(authorizations, (a) => a.blocked === "needs_service_code"),
        clientNotMatched: count(authorizations, (a) => a.blocked === "client_not_matched"),
        incomplete: count(authorizations, (a) => a.blocked === "incomplete_in_airtable"),
      },
      supervision: {
        total: supervision.length,
        ready: count(supervision, (s) => s.blocked == null),
        staffNotInPortia: count(supervision, (s) => s.blocked === "staff_not_in_portia"),
        incomplete: count(supervision, (s) => s.blocked === "incomplete_in_airtable"),
      },
    },
  };
}

export type SyncPlan = ReturnType<typeof buildSyncPlan>;

/** Validates the administrator's decisions from a request body. */
export function parseSyncDecisions(body: unknown): { ok: true; decisions: SyncDecisions } | { ok: false; error: string } {
  if (body == null || typeof body !== "object") return { ok: true, decisions: {} };
  const raw = body as { clients?: unknown; authorizationCodes?: unknown };
  const decisions: SyncDecisions = { clients: {}, authorizationCodes: {} };
  if (raw.clients != null) {
    if (typeof raw.clients !== "object" || Array.isArray(raw.clients)) return { ok: false, error: "clients must be an object" };
    for (const [recordId, value] of Object.entries(raw.clients as Record<string, unknown>)) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(recordId)) return { ok: false, error: "Invalid Airtable record id" };
      const decision = value as { action?: unknown; learnerId?: unknown; name?: unknown };
      if (decision?.action === "link" && Number.isInteger(decision.learnerId) && (decision.learnerId as number) > 0) {
        decisions.clients![recordId] = { action: "link", learnerId: decision.learnerId as number };
      } else if (decision?.action === "create" && typeof decision.name === "string" && decision.name.trim()) {
        decisions.clients![recordId] = { action: "create", name: decision.name.trim().slice(0, 200) };
      } else if (decision?.action === "ignore") {
        decisions.clients![recordId] = { action: "ignore" };
      } else {
        return { ok: false, error: "Each client decision must be link (with learnerId), create (with name), or ignore" };
      }
    }
  }
  if (raw.authorizationCodes != null) {
    if (typeof raw.authorizationCodes !== "object" || Array.isArray(raw.authorizationCodes)) {
      return { ok: false, error: "authorizationCodes must be an object" };
    }
    for (const [recordId, code] of Object.entries(raw.authorizationCodes as Record<string, unknown>)) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(recordId)) return { ok: false, error: "Invalid Airtable record id" };
      if (typeof code !== "string" || !SERVICE_CODE_PATTERN.test(code.trim().toUpperCase())) {
        return { ok: false, error: "Service codes must be 4–6 letters or digits, e.g. 97153" };
      }
      decisions.authorizationCodes![recordId] = code.trim().toUpperCase();
    }
  }
  return { ok: true, decisions };
}
