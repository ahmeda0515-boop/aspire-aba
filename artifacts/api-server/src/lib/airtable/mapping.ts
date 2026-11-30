/**
 * Field mapping for the ACCS OPERATIONS Airtable base.
 *
 * Tables and fields are referenced by Airtable ID, which survives renames in
 * Airtable. If a field is deleted or recreated in Airtable, update its ID here.
 * Values arrive from the REST API with `returnFieldsByFieldId=true`: selects
 * are strings, links are arrays of record IDs, dates are YYYY-MM-DD.
 */

export const AIRTABLE_TABLES = {
  staff: {
    id: "tblnjpfX4L2WyHtfq",
    fields: {
      name: "fldGtOFi3oTS0Vyt8",
      role: "fldXEOYYC3AOxPRtR",
      status: "fldwHYFHc9JJDNfes",
      hireDate: "fld618azNwSmcCEPh",
      email: "fldJAbS2bxnAu3WhN",
      backgroundStudyStatus: "fldWCxVEi4hDP6chx",
      backgroundStudyDate: "fldr6hDbEATsm93Zx",
      cprExpiration: "fldUtvzpEJnSNCwV0",
      firstAidExpiration: "fldng55L72doU66vU",
      annualTrainingHours: "fldQ476xW3bPuiGUV",
      providesObservationDirection: "flduIJHdPfvRdGeWJ",
    },
  },
  clients: {
    id: "tblvmXFK4UrX4ZgBN",
    fields: {
      clientId: "fldEQ3aHiY9IVH14g",
      status: "fldetRLXpAQyR75n6",
      payer: "fldP89B5oEaMzND5m",
      startDate: "fldTv2EoB0k5Bb34G",
      serviceSetting: "fld2Idi60riTJgrdD",
      primaryQsp: "fldZhLoWTjkiGyJ4F",
      assignedStaff: "fldwvia6xw3SM6fbk",
      transportationNeeded: "fld6r8JUT5hcBiDSP",
      dietaryFormOnFile: "fld6GchrcUOAJxD8B",
    },
  },
  authorizations: {
    id: "tbl9Bykobq74Ylou5",
    fields: {
      authNumber: "fldDlM2QrTfD5NlHV",
      client: "fld9qk8roLWbiAk2S",
      payer: "fldDZklDbMwVD57ZP",
      startDate: "fldcn2uC9XXOqoYYD",
      endDate: "fldoMCiGCGlTgX2Xo",
      unitsApproved: "fld72M18NnLmhDsUH",
      status: "fld0pYgv99VHsrGxJ",
    },
  },
  assessments: {
    id: "tblVHyOb8YsBTjkzH",
    fields: {
      client: "fldo5d3Pu5bj2QikV",
      type: "fldIFNiDGrkwZ08FF",
      completedDate: "fldyNmWFmrJ6v7TYi",
    },
  },
  supervision: {
    id: "tbluqWNV4WwFeEg5X",
    fields: {
      staffMember: "fldZvA20CNPhCvs8X",
      supervisedBy: "fldEwT93fpHoK72dT",
      date: "fldf1KT1AGRecHzX0",
      hours: "fldYh93Vxolt4dKnE",
      type: "fldWu78kBOhJ6w4TG",
      notes: "fldGNzqAgecz9a5JP",
      client: "fldwwNZ2ydZoZ8Y4r",
      goal: "fldMt5pbRIkeU4RUT",
    },
  },
} as const;

export type AirtableRecord = { id: string; fields: Record<string, unknown> };

function text(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (value && typeof value === "object" && "name" in value && typeof (value as { name: unknown }).name === "string") {
    return ((value as { name: string }).name).trim() || null;
  }
  return null;
}

