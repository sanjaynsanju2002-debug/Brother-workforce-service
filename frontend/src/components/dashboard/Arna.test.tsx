// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import Arna from "./Arna";
import ArnaChat from "./ArnaChat";
import { allowedTab } from "@/lib/adminNavigation";
import type { PayrollInput } from "@/lib/payroll";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ""; });
const wait = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.includes(text))!;
const click = (text: string) => act(() => button(text).click());
const enter = (label: string, value: string) => act(() => {
  const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
  const prototype = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
});
function fixture(withSavedPayroll = false) {
  const requests: { url: string; method: string; body?: PayrollInput }[] = [];
  const person = { assignment_id: "example-worker", full_name: "Example Employee", role: "Packing", employee_id: "TEST-01", salary: "28000", salary_basis: "Monthly", status: "Active" };
  const amounts = { assignment_id: person.assignment_id, loss_of_pay: "27", sunday_holidays: 0, paid_days: "1", per_day_salary: "1000", per_hour_salary: "125", leave_deduction: "27000", overtime_amount: "0", effective_overtime_rate: "125", gross_wages: "1000", esi_deduction: "8", esi_employer_contribution: "33", pf_deduction: "0", pf_employer_contribution: "0", payable: "992" };
  const totals = { employee_count: 1, worked_days: "1", gross_wages: "1000", esi_deduction: "8", esi_employer_contribution: "33", pf_deduction: "0", pf_employer_contribution: "0", payable: "992" };
  const record = { id: "example-register", company_id: "example", company_name: "Example Factory", company_location: "Mysuru", month: "2026-02", notes: "", lines: [], totals, revision: 2, attendance_refs: { sheet: 1 }, created_at: "2026-03-01T00:00:00Z", updated_at: "2026-03-01T00:00:00Z" };
  const summary = { approved_days: 1, draft_days: 1, draft_sheets: [], sheets: [{ id: "sheet", date: "2026-02-01", revision: 3 }], lines: [{ assignment_id: person.assignment_id, full_name: person.full_name, worked_days: "1", monthly_worked_days: "1", unpaid_leave_days: "0", overtime_hours: "0" }] };
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method, body });
    if (url.endsWith("attendance-companies") || url.endsWith("payroll/companies")) return Response.json([{ id: "example", name: "Example Factory", saved_only: false }]);
    if (url.includes("attendance-summary")) return Response.json(summary);
    if (url.includes("payroll/draft")) return Response.json({ company: { id: "example", name: "Example Factory" }, employees: [person], payroll: withSavedPayroll ? record : null });
    if (url.endsWith("payroll/preview")) return Response.json({ lines: body.lines.map(() => amounts), totals });
    if (url === "/api/admin/payroll") return Response.json({ ...record, ...body, lines: body.lines.map((line: object) => ({ ...person, ...line, ...amounts })) });
    if (url.includes("/attendance?") || (url.endsWith("/attendance") && method === "PUT")) {
      const rows = [{ assignment_id: person.assignment_id, full_name: person.full_name, role: person.role, shift: "General", status: "Unmarked", overtime_hours: "0" }];
      if (method === "PUT") return Response.json({ id: "new-sheet", revision: 1, status: "Draft", notes: body.notes, rows: body.rows });
      return Response.json({ company_name: "Example Factory", employees: [{ id: person.assignment_id, full_name: person.full_name, role: person.role }], sheet: null, review_warnings: [], rows });
    }
    throw Error(`Unexpected request ${url}`);
  }));
  return { requests };
}
async function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const pending = vi.fn();
  act(() => root.render(<QueryClientProvider client={qc}><Arna onPendingChange={pending} /></QueryClientProvider>));
  return { pending, cleanup: () => { act(() => root.unmount()); qc.clear(); host.remove(); } };
}
async function openTask(task: string) {
  click(task);
  await wait(() => expect(document.querySelector('[aria-label="Arna company"]')?.textContent).toContain("Example Factory"));
  enter("Arna company", "example"); enter("Arna month", "2026-02"); click("Open task");
}

it("shows a read-only summary and flags draft days and outdated payroll attendance without any write", async () => {
  const { requests } = fixture(true); const { cleanup } = await mount();
  try {
    expect(document.body.textContent).toContain("Guided mode · No AI API required");
    await openTask("Check this month");
    await wait(() => expect(document.body.textContent).toContain("Approved attendance has changed"));
    expect(document.body.textContent).toContain("1 saved days are still drafts");
    expect(document.body.textContent).toContain("₹992.00");
    expect(document.querySelector('[aria-label="Arna tasks"]')).toBeNull();
    expect(requests.every(request => request.method === "GET")).toBe(true);
    click("Review attendance");
    await wait(() => expect(document.querySelector<HTMLInputElement>('[aria-label="Attendance month"]')?.value).toBe("2026-02"));
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Attendance company"]')?.value).toBe("example");
    expect(requests.every(request => request.method === "GET")).toBe(true);
  } finally { cleanup(); }
});

