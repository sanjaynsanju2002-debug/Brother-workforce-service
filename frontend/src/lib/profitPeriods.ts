import { reportingPeriods } from "./balancePeriods";

export const profitModes = ["Monthly", "Quarterly", "Yearly", "Custom"] as const;
export type ProfitMode = typeof profitModes[number];
export type ReportRange = { start: string; end: string };

export function profitPeriod(mode: Exclude<ProfitMode, "Custom">, month: string, today: string): ReportRange {
  if (mode === "Monthly") {
    const [year, number] = month.split("-").map(Number);
    return { start: month + "-01", end: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) };
  }

  const year = Number(month.slice(0, 4)) - (month.slice(5) < "04" ? 1 : 0);
  const periods = reportingPeriods(year, mode === "Quarterly" ? "Quarterly" : "Annual", `${year + 1}-03-31`);
  const period = periods.find(p => p.start.slice(0, 7) <= month && p.end.slice(0, 7) >= month)!;
  return { start: period.start, end: period.end > today ? today : period.end };
}
