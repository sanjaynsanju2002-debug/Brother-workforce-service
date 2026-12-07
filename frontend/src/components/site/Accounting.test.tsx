// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { allowedTab } from "@/lib/adminNavigation";
import Accounting from "./Accounting";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.unstubAllGlobals());

it("posts a balanced voucher and opens the journal balance sheet in Annual mode", async () => {
  const chart = [{ code: 1010, name: "Business bank", group: "Current assets" }, { code: 3010, name: "Capital", group: "Equity" }];
  const saved: unknown[] = [];
  const reply = (value: unknown) => new Response(JSON.stringify(value), {status: 200});
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith("/accounts")) return reply(chart);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      saved.push(body);
      return reply(body);
    }
    if (path.includes("/vouchers")) return reply({items: [], has_more: false});
    if (path.includes("/reports")) return reply({as_of: "2026-03-31", voucher_count: 1, balance: [{
      group: "Current assets", items: [{name: "Business bank", amount: "12.31"}], subtotal: "12.31",
    }], balance_totals: { assets: "12.31", liabilities_equity: "12.31", difference: "0.00" }});
    throw new Error(path);
  }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  const pending = vi.fn();
  const waitFor = async (check: () => void) => {
    await vi.waitFor(async () => { await act(async () => {}); check(); });
  };
  const edit = (label: string, value: string) => {
    const control = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
    const prototype = control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(control, value);
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", {bubbles: true}));
  };
  const click = (label: string) => Array.from(container.querySelectorAll("button")).find(button => button.textContent === label)!.click();
  const submit = () => container.querySelector("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Accounting onPendingChange={pending} /></QueryClientProvider>));
    await waitFor(() => expect(container.querySelector('[aria-label="Voucher number"]')).toBeTruthy());
    act(() => {
      edit("Voucher number", "1");
      edit("Description", "Opening capital");
      edit("Account 1", "1010");
      edit("Account 2", "3010");
      edit("Amount 1", "12.31");
      edit("Amount 2", "12.30");
    });
    act(submit);
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("must agree"));
    expect(saved).toHaveLength(0);
    act(() => edit("Amount 2", "12.31"));
    await act(async () => submit());
    await waitFor(() => expect(container.textContent).toContain("Voucher 1 posted."));
    expect(saved[0]).toMatchObject({id: "1", description: "Opening capital", lines: [
      { account_code: 1010, debit: "12.31", credit: null }, { account_code: 3010, debit: null, credit: "12.31" },
    ]});
    act(() => click("Balance Sheet"));
    await waitFor(() => expect(container.textContent).toContain("Draft from posted journal entries"));
    expect(container.querySelector('[aria-label="Report frequency"] button[aria-pressed="true"]')?.textContent).toBe("Annual");
    expect(container.textContent).toContain("₹12.31");
    expect(allowedTab("owner", "accounting")).toBe(true);
    expect(allowedTab("finance", "accounting")).toBe(false);
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
  }
});
