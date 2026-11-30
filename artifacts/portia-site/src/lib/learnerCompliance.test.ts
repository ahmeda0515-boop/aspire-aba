import { describe, expect, it } from "vitest";
import { complianceDetail } from "./learnerCompliance";

const base = { item: "cmde" as const, label: "CMDE re-evaluation", lastDate: "2023-12-20" };

describe("complianceDetail", () => {
  it("describes missing, on-file, due, due-today and overdue items", () => {
    expect(complianceDetail({ ...base, status: "missing", lastDate: null, dueDate: null, daysUntilDue: null })).toBe("Not recorded");
    expect(complianceDetail({ ...base, item: "consent", status: "ok", lastDate: "2025-01-10", dueDate: null, daysUntilDue: null }))
      .toBe("Signed Jan 10, 2025");
    expect(complianceDetail({ ...base, item: "ma_member_id", status: "ok", lastDate: null, dueDate: null, daysUntilDue: null })).toBe("On file");
    expect(complianceDetail({ ...base, status: "due_soon", dueDate: "2026-12-20", daysUntilDue: 20 })).toBe("Due Dec 20, 2026 (20 days)");
    expect(complianceDetail({ ...base, status: "due_soon", dueDate: "2026-12-01", daysUntilDue: 1 })).toBe("Due Dec 1, 2026 (1 day)");
    expect(complianceDetail({ ...base, status: "due_soon", dueDate: "2026-11-30", daysUntilDue: 0 })).toBe("Due today");
    expect(complianceDetail({ ...base, status: "overdue", dueDate: "2026-11-01", daysUntilDue: -29 })).toBe("Overdue since Nov 1, 2026 (29 days)");
  });
});
