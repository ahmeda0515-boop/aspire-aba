import { describe, expect, it, vi } from "vitest";
import {
  AIRTABLE_TABLES as T,
  invitationRoleFor,
  latestAssessmentDates,
  toAuthorization,
  toClient,
  toStaff,
  toSupervision,
} from "./mapping";
import { airtableConfig, listAllRecords } from "./client";

describe("toClient", () => {
  it("maps codes, statuses, payer and staff links", () => {
    const f = T.clients.fields;
    expect(toClient({ id: "rec1", fields: {
      [f.clientId]: " IsHur ", [f.status]: "On Hold", [f.payer]: "MA", [f.startDate]: "2026-01-05",
      [f.serviceSetting]: "Center", [f.primaryQsp]: ["recQ"], [f.assignedStaff]: ["recA", "recQ"],
      [f.transportationNeeded]: true,
    } })).toEqual({
      airtableId: "rec1", code: "IsHur", status: "on_hold", payer: "MN Medical Assistance (MA)",
      startDate: "2026-01-05", serviceSetting: "center", staffIds: ["recQ", "recA"],
      transportationNeeded: true, dietaryFormOnFile: false,
    });
  });

  it("tolerates empty records and select objects", () => {
    const f = T.clients.fields;
    expect(toClient({ id: "rec2", fields: { [f.status]: { name: "Active" }, [f.startDate]: "not a date" } }))
      .toMatchObject({ code: null, status: "active", payer: null, startDate: null, staffIds: [] });
  });
});

describe("toStaff and invitationRoleFor", () => {
  it("lower-cases email and keeps credential dates", () => {
    const f = T.staff.fields;
    expect(toStaff({ id: "recS", fields: {
      [f.name]: "Rita Tech", [f.email]: "Rita@Example.com", [f.role]: "Level II", [f.cprExpiration]: "2027-03-01",
      [f.annualTrainingHours]: 12.5, [f.providesObservationDirection]: true,
    } })).toMatchObject({
      name: "Rita Tech", email: "rita@example.com", role: "Level II", cprExpiresOn: "2027-03-01",
      annualTrainingHours: 12.5, providesObservationDirection: true,
    });
  });

  it.each([
    ["BCBA", { role: "bcba" }],
    ["QSP", { role: "bcba" }],
    ["Level I", { role: "rbt", btLevel: "1" }],
    ["Level II", { role: "rbt", btLevel: "2" }],
    ["Level III", null],
    ["Admin", null],
    [null, null],
  ])("maps %s", (role, expected) => {
    expect(invitationRoleFor(role)).toEqual(expected);
  });
});

describe("toAuthorization", () => {
  it("takes the first linked client", () => {
    const f = T.authorizations.fields;
    expect(toAuthorization({ id: "recA", fields: {
      [f.authNumber]: "PA-1", [f.client]: ["recC"], [f.unitsApproved]: 400, [f.startDate]: "2026-01-01",
      [f.endDate]: "2026-06-30", [f.status]: "Active",
    } })).toEqual({
      airtableId: "recA", authNumber: "PA-1", clientId: "recC", payer: null, startDate: "2026-01-01",
      endDate: "2026-06-30", unitsApproved: 400, status: "Active",
    });
  });
});

describe("latestAssessmentDates", () => {
  it("keeps the latest completed CMDE and ITP/progress review per client", () => {
    const f = T.assessments.fields;
    const result = latestAssessmentDates([
      { id: "1", fields: { [f.client]: ["recC"], [f.type]: "CMDE", [f.completedDate]: "2024-02-01" } },
      { id: "2", fields: { [f.client]: ["recC"], [f.type]: "CMDE", [f.completedDate]: "2025-02-01" } },
      { id: "3", fields: { [f.client]: ["recC"], [f.type]: "ITP", [f.completedDate]: "2026-03-01" } },
      { id: "4", fields: { [f.client]: ["recC"], [f.type]: "ITP Progress Review", [f.completedDate]: "2026-09-01" } },
      { id: "5", fields: { [f.client]: ["recC"], [f.type]: "Other", [f.completedDate]: "2026-10-01" } },
      { id: "6", fields: { [f.client]: ["recD"], [f.type]: "CMDE" } },
    ]);
    expect(result.get("recC")).toEqual({ cmdeDate: "2025-02-01", itpDate: "2026-09-01" });
    expect(result.has("recD")).toBe(false);
  });
});

describe("toSupervision", () => {
  it("converts hours to minutes and maps the type", () => {
    const f = T.supervision.fields;
    expect(toSupervision({ id: "recL", fields: {
      [f.staffMember]: ["recRita"], [f.supervisedBy]: ["recBea"], [f.date]: "2026-10-02", [f.hours]: 1.5,
      [f.type]: "Direct observation", [f.client]: "IsHur", [f.goal]: "Manding",
    } })).toEqual({
      airtableId: "recL", superviseeStaffId: "recRita", supervisorStaffId: "recBea", date: "2026-10-02",
      minutes: 90, type: "direct_observation", notes: "Client: IsHur\nGoal: Manding",
    });
  });
});

describe("Airtable client", () => {
  it("is not configured without a token, and defaults the base", () => {
    expect(airtableConfig({})).toBeNull();
    expect(airtableConfig({ AIRTABLE_TOKEN: " pat " })).toEqual({ token: "pat", baseId: "app0YZYPaHIYOevVW" });
  });

  it("pages through results with field ids and the token", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ records: [{ id: "r1", fields: { a: 1 } }], offset: "next" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ records: [{ id: "r2" }] }) });
    const records = await listAllRecords({ token: "pat", baseId: "appX" }, "tblY", ["fldA"], fetchImpl as any);
    expect(records).toEqual([{ id: "r1", fields: { a: 1 } }, { id: "r2", fields: {} }]);
    const [url, init] = fetchImpl.mock.calls[1];
    expect(url).toContain("/v0/appX/tblY?");
    expect(url).toContain("returnFieldsByFieldId=true");
    expect(url).toContain("fields%5B%5D=fldA");
    expect(url).toContain("offset=next");
    expect(init.headers.Authorization).toBe("Bearer pat");
  });

  it("reports auth failures without the response body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ secret: "x" }) });
    await expect(listAllRecords({ token: "bad", baseId: "appX" }, "tblY", [], fetchImpl as any))
      .rejects.toThrow("Airtable rejected the token");
  });
});
