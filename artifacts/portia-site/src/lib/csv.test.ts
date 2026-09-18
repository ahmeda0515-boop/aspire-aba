import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "./csv";

describe("escapeCsvCell", () => {
  it.each([
    "=HYPERLINK(\"https://example.com\")",
    " +SUM(1,1)",
    "\t@SUM(1,1)",
    "\r\n-CMD()",
  ])("neutralizes spreadsheet formula payload %j", (payload) => {
    expect(escapeCsvCell(payload)).toBe(`"'${payload.replace(/"/g, '""')}"`);
  });

  it("quotes ordinary values without changing them", () => {
    expect(escapeCsvCell('Learner "A"')).toBe('"Learner ""A"""');
  });
});