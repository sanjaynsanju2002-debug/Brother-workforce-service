// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import Expenses from "./Expenses";
import { indiaToday } from "@/lib/finance";
import type { Expense } from "@/lib/finance";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("saves and edits historical dates, then displays the expense in its new month", async () => {
  const entries: Expense[] = [];
  const requests: { method: string; date: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    if (url === "/api/admin/operations/attendance-companies") return new Response("[]");
    if (method === "POST" || method === "PUT") {
      const body = init!.body as FormData;
      const date = String(body.get("expense_date"));
      requests.push({ method, date });
      const entry: Expense = { id: "synthetic-expense", expense_date: date, description: String(body.get("description")), amount: String(body.get("amount")), bill_filename: null, revision: method === "POST" ? 1 : 2, created_at: "2026-10-23T00:00:00Z" };
      entries.splice(0, entries.length, entry);
      return new Response(JSON.stringify(entry));
    }
    const month = new URL(url, "https://test.invalid").searchParams.get("month");
    const items = entries.filter((item) => item.expense_date.startsWith(month!));
    return new Response(JSON.stringify({ items, month, total: items.length, total_amount: items.length ? "0.01" : "0.00", page: 1, page_size: 50 }));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["admin-expenses", indiaToday().slice(0, 7), 1], { items: [], month: indiaToday().slice(0, 7), total: 0, total_amount: "0.00", page: 1, page_size: 50 });
  document.body.innerHTML = "<div id='root'></div>";
  const root = createRoot(document.querySelector("#root")!);
  const enter = (id: string, value: string) => act(() => {
    const field = document.getElementById(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const click = (selector: string) => act(() => document.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Expenses /></QueryClientProvider>));
    enter("expense-date", "2024-02-29"); enter("expense-amount", "0.01"); enter("expense-description", "Historical office bill");
    expect((document.getElementById("expense-date") as HTMLInputElement).value).toBe("2024-02-29");
    expect((document.getElementById("expense-amount") as HTMLInputElement).value).toBe("0.01");
    expect((document.getElementById("expense-description") as HTMLInputElement).value).toBe("Historical office bill");
    expect(Array.from(document.querySelectorAll("form input")).filter((field) => !(field as HTMLInputElement).validity.valid).map((field) => [field.id, (field as HTMLInputElement).validationMessage])).toEqual([]);
    click("[data-testid='expense-save']");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(requests).toEqual([{ method: "POST", date: "2024-02-29" }]);
      expect(document.querySelector("[data-testid='expenses-table']")?.textContent).toContain("Historical office bill");
    });
    expect(requests).toEqual([{ method: "POST", date: "2024-02-29" }]);
    expect((document.getElementById("expenses-month") as HTMLInputElement).value).toBe("2024-02");
    expect(document.querySelector("[data-testid='expenses-total']")?.textContent).toContain("0.01");
    click("button[aria-label='Edit Historical office bill']");
    expect((document.getElementById("expense-date") as HTMLInputElement).value).toBe("2024-02-29");
    enter("expense-date", "2023-12-31"); click("[data-testid='expense-save']");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect((document.getElementById("expenses-month") as HTMLInputElement).value).toBe("2023-12");
      expect(document.querySelector("[data-testid='expenses-table']")?.textContent).toContain("31/12/2023");
    });
    expect(requests[1]).toEqual({ method: "PUT", date: "2023-12-31" });
  } finally {
    act(() => root.unmount()); qc.clear(); vi.unstubAllGlobals(); document.body.innerHTML = "";
  }
});

