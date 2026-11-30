// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import OwnerCapital from "./OwnerCapital";
import { indiaToday } from "@/lib/finance";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const waitFor = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
const enter = (label: string, value: string) => act(() => {
  const field = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
});
const click = (text: string) => act(() => [...document.querySelectorAll("button")].find(button => button.textContent === text)!.click());
function mount(onPendingChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  document.body.innerHTML = "<div id='root'></div>"; const root = createRoot(document.getElementById("root")!);
  act(() => root.render(<QueryClientProvider client={client}><OwnerCapital month={indiaToday().slice(0, 7)} onPendingChange={onPendingChange} /></QueryClientProvider>));
  act(() => { const details = document.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
  return () => { act(() => root.unmount()); client.clear(); };
}
const entry = { id: "capital-example", deposit_date: indiaToday(), amount: "1234.56", bank_name: "Business bank", reference: "Example reference", notes: "", status: "Active", revision: 1 };

it("retains a failed deposit and reuses its request ID, then shows capital separately from bank balance and profit", async () => {
  const writes: Record<string, unknown>[] = []; let saved = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      writes.push(JSON.parse(String(init.body)));
      if (writes.length === 1) return new Response(JSON.stringify({ detail: "Temporary save failure" }), { status: 503 });
      saved = true; return new Response(JSON.stringify(entry));
    }
    expect(url).toContain("/api/admin/capital?");
    return new Response(JSON.stringify({ items: saved ? [entry] : [], month_total: saved ? "1234.56" : "0.00", all_time_total: saved ? "1234.56" : "0.00", total: saved ? 1 : 0, page: 1, page_size: 50 }));
  }));
  const state = vi.fn(); const cleanup = mount(state);
  try {
    await waitFor(() => expect(document.querySelector('[data-testid="capital-month-total"]')).toBeTruthy());
    enter("Capital deposit amount", "1234.56"); enter("Capital bank nickname", "Business bank"); enter("Capital deposit reference", "Example reference");
    const submit = () => act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    submit();
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Temporary save failure"));
    expect((document.querySelector('[aria-label="Capital deposit amount"]') as HTMLInputElement).value).toBe("1234.56");
    expect(state.mock.lastCall?.[0]).toEqual({ dirty: true, busy: false });
    submit();
    await waitFor(() => expect(document.querySelector('[data-testid="capital-month-total"]')?.textContent).toBe("₹1,234.56"));
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[1]).toMatchObject({ amount: "1234.56", bank_name: "Business bank", deposit_date: indiaToday(), reference: "Example reference" });
    expect(document.body.textContent).toContain("Profit & Loss is unchanged");
    expect(document.body.textContent).toContain("This is not your current bank balance");
    expect(state.mock.lastCall?.[0]).toEqual({ dirty: false, busy: false });
  } finally { cleanup(); }
});

it("voids the reviewed capital revision with a reason, retains history and removes it from totals", async () => {
  let voided = false; let write: unknown;
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { expect(url).toBe("/api/admin/capital/capital-example/void"); write = JSON.parse(String(init.body)); voided = true; return new Response(JSON.stringify({ ...entry, status: "Voided", revision: 2 })); }
    return new Response(JSON.stringify({ items: [{ ...entry, status: voided ? "Voided" : "Active", void_reason: voided ? "Incorrect bank selected" : null }], month_total: voided ? "0.00" : "1234.56", all_time_total: voided ? "0.00" : "1234.56", total: 1, page: 1, page_size: 50 }));
  }));
  const cleanup = mount();
  try {
    await waitFor(() => expect(document.body.textContent).toContain("Void entry"));
    click("Void entry"); enter("Reason for voiding capital entry", "Incorrect bank selected"); click("Confirm void");
    await waitFor(() => expect(document.querySelector('[data-testid="capital-month-total"]')?.textContent).toBe("₹0.00"));
    expect(write).toEqual({ revision: 1, reason: "Incorrect bank selected" });
    expect(document.body.textContent).toContain("Voided"); expect(document.body.textContent).toContain("Incorrect bank selected");
  } finally { cleanup(); }
});
