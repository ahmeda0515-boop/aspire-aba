import { describe, expect, it } from "vitest";
import { addMonths, complianceAttention, learnerComplianceItems } from "./learnerCompliance";

const complete = {
  maMemberId: "00123456",
  cmdeDate: "2025-01-15",
  itpEffectiveDate: "2026-09-01",
  consentSignedDate: "2025-01-10",
};

function byKey(items: ReturnType<typeof learnerComplianceItems>) {
  return Object.fromEntries(items.map((item) => [item.item, item]));
}

describe("addMonths", () => {
  it("adds months and clamps to the end of shorter months", () => {
    expect(addMonths("2026-01-15", 6)).toBe("2026-07-15");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2024-02-29", 36)).toBe("2027-02-28");
    expect(addMonths("2026-11-30", 2)).toBe("2027-01-30");
  });
});

describe("learnerComplianceItems", () => {
  it("reports everything ok for a complete, current learner", () => {
    const items = byKey(learnerComplianceItems(complete, "2026-11-30"));
    expect(items.cmde).toMatchObject({ status: "ok", dueDate: "2028-01-15" });
    expect(items.itp_review).toMatchObject({ status: "ok", dueDate: "2027-03-01", daysUntilDue: 91 });
    expect(items.consent.status).toBe("ok");
    expect(items.ma_member_id.status).toBe("ok");
    expect(complianceAttention(Object.values(items))).toEqual([]);
  });

  it("marks missing dates and a blank member ID as missing", () => {
    const items = byKey(learnerComplianceItems(
      { maMemberId: "  ", cmdeDate: null, itpEffectiveDate: null, consentSignedDate: null },
      "2026-11-30",
    ));
    expect(Object.values(items).map((item) => item.status)).toEqual(["missing", "missing", "missing", "missing"]);
  });

  it("flags a CMDE due within 30 days, and overdue after the due date", () => {
    expect(byKey(learnerComplianceItems({ ...complete, cmdeDate: "2023-12-20" }, "2026-11-30")).cmde)
      .toMatchObject({ status: "due_soon", dueDate: "2026-12-20", daysUntilDue: 20 });
    expect(byKey(learnerComplianceItems({ ...complete, cmdeDate: "2023-11-01" }, "2026-11-30")).cmde)
      .toMatchObject({ status: "overdue", daysUntilDue: -29 });
  });

  it("is due, not overdue, on the due date itself", () => {
    expect(byKey(learnerComplianceItems({ ...complete, cmdeDate: "2023-11-30" }, "2026-11-30")).cmde)
      .toMatchObject({ status: "due_soon", daysUntilDue: 0 });
  });

  it("reports the latest missed ITP review for an old ITP", () => {
    // Reviews were due 2025-07-01, 2026-01-01, 2026-07-01; the latest missed one is reported.
    expect(byKey(learnerComplianceItems({ ...complete, itpEffectiveDate: "2025-01-01" }, "2026-11-30")).itp_review)
      .toMatchObject({ status: "overdue", dueDate: "2026-07-01" });
  });

  it("reports the first review as upcoming for a new ITP", () => {
    expect(byKey(learnerComplianceItems({ ...complete, itpEffectiveDate: "2026-06-15" }, "2026-11-30")).itp_review)
      .toMatchObject({ status: "due_soon", dueDate: "2026-12-15" });
  });
});

describe("complianceAttention", () => {
  it("orders overdue, then missing, then due soon", () => {
    const items = learnerComplianceItems(
      { maMemberId: null, cmdeDate: "2023-12-20", itpEffectiveDate: "2025-01-01", consentSignedDate: "2025-01-01" },
      "2026-11-30",
    );
    expect(complianceAttention(items).map((item) => item.item)).toEqual(["itp_review", "ma_member_id", "cmde"]);
  });
});
