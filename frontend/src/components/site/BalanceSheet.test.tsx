// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import BalanceSheet from "./BalanceSheet";
import { allowedTab } from "@/lib/adminNavigation";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const waitFor = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
const enter = (label: string, value: string) => act(() => {
  const field = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
});
const labels = ["Bank balances", "Cash in hand", "Customer receivables", "Fixed assets — net book value", "Other assets", "Loans and bank overdrafts", "Salary and supplier payables", "Taxes and statutory dues", "Other liabilities / customer advances", "Capital not already in the register", "Profit / loss before saved business records", "Cumulative owner withdrawals"];
const keys = ["bank", "cash", "receivables", "fixed_assets", "other_assets", "loans", "payables", "tax_payable", "other_liabilities", "opening_capital", "opening_retained_earnings", "drawings"];

it("keeps missing balances blank, reconciles exact paise and explicitly saves the reviewed source revision", async () => {
  let saved: unknown = null; let write: Record<string, unknown> | undefined;
  const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { write = JSON.parse(String(init.body)); saved = { ...write, revision: 1, reviewed_by: "Owner" }; return new Response(JSON.stringify(saved)); }
    const month = new URL(url, "https://example.invalid").searchParams.get("month")!;
    return new Response(JSON.stringify({ month, as_of: month + "-28", source_fingerprint: "a".repeat(64), saved, recorded_capital: "1000.00", accumulated_profit: "80.01", status: saved ? "Reconciled" : "Draft", warnings: [], unassigned_invoice_count: 0, sources_changed: false }));
  }));
  document.body.innerHTML = "<div id='root'></div>"; const root = createRoot(document.getElementById("root")!);
  try {
    act(() => root.render(<QueryClientProvider client={query}><BalanceSheet /></QueryClientProvider>));
    await waitFor(() => expect(document.querySelector('[aria-label="Bank balances"]')).toBeTruthy());
    expect((document.querySelector('[aria-label="Bank balances"]') as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).toContain("Closing balances are incomplete");
    const review = () => document.querySelector<HTMLInputElement>('[aria-label="Mark balance sheet reviewed"]')!;
    expect(review().disabled).toBe(true);
    labels.forEach(label => enter(label, "0"));
    enter("Bank balances", "1080.00");
    expect(document.querySelector('[data-testid="balance-sheet-difference"]')?.textContent).toBe("Difference: -₹0.01");
    expect(review().disabled).toBe(true);
    enter("Bank balances", "1080.01"); expect(review().disabled).toBe(false);
    act(() => review().click());
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await waitFor(() => expect(document.body.textContent).toContain("Reconciled"));
    expect(write).toMatchObject({ revision: null, source_fingerprint: "a".repeat(64), reviewed: true });
    expect(write?.balances).toEqual(Object.fromEntries(keys.map(key => [key, key === "bank" ? "1080.01" : "0"])));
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
    const month = (document.querySelector('[aria-label="Balance sheet month"]') as HTMLInputElement).value;
    enter("Balance sheet month", "01/2026");
    expect((document.querySelector('[aria-label="Balance sheet month"]') as HTMLInputElement).value).toBe(month);
    expect((document.querySelector('[aria-label="Bank balances"]') as HTMLInputElement).value).toBe("25.50");
  } finally { act(() => root.unmount()); client.clear(); }
});