function date(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function links(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function slug(value: string | null): string | null {
  return value ? value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") : null;
}

/** Airtable payer choice → the label stored on the Portia learner profile. */
export const PAYER_LABELS: Record<string, string> = {
  MA: "MN Medical Assistance (MA)",
  PMAP: "PMAP",
  Commercial: "Commercial insurance",
  "Private Pay": "Private pay",
};

export type AirtableClient = {
  airtableId: string;
  code: string | null;
  status: string | null;
  payer: string | null;
  startDate: string | null;
  serviceSetting: string | null;
  staffIds: string[];
  transportationNeeded: boolean;
  dietaryFormOnFile: boolean;
};

export function toClient(record: AirtableRecord): AirtableClient {
  const f = AIRTABLE_TABLES.clients.fields;
  const payer = text(record.fields[f.payer]);
  return {
    airtableId: record.id,
    code: text(record.fields[f.clientId]),
    status: slug(text(record.fields[f.status])),
    payer: payer ? PAYER_LABELS[payer] ?? payer : null,
    startDate: date(record.fields[f.startDate]),
    serviceSetting: slug(text(record.fields[f.serviceSetting])),
    staffIds: [...new Set([...links(record.fields[f.primaryQsp]), ...links(record.fields[f.assignedStaff])])],
    transportationNeeded: record.fields[f.transportationNeeded] === true,
    dietaryFormOnFile: record.fields[f.dietaryFormOnFile] === true,
  };
}

export type AirtableStaff = {
  airtableId: string;
  name: string;
  email: string | null;
  role: string | null;
  status: string | null;
  hireDate: string | null;
  backgroundStudyStatus: string | null;
  backgroundStudyDate: string | null;
  cprExpiresOn: string | null;
  firstAidExpiresOn: string | null;
  annualTrainingHours: number | null;
  providesObservationDirection: boolean;
};

export function toStaff(record: AirtableRecord): AirtableStaff {
  const f = AIRTABLE_TABLES.staff.fields;
  const email = text(record.fields[f.email]);
  return {
    airtableId: record.id,
    name: text(record.fields[f.name]) ?? "Unnamed staff member",
    email: email ? email.toLowerCase() : null,
    role: text(record.fields[f.role]),
    status: text(record.fields[f.status]),
    hireDate: date(record.fields[f.hireDate]),
    backgroundStudyStatus: text(record.fields[f.backgroundStudyStatus]),
    backgroundStudyDate: date(record.fields[f.backgroundStudyDate]),
    cprExpiresOn: date(record.fields[f.cprExpiration]),
    firstAidExpiresOn: date(record.fields[f.firstAidExpiration]),
    annualTrainingHours: number(record.fields[f.annualTrainingHours]),
    providesObservationDirection: record.fields[f.providesObservationDirection] === true,
  };
}

/**
 * Portia invitation role for an Airtable staff role. QSPs and BCBAs supervise,
 * so they get BCBA access; Level I and II are behavior technicians. Level III
 * and Admin have no automatic mapping and are invited by hand.
 */
export function invitationRoleFor(role: string | null): { role: "bcba" } | { role: "rbt"; btLevel: "1" | "2" } | null {
  switch (role) {
    case "BCBA":
    case "QSP":
      return { role: "bcba" };
    case "Level I":
      return { role: "rbt", btLevel: "1" };
    case "Level II":
      return { role: "rbt", btLevel: "2" };
    default:
      return null;
  }
}

export type AirtableAuthorization = {
  airtableId: string;
  authNumber: string | null;
  clientId: string | null;
  payer: string | null;
  startDate: string | null;
  endDate: string | null;
  unitsApproved: number | null;
  status: string | null;
};

export function toAuthorization(record: AirtableRecord): AirtableAuthorization {
  const f = AIRTABLE_TABLES.authorizations.fields;
  return {
    airtableId: record.id,
    authNumber: text(record.fields[f.authNumber]),
    clientId: links(record.fields[f.client])[0] ?? null,
    payer: text(record.fields[f.payer]),
    startDate: date(record.fields[f.startDate]),
    endDate: date(record.fields[f.endDate]),
    unitsApproved: number(record.fields[f.unitsApproved]),
    status: text(record.fields[f.status]),
  };
}

/** Latest completed CMDE and ITP (or ITP progress review) date per client. */
export function latestAssessmentDates(records: AirtableRecord[]): Map<string, { cmdeDate: string | null; itpDate: string | null }> {
  const f = AIRTABLE_TABLES.assessments.fields;
  const result = new Map<string, { cmdeDate: string | null; itpDate: string | null }>();
  for (const record of records) {
    const completed = date(record.fields[f.completedDate]);
    const type = text(record.fields[f.type]);
    if (!completed || !type) continue;
    const key = type === "CMDE" ? "cmdeDate" : type === "ITP" || type === "ITP Progress Review" ? "itpDate" : null;
    if (!key) continue;
    for (const clientId of links(record.fields[f.client])) {
      const entry = result.get(clientId) ?? { cmdeDate: null, itpDate: null };
      if (!entry[key] || completed > entry[key]!) entry[key] = completed;
      result.set(clientId, entry);
    }
  }
  return result;
}

export type AirtableSupervision = {
  airtableId: string;
  superviseeStaffId: string | null;
  supervisorStaffId: string | null;
  date: string | null;
  minutes: number | null;
  type: string;
  notes: string | null;
};

const SUPERVISION_TYPES: Record<string, string> = {
  "Direct observation": "direct_observation",
  Individual: "individual",
  Group: "group",
};

export function toSupervision(record: AirtableRecord): AirtableSupervision {
  const f = AIRTABLE_TABLES.supervision.fields;
  const hours = number(record.fields[f.hours]);
  const client = text(record.fields[f.client]);
  const goal = text(record.fields[f.goal]);
  const notes = text(record.fields[f.notes]);
  return {
    airtableId: record.id,
    superviseeStaffId: links(record.fields[f.staffMember])[0] ?? null,
    supervisorStaffId: links(record.fields[f.supervisedBy])[0] ?? null,
    date: date(record.fields[f.date]),
    minutes: hours != null && hours > 0 ? Math.round(hours * 60) : null,
    type: SUPERVISION_TYPES[text(record.fields[f.type]) ?? ""] ?? "individual",
    notes: [client && `Client: ${client}`, goal && `Goal: ${goal}`, notes].filter(Boolean).join("\n") || null,
  };
}