it("shows linked payroll as a managed expense and keeps manual salary cash separate", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  const month = indiaToday().slice(0, 7);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["ops", "companies"], []);
  qc.setQueryData(["admin-expenses", month, 1], { items: [
    { id: "payroll:run", payroll_id: "run", expense_date: `${month}-28`, description: "Payroll · Example company", amount: "10325.00", company_name: "Example company", source: "Payroll", cost_type: "Payroll", bill_filename: null, revision: 2, created_at: "2026-10-01T00:00:00Z" },
    { id: "cash", expense_date: `${month}-01`, description: "Salary payment record", amount: "5000.00", source: "Manual", cost_type: "Payroll", bill_filename: null, revision: 1, created_at: "2026-10-01T00:00:00Z" },
  ], month, total: 2, total_amount: "10325.00", payroll_amount: "10325.00", operating_amount: "0.00", salary_cash_amount: "5000.00", page: 1, page_size: 50 });
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Expenses /></QueryClientProvider>));
    expect(host.querySelector("[data-testid='expenses-total']")?.textContent).toBe("₹10,325.00");
    const payrollRow = Array.from(host.querySelectorAll("tbody tr")).find((row) => row.textContent?.includes("Automatic payroll cost"))!;
    expect(payrollRow.textContent).toContain("Example company");
    expect(payrollRow.querySelector("a")?.getAttribute("href")).toBe("/admin?tab=payroll");
    expect(payrollRow.querySelectorAll("button")).toHaveLength(0);
    expect(host.textContent).toContain("Salary cash record · excluded from total business costs");
    expect(host.querySelector("button[aria-label='Edit Salary payment record']")).not.toBeNull();
  } finally {
    act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals();
  }
});

it("keeps the service month separate from bill date and records a partial payment without adding another cost", async () => {
  let saved: Expense | null = null; let submitted: FormData | null = null; let payment: Record<string, unknown> | null = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/operations/attendance-companies") return new Response("[]");
    if (init?.method === "POST" && url.endsWith("/payments")) {
      payment = JSON.parse(String(init.body)); saved = { ...saved!, revision: 2, balance_due: "15.00", paid_amount: "10.00", payment_status: "Partially paid" }; return new Response(JSON.stringify(saved));
    }
    if (init?.method === "POST") {
      submitted = init.body as FormData;
      saved = { id: "test-expense", expense_date: String(submitted.get("expense_date")), month: String(submitted.get("service_month")), description: String(submitted.get("description")), amount: "25.00", source: "Manual", bill_filename: null, revision: 1, created_at: "2026-10-01T00:00:00Z", payments_tracked: true, payment_status: "Unpaid", paid_amount: "0.00", balance_due: "25.00", payments: [] };
      return new Response(JSON.stringify(saved));
    }
    return new Response(JSON.stringify({ items: saved ? [saved] : [], total_amount: saved ? "25.00" : "0.00", total: saved ? 1 : 0, month: saved?.month || indiaToday().slice(0, 7), page: 1, page_size: 50 }));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const enter = (selector: string, value: string) => act(() => { const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!; const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true })); });
  const click = (text: string) => act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent === text)!.click());
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Expenses /></QueryClientProvider>));
    enter("#expense-date", "2026-10-05"); enter("#expense-service-month", "2026-09"); enter("#expense-description", "Example supplier cost"); enter("#expense-amount", "25.00"); enter("#expense-settlement", "unpaid");
    act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(async () => { await act(async () => {}); expect(submitted, host.textContent || "").not.toBeNull(); expect(host.querySelector('[data-testid="expenses-table"]')?.textContent).toContain("Example supplier cost"); });
    expect(submitted!.get("service_month")).toBe("2026-09"); expect(submitted!.get("expense_date")).toBe("2026-10-05"); expect(submitted!.get("settlement")).toBe("unpaid");
    expect((host.querySelector("#expenses-month") as HTMLInputElement).value).toBe("2026-09");
    click("Payments"); enter('[aria-label="Expense payment amount"]', "10.00"); act(() => host.querySelector('[aria-label="Expense payment amount"]')!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain("Partially paid"); });
    expect(payment).toMatchObject({ amount: "10.00", revision: 1, method: "Bank" });
    expect(host.querySelector('[data-testid="expenses-total"]')?.textContent).toBe("₹25.00");
    expect(host.textContent).toContain("₹15.00");
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); }
});