it("keeps attendance edits when leaving is cancelled and requires confirmation before saving a draft", async () => {
  const { requests } = fixture(); const { cleanup, pending } = await mount();
  try {
    await openTask("Record leave & attendance");
    await wait(() => expect(document.querySelector('[aria-label="Select 2026-02-01"]')).toBeTruthy());
    act(() => document.querySelector<HTMLInputElement>('[aria-label="Select 2026-02-01"]')!.click());
    click("Prepare remaining staff as present");
    expect(pending).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    vi.mocked(window.confirm).mockReturnValue(false);
    click("Continue to payroll"); expect(document.querySelector('[data-testid="attendance-panel"]')).toBeTruthy();
    click("Save changed days"); expect(requests.filter(request => request.method === "PUT")).toHaveLength(0);
    vi.mocked(window.confirm).mockReturnValue(true);
    click("Save changed days");
    await wait(() => expect(document.body.textContent).toContain("1 of 1 changed days saved as drafts"));
    expect(requests.filter(request => request.method === "PUT")).toHaveLength(1);
    expect(requests.find(request => request.method === "PUT")?.body).toMatchObject({ company_id: "example", attendance_date: "2026-02-01", revision: null, rows: [{ assignment_id: "example-worker", status: "Present" }] });
    expect(pending).toHaveBeenLastCalledWith({ dirty: false, busy: false });
  } finally { cleanup(); }
});

it("imports approved attendance into the same company/month and saves payroll only after reviewing and confirming", async () => {
  const { requests } = fixture(); const { cleanup, pending } = await mount();
  try {
    await openTask("Prepare payroll");
    await wait(() => expect(button("Import payroll-ready attendance")).toBeTruthy());
    expect(document.querySelector<HTMLSelectElement>('[data-testid="payroll-company"]')?.value).toBe("example");
    expect(document.querySelector<HTMLInputElement>('[data-testid="payroll-month"]')?.value).toBe("2026-02");
    expect(button("Delete")).toBeUndefined();
    click("Import payroll-ready attendance");
    await wait(() => expect(document.querySelector<HTMLInputElement>('input[name="worked_days"]')?.value).toBe("1"));
    await wait(() => expect(requests.filter(request => request.url.endsWith("/preview")).at(-1)?.body?.attendance_refs).toEqual({ sheet: 3 }));
    await wait(() => expect(document.querySelector('[data-testid="payroll-active-payable"]')?.textContent).toBe("₹992.00"));
    expect(pending).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    const saves = () => requests.filter(request => request.url === "/api/admin/payroll");
    expect(saves()).toHaveLength(0);
    vi.mocked(window.confirm).mockReturnValue(false);
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="payroll-save"]')!.click());
    expect(saves()).toHaveLength(0);
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Gross ₹1,000.00 · Payable ₹992.00"));
    vi.mocked(window.confirm).mockReturnValue(true);
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="payroll-save"]')!.click());
    await wait(() => expect(saves()).toHaveLength(1));
    expect(saves()[0].body).toMatchObject({ company_id: "example", month: "2026-02", attendance_refs: { sheet: 3 }, lines: [{ assignment_id: "example-worker", worked_days: "1", base_salary: "28000" }] });
    await wait(() => expect(pending).toHaveBeenLastCalledWith({ dirty: false, busy: false }));
    expect(requests.every(request => request.url.startsWith("/api/"))).toBe(true);
  } finally { cleanup(); }
});

it("offers Arna only to the owner while preserving existing staff tabs", () => {
  expect(allowedTab("owner", "arna")).toBe(true);
  for (const role of [undefined, "attendance", "finance", "operator", "viewer", "recruiter"]) expect(allowedTab(role, "arna")).toBe(false);
  expect(allowedTab("attendance", "attendance")).toBe(true);
  expect(allowedTab("finance", "payroll")).toBe(true);
});

it("minimises and reopens Arna without discarding attendance edits or saving records", async () => {
  const { requests } = fixture();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const pending = vi.fn();
  function Widget() {
    const [open, setOpen] = useState(false);
    return <ArnaChat open={open} onOpenChange={setOpen} onPendingChange={pending} />;
  }
  act(() => root.render(<QueryClientProvider client={qc}><Widget /></QueryClientProvider>));
  try {
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    click("Ask Arna");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Arna admin assistant");
    await wait(() => expect(document.body.textContent).toContain("Hi! I’m Arna"));
    await openTask("Record leave & attendance");
    await wait(() => expect(document.querySelector('[aria-label="Select 2026-02-01"]')).toBeTruthy());
    expect(document.querySelector('[aria-label="Compact Arna"]')).toBeTruthy();
    act(() => document.querySelector<HTMLInputElement>('[aria-label="Select 2026-02-01"]')!.click());
    click("Prepare remaining staff as present");
    expect(pending).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Minimise Arna"]')!.click());
    expect(document.querySelector<HTMLElement>('[role="dialog"]')!.hidden).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask Arna");
    click("Ask Arna");
    expect(document.querySelector<HTMLElement>('[role="dialog"]')!.hidden).toBe(false);
    expect(document.querySelector('[data-testid="attendance-panel"]')).toBeTruthy();
    expect(document.body.textContent).toContain("1 days to save");
    expect(requests.every(request => request.method === "GET")).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
    act(() => document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector<HTMLElement>('[role="dialog"]')!.hidden).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask Arna");
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); }
});
