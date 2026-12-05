import { expect, it } from "vitest";
import { latestFinancialYear, reportingPeriods } from "./balancePeriods";

it("uses completed Indian financial periods across the March boundary", () => {
  const today = "2026-12-05";
  expect(latestFinancialYear("Annual", today)).toBe(2025);
  expect(reportingPeriods(2025, "Annual", today)[0]).toMatchObject({ start: "2025-04-01", end: "2026-03-31" });
  expect(reportingPeriods(2026, "Quarterly", today).map(p => p.month)).toEqual(["2026-06", "2026-09"]);
  expect(reportingPeriods(2026, "Half-yearly", today).map(p => p.month)).toEqual(["2026-09"]);
  expect(latestFinancialYear("Quarterly", "2026-04-01")).toBe(2025);
  expect(reportingPeriods(2025, "Quarterly", "2026-03-31")[3].end).toBe("2026-03-31");
});
