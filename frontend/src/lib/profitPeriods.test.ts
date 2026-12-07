import { expect, it } from "vitest";
import { profitPeriod } from "./profitPeriods";

it("maps financial quarters and years and clips open periods to today", () => {
  const today = "2026-12-07";
  expect(profitPeriod("Monthly", "2026-11", today)).toEqual({ start: "2026-11-01", end: "2026-11-30" });
  expect(profitPeriod("Quarterly", "2026-08", today)).toEqual({ start: "2026-07-01", end: "2026-09-30" });
  expect(profitPeriod("Quarterly", "2026-02", today)).toEqual({ start: "2026-01-01", end: "2026-03-31" });
  expect(profitPeriod("Yearly", "2026-02", today)).toEqual({ start: "2025-04-01", end: "2026-03-31" });
  expect(profitPeriod("Yearly", "2026-12", today)).toEqual({ start: "2026-04-01", end: today });
});
