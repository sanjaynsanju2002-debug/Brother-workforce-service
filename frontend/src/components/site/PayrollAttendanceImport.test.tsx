// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import PayrollEditor from "./PayrollEditor";
import type { PayrollDraft, PayrollInput } from "@/lib/payroll";
import type { AttendanceSummary } from "@/lib/operations";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("explains saved drafts and imports the latest approved revision when attendance is corrected", async () => {
  let summary: AttendanceSummary = { approved_days: 0, draft_days: 2, draft_sheets: [{ id: "day", date: "2026-10-05", revision: 1, unmarked_count: 0, review_required: false, future: false }], sheets: [], lines: [] };
  let reads = 0; let preview: PayrollInput | undefined;
  const draft: PayrollDraft = { company: { id: "factory", name: "DONPL" }, employees: [{ assignment_id: "worker", employee_id: "TEST-01", full_name: "Test Employee", role: "Packing", salary: "31000", salary_basis: "Monthly", status: "Active" }], payroll: null };
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("attendance-summary")) { reads++; return new Response(JSON.stringify(summary)); }
    if (url.endsWith("/preview")) { preview = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ lines: [], totals: { employee_count: 1, worked_days: "0", gross_wages: "0", esi_deduction: "0", esi_employer_contribution: "0", pf_deduction: "0", pf_employer_contribution: "0", payable: "0" } })); }
    throw Error(`Unexpected request ${url}`);
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const input = () => host.querySelector<HTMLInputElement>('input[name="worked_days"]')!;
  const click = () => act(() => [...host.querySelectorAll("button")].find(b => b.textContent === "Import payroll-ready attendance")!.click());
  const wait = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
  try {
    act(() => root.render(<QueryClientProvider client={qc}><PayrollEditor draft={draft} month="2026-10" deleting={false} onDirty={() => {}} onBusy={() => {}} onReload={async () => {}} /></QueryClientProvider>));
    await wait(() => expect(host.textContent).toContain("2 dates with remaining draft entries"));
    click(); await wait(() => expect(host.textContent).toContain("2 saved attendance days are still drafts"));
    expect(input().value).toBe(""); expect(window.confirm).not.toHaveBeenCalled();
    summary = { approved_days: 2, draft_days: 1, draft_sheets: [{ id: "day", date: "2026-10-05", revision: 2, unmarked_count: 1, review_required: false, future: false }], sheets: [{ id: "day", date: "2026-10-05", revision: 2 }], lines: [{ assignment_id: "worker", full_name: "Test Employee", worked_days: "1.50", monthly_worked_days: "1.50", unpaid_leave_days: "0.50", overtime_hours: "0" }] };
    click(); await wait(() => expect(input().value).toBe("1.50"));
    await wait(() => expect(preview?.attendance_refs).toEqual({ day: 2 }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("only approved employee rows are imported"));
    summary = { ...summary, sheets: [{ id: "day", date: "2026-10-05", revision: 4 }], lines: [{ ...summary.lines[0], worked_days: "2.00", monthly_worked_days: "2.00", unpaid_leave_days: "0.00" }] };
    click(); await wait(() => expect(input().value).toBe("2.00"));
    await wait(() => expect(preview?.attendance_refs).toEqual({ day: 4 }));
    expect(reads).toBeGreaterThanOrEqual(4);
    expect(preview?.lines[0].days_absent).toBe("29");
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); }
});
