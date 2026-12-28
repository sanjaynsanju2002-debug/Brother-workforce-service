// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import BalanceSheet from "./BalanceSheet";
import { allowedTab } from "@/lib/adminNavigation";
import { indiaToday } from "@/lib/finance";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const waitFor = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
const enter = (label: string, value: string) => act(() => {
  const field = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
});
const amountFor = (label: string) => Array.from(document.querySelectorAll("table tr"))
  .find(row => row.querySelector('th[scope="row"]')?.textContent === label)?.querySelector("td")?.textContent;
const labels = ["Bank balances", "Cash in hand", "Customer receivables", "Fixed assets — net book value", "Other assets", "Loans and bank overdrafts", "Salary and supplier payables", "Taxes and statutory dues", "Other liabilities / customer advances", "Capital not already in the register", "Profit / loss before saved business records", "Cumulative owner withdrawals"];
const keys = ["bank", "cash", "receivables", "fixed_assets", "other_assets", "loans", "payables", "tax_payable", "other_liabilities", "opening_capital", "opening_retained_earnings", "drawings"];

it("explains missing balances, reconciles exact paise and explicitly saves the reviewed source revision", async () => {
  let saved: unknown = null; let write: Record<string, unknown> | undefined;
  const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { write = JSON.parse(String(init.body)); saved = { ...write, revision: 1, reviewed_by: "Owner" }; return new Response(JSON.stringify(saved)); }
    const month = new URL(url, "https://example.invalid").searchParams.get("month")!;
    return new Response(JSON.stringify({ month, as_of: month + "-28", source_fingerprint: "a".repeat(64), saved, recorded_capital: "1000.00", expense_capital: "650.00", accumulated_profit: "80.01", status: saved ? "Reconciled" : "Draft", warnings: [], unassigned_invoice_count: 0, sources_changed: false }));
  }));
  document.body.innerHTML = "<div id='root'></div>"; const root = createRoot(document.getElementById("root")!);
  try {
    act(() => root.render(<QueryClientProvider client={query}><BalanceSheet /></QueryClientProvider>));
    await waitFor(() => expect(document.querySelector('[aria-label="Bank balances"]')).toBeTruthy());
    expect((document.querySelector('[aria-label="Bank balances"]') as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).toContain("Closing balances are incomplete");
    expect(amountFor("Bank balances")).toBe("Enter balance");
    const taxInput = document.querySelector<HTMLInputElement>('[aria-label="Taxes and statutory dues"]')!;
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="enter taxes and statutory dues"]')!.click());
    expect(taxInput.closest("details")?.open).toBe(true);
    expect(document.activeElement).toBe(taxInput);
    const capital = [...document.querySelectorAll("button")].find(button => button.textContent === "Recorded capital contributions");
    expect(capital?.closest("tr")?.querySelector("td")?.textContent).toBe("₹1,000.00");
    expect(amountFor("Capital register")).toBe("₹350.00");
    expect(amountFor("Owner-funded expenses from journal vouchers")).toBe("₹650.00");
    expect(amountFor("Accumulated profit / loss")).toBe("₹80.01");
    const review = () => document.querySelector<HTMLInputElement>('[aria-label="Mark balance sheet reviewed"]')!;
    expect(review().disabled).toBe(true);
    labels.forEach(label => enter(label, "0"));
    enter("Bank balances", "1080.00");
    expect(amountFor("Bank balances")).toBe("₹1,080.00");
    expect(amountFor("Difference (assets less liabilities and equity)")).toBe("-₹0.01");
    expect(review().disabled).toBe(true);
    enter("Cumulative owner withdrawals", "100");
    expect(amountFor("Less: cumulative owner withdrawals")).toBe("-₹100.00");
    expect(amountFor("Total liabilities and owner’s equity")).toBe("₹980.01");
    enter("Bank balances", "980.01");
    expect(amountFor("Difference (assets less liabilities and equity)")).toBe("₹0.00");
    expect(review().disabled).toBe(false);
    act(() => review().click());
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await waitFor(() => expect(document.body.textContent).toContain("Reconciled"));
    expect(write).toMatchObject({ revision: null, source_fingerprint: "a".repeat(64), reviewed: true });
    expect(write?.balances).toEqual(Object.fromEntries(keys.map(key => [key, key === "bank" ? "980.01" : key === "drawings" ? "100" : "0"])));
    expect(allowedTab("owner", "balance-sheet")).toBe(true);
    expect(allowedTab("finance", "balance-sheet")).toBe(false);
    expect(allowedTab("viewer", "balance-sheet")).toBe(false);
  } finally { act(() => root.unmount()); query.clear(); }
});

