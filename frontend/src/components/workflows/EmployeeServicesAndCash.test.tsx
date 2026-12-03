// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { EmployeeServicesPanel, default as EmployeeServicesAdmin } from "./EmployeeServices";
import CashPlanning from "./CashPlanning";
import { setEmployeeAttendanceToken, clearEmployeeAttendanceToken } from "@/attendance/employeeApi";
import { indiaToday } from "@/lib/finance";
import { allowedTab } from "@/lib/adminNavigation";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { clearEmployeeAttendanceToken(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const wait = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
function mount(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  act(() => root.render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>));
  return () => { act(() => root.unmount()); qc.clear(); host.remove(); };
}
const click = (text: string) => act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(text))!.click());
const enter = (label: string, value: string) => act(() => {
  const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
});

it("keeps self-service unavailable until the owner enables it without creating requests", async () => {
  setEmployeeAttendanceToken("test-employee-token");
  const fetcher = vi.fn(async () => Response.json({ enabled: false, requests: [], payslips: [] })); vi.stubGlobal("fetch", fetcher);
  const cleanup = mount(<EmployeeServicesPanel assignmentId="test-person" />);
  try {
    await wait(() => expect(document.body.textContent).toContain("Your manager can enable"));
    expect(document.querySelector("form")).toBeNull();
    expect(document.body.textContent).not.toContain("Submit request");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(localStorage.getItem("bws-employee-attendance-session")).toBeNull();
  } finally { cleanup(); }
});

it("submits an employee request with bearer auth only and never writes attendance or payroll", async () => {
  setEmployeeAttendanceToken("test-employee-token");
  const writes: { url: string; body: any; headers: Headers }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { writes.push({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) }); return Response.json({}); }
    return Response.json({ enabled: true, requests: [], payslips: [] });
  }));
  const cleanup = mount(<EmployeeServicesPanel assignmentId="test-person" />);
  try {
    await wait(() => expect(document.querySelector("form")).toBeTruthy());
    enter("Employee request type", "Salary query"); enter("Employee request message", "Please check the overtime calculation");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(writes).toHaveLength(1));
    expect(writes[0].url).toContain("/employee-attendance/self-service/requests");
    expect(writes[0].body).toMatchObject({ kind: "Salary query", start_date: null, end_date: null, message: "Please check the overtime calculation" });
    expect(writes[0].headers.get("Authorization")).toBe("Bearer test-employee-token");
  } finally { cleanup(); }
});

it("requires an explicit owner action before releasing a reviewed payroll", async () => {
  const writes: { url: string; body: any }[] = []; vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { writes.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({}); }
    if (url.includes("attendance-companies")) return Response.json([{ id: "company", name: "QA Factory" }]);
    if (url.includes("payslip-publication")) return Response.json({ payroll: { id: "payroll", revision: 3, employees: 2, fingerprint: "a".repeat(64) }, publication: null, current: false });
    return Response.json([]);
  }));
  const cleanup = mount(<EmployeeServicesAdmin onNavigate={() => {}} />);
  try {
    await wait(() => expect(document.querySelector('[aria-label="Employee services company"]')?.textContent).toContain("QA Factory"));
    enter("Employee services company", "company");
    await wait(() => expect(document.body.textContent).toContain("Register revision 3"));
    expect(writes).toHaveLength(0);
    click("Release reviewed payslips"); await wait(() => expect(writes).toHaveLength(1));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("revision 3 payslips"));
    expect(writes[0].body).toMatchObject({ published: true, payroll_revision: 3, fingerprint: "a".repeat(64), revision: null });
  } finally { cleanup(); }
});

it("shows stale cash assumptions without inventing a starting balance and saves only planning data", async () => {
  const writes: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { writes.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({}); }
    return Response.json({ today: indiaToday(), scenario: { start_date: "2020-01-01", end_date: "2020-01-31", opening_cash: "99999", notes: "Old cash", revision: 1 }, sources: [{ source: "Invoice", id: "invoice", label: "Example invoice", amount: "1000", direction: "In", due_date: null }], events: [], forecast: null, needs_rebase: true, overdue: [], unscheduled_sources: 1 });
  }));
  const cleanup = mount(<CashPlanning />);
  try {
    await wait(() => expect(document.body.textContent).toContain("earlier date"));
    expect(document.querySelector<HTMLInputElement>('[aria-label="Cash opening amount"]')!.value).toBe("");
    expect(document.body.textContent).not.toContain("₹99,999");
    enter("Cash opening amount", "500"); enter("Cash opening basis", "Available bank balance checked this morning");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(writes).toHaveLength(1));
    expect(writes[0].url).toContain("/cash-planning/scenario"); expect(writes[0].body.opening_cash).toBe("500");
    enter("Cash event source", "Invoice:invoice");
    expect(document.querySelector('[aria-label="Cash event amount"]')).toBeNull();
    act(() => document.querySelectorAll("form")[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(writes).toHaveLength(2));
    expect(writes[1].body).toMatchObject({ source: "Invoice", source_id: "invoice", direction: "In", amount: null });
    expect(writes.every(w => w.url.includes("/cash-planning/"))).toBe(true);
  } finally { cleanup(); }
});

it("keeps employee administration and cash scenarios owner-only", () => {
  for (const tab of ["employee-services", "cash-planning"]) {
    expect(allowedTab("owner", tab)).toBe(true);
    for (const role of ["finance", "operator", "recruiter", "viewer", "attendance", undefined]) expect(allowedTab(role, tab)).toBe(false);
  }
});
