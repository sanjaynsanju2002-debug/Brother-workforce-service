export const reportingModes = ["Annual", "Half-yearly", "Quarterly", "Current month", "Year to date"] as const;
export type ReportingMode = typeof reportingModes[number];

export function reportingPeriods(year: number, mode: ReportingMode, today: string) {
  if (mode === "Current month") {
    const [calendarYear, calendarMonth] = today.split("-").map(Number);
    const month = today.slice(0, 7);
    const end = new Date(Date.UTC(calendarYear, calendarMonth, 0)).toISOString().slice(0, 10);
    return [{ start: month + "-01", end, month, prefix: "Current month preview" }];
  }
  if (mode === "Year to date") {
    const start = `${year}-04-01`;
    const end = `${year + 1}-03-31`;
    if (start > today) return [];
    const cutoff = today < end ? today : end;
    return [{ start, end: cutoff, month: cutoff.slice(0, 7), prefix: mode }];
  }
  const length = mode === "Annual" ? 12 : mode === "Half-yearly" ? 6 : 3;
  const periods = [];
  for (let offset = 0; offset < 12; offset += length) {
    const start = new Date(Date.UTC(year, 3 + offset, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(year, 3 + offset + length, 0)).toISOString().slice(0, 10);
    if (end > today) break;
    const prefix = mode === "Annual" ? "Annual" : (mode === "Quarterly" ? "Q" : "H") + (offset / length + 1);
    periods.push({ start, end, month: end.slice(0, 7), prefix });
  }
  return periods;
}

export function latestFinancialYear(mode: ReportingMode, today: string) {
  const current = Number(today.slice(0, 4)) - (today.slice(5, 7) < "04" ? 1 : 0);
  return reportingPeriods(current, mode, today).length ? current : current - 1;
}