it("retains unsaved closing balances after a source conflict and warns before switching months", async () => {
  vi.stubGlobal("confirm", vi.fn(() => false));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") return new Response(JSON.stringify({ detail: "Source figures changed. Reload before saving." }), { status: 409 });
    const month = new URL(url, "https://example.invalid").searchParams.get("month")!;
    return new Response(JSON.stringify({ month, as_of: month + "-28", source_fingerprint: "b".repeat(64), saved: null, recorded_capital: "0.00", accumulated_profit: "0.00", status: "Draft", warnings: [], unassigned_invoice_count: 0, sources_changed: false }));
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.body.innerHTML = "<div id='root'></div>"; const root = createRoot(document.getElementById("root")!);
  try {
    act(() => root.render(<QueryClientProvider client={client}><BalanceSheet /></QueryClientProvider>));
    await waitFor(() => expect(document.querySelector('[aria-label="Bank balances"]')).toBeTruthy());
    enter("Bank balances", "25.50");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Source figures changed"));
    const frequency = document.querySelector<HTMLSelectElement>('select[aria-label="Report frequency"]')!;
    act(() => { frequency.value = "Quarterly"; frequency.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(window.confirm).toHaveBeenCalled();
    expect(frequency.value).toBe("Annual");
    expect((document.querySelector('[aria-label="Bank balances"]') as HTMLInputElement).value).toBe("25.50");
  } finally { act(() => root.unmount()); client.clear(); }
});

it("opens as an annual statement, collapses account groups and uses the selected journal cutoff", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requests.push(url);
    const params = new URL(url, "https://example.invalid").searchParams;
    if (url.includes("/accounting/reports")) return Response.json({
      as_of: params.get("as_of"), voucher_count: 1,
      balance: [{ group: "Current assets", items: [{ name: "Business bank", amount: "1500.00" }], subtotal: "1500.00" }],
      balance_totals: { assets: "1500.00", liabilities_equity: "1500.00", difference: "0.00" },
    });
    const month = params.get("month")!;
    return Response.json({ month, as_of: month + "-28", source_fingerprint: "a".repeat(64), saved: null,
      recorded_capital: "0.00", accumulated_profit: "0.00", status: "Draft", warnings: [],
      unassigned_invoice_count: 0, sources_changed: false, preview: params.has("preview") });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.body.innerHTML = "<div id='root'></div>";
  const root = createRoot(document.getElementById("root")!);
  const button = (name: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent === name)!;
  try {
    act(() => root.render(<QueryClientProvider client={client}><BalanceSheet /></QueryClientProvider>));
    await waitFor(() => expect(amountFor("Bank balances")).toBe("Enter balance"));
    const frequency = document.querySelector<HTMLSelectElement>('select[aria-label="Report frequency"]')!;
    expect(frequency.value).toBe("Annual");
    expect(document.querySelector("[data-balance-statement] header")?.textContent).toContain("Brothers Workforce Solutions");
    const cashGroup = button("Cash and receivables");
    act(() => cashGroup.click());
    expect(cashGroup.getAttribute("aria-expanded")).toBe("false");
    expect(amountFor("Bank balances")).toBeUndefined();
    expect(amountFor("Total assets")).toBe("₹0.00");
    act(() => cashGroup.click());
    expect(amountFor("Bank balances")).toBe("Enter balance");
    const source = document.querySelector<HTMLSelectElement>('select[aria-label="Report source"]')!;
    act(() => { source.value = "journal"; source.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitFor(() => expect(amountFor("Business bank")).toBe("₹1,500.00"));
    expect(requests.at(-1)).toMatch(/\/api\/admin\/accounting\/reports\?as_of=\d{4}-03-31$/);
    expect(document.querySelector("form")).toBeNull();
    act(() => { frequency.value = "Year to date"; frequency.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitFor(() => expect(requests.at(-1)).toContain(`/api/admin/balance-sheet?month=${indiaToday().slice(0, 7)}&preview=true&through_today=true&include_management=true&activity_start=`));
    expect(frequency.value).toBe("Year to date");
    act(() => button("See this month’s figures").click());
    await waitFor(() => expect(amountFor("Bank balances")).toBe("Needs month-end entry"));
    expect(requests.at(-1)).toBe(`/api/admin/balance-sheet?month=${indiaToday().slice(0, 7)}&preview=true&include_management=true&activity_start=${indiaToday().slice(0, 7)}-01`);
    expect(button("See this month’s figures").getAttribute("aria-pressed")).toBe("true");
  } finally { act(() => root.unmount()); client.clear(); }
});
