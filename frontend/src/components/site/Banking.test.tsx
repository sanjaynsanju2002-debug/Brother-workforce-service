// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import Banking from "./Banking";
import { allowedTab } from "@/lib/adminNavigation";
import { bankMoney, decimalPaise } from "@/lib/banking";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const account = { id: "test-bank", name: "Example bank", opening_date: "2026-10-01", opening_balance_paise: "0", latest_statement_month: "2026-10" };
const source = { source_ref: "expenses:test:payment", transaction_date: "2026-10-02", amount_paise: "-1001", description: "Example expense", reference: "R1", signature: "a".repeat(64) };
const row = { id: "b".repeat(64), transaction_date: "2026-10-03", amount_paise: "-1001", description: "Bank debit", reference: "R1", revision: 1, suggestions: [source] };
const snapshot = { account, status: "Draft", eligible: false, saved: null, source_fingerprint: "c".repeat(64), sources_changed: false, totals: { book_closing_paise: "0" }, statement_rows: [row], book_items: [], unassigned_items: [source], invalid_links: [], voided_rows: [], adjustments: [] };
const button = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent === text)!;
const enter = (element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => act(() => {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true }));
});
it("previews CSV without importing, and sends source signatures only after a confirmed match", async () => {
  const writes: { url: string; body: Record<string, unknown> }[] = [];
  const openedMonths: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { writes.push({ url, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify(url.endsWith("preview") ? { items: [{ ...row, already_imported: false }] } : { ok: true })); }
    if (url.includes("/accounting/accounts")) return new Response(JSON.stringify([{ code: 1050, name: "Employee salary advances recoverable", group: "Current assets" }]));
    if (url.endsWith("accounts")) return new Response(JSON.stringify([account]));
    const month = new URL(url, "https://test.invalid").searchParams.get("month")!;
    openedMonths.push(month);
    return new Response(JSON.stringify({ ...snapshot, month }));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Banking /></QueryClientProvider>));
    await vi.waitFor(async () => { await act(async () => {}); expect(button("Match")).toBeTruthy(); });
    expect(openedMonths).toEqual([account.latest_statement_month]);
    expect(writes).toHaveLength(0);
    expect(document.body.textContent).toContain("Possible match");
    act(() => button("Match").click());
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ url: "/api/admin/banking/links", body: { source_ref: source.source_ref, source_signature: source.signature, statement_id: row.id } });
    await vi.waitFor(async () => { await act(async () => {}); expect(button("Preview CSV")).toBeTruthy(); });
    enter(document.querySelector('[aria-label="Bank statement CSV"]')!, "Date,Description,Amount\n03/10/2026,Debit,-10.01");
    act(() => button("Preview CSV").click());
    await vi.waitFor(async () => { await act(async () => {}); expect(button("Import 1 selected rows")).toBeTruthy(); });
    expect(writes.map(w => w.url)).toEqual(["/api/admin/banking/links", "/api/admin/banking/statement/preview"]);
    expect(button("Mark reconciled").disabled).toBe(true);
    expect(allowedTab("owner", "banking")).toBe(true); expect(allowedTab("finance", "banking")).toBe(false);
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); }
});
it("formats large bank values without losing paise", () => {
  expect(decimalPaise("9999999999999999")).toBe("99999999999999.99");
  expect(bankMoney("-1001")).toBe("-₹10.01");
});

it("filters dated transactions only after Apply filters and restores rows on Clear filters", async () => {
  const rows = [
    { ...row, description: "Early debit", suggestions: [] },
    { ...row, id: "d".repeat(64), transaction_date: "2026-10-10", description: "Bank receipt", amount_paise: "25000", suggestions: [] },
    { ...row, id: "e".repeat(64), transaction_date: "2026-10-11", description: "Late debit", suggestions: [] },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/accounting/accounts")) return new Response(JSON.stringify([]));
    if (url.endsWith("accounts")) return new Response(JSON.stringify([account]));
    return new Response(JSON.stringify({ ...snapshot, month: "2026-10", statement_rows: rows }));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const from = () => host.querySelectorAll<HTMLInputElement>('form[aria-label="Bank transaction filters"] input[type="date"]')[0];
  const to = () => host.querySelectorAll<HTMLInputElement>('form[aria-label="Bank transaction filters"] input[type="date"]')[1];
  const table = () => host.querySelector('table[aria-label="Bank transactions"]')!;
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Banking /></QueryClientProvider>));
    await vi.waitFor(async () => { await act(async () => {}); expect(table()?.textContent).toContain("Early debit"); });
    expect(table().querySelector('time[datetime="2026-10-10"]')?.textContent).toBe("10/10/2026");
    enter(from(), "2026-10-10");
    enter(to(), "2026-10-11");
    expect(table().textContent).toContain("Early debit");
    act(() => button("Apply filters").click());
    expect(table().textContent).not.toContain("Early debit");
    expect(table().textContent).toContain("Bank receipt");
    expect(table().textContent).toContain("Late debit");
    enter(host.querySelector<HTMLSelectElement>('[aria-label="Filter by transaction direction"]')!, "received");
    expect(table().textContent).toContain("Late debit");
    act(() => button("Apply filters").click());
    expect(table().textContent).not.toContain("Late debit");
    expect(host.textContent).toContain("Showing 1 of 3 transactions");
    enter(from(), "2026-10-12");
    act(() => button("Apply filters").click());
    expect(host.textContent).toContain("Choose a From date on or before the To date.");
    expect(table().textContent).toContain("Bank receipt");
    act(() => button("Clear filters").click());
    expect(table().textContent).toContain("Early debit");
    expect(table().textContent).toContain("Late debit");
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); }
});

it("posts a searched account code from the review queue and displays it as posted", async () => {
  const pending = { ...row, suggestions: [] };
  const bankAccount = { code: 1050, name: "Employee salary advances recoverable", group: "Current assets" };
  let posted: Record<string, unknown> | undefined;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ ok: true }));
    }
    if (url.includes("/accounting/accounts")) return new Response(JSON.stringify([bankAccount]));
    if (url.endsWith("accounts")) return new Response(JSON.stringify([account]));
    return new Response(JSON.stringify({ ...snapshot, month: "2026-10", unassigned_items: [],
      statement_rows: [posted ? { ...pending, posted_account_code: 1050, match_valid: true } : pending] }));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    act(() => root.render(<QueryClientProvider client={qc}><Banking /></QueryClientProvider>));
    const input = () => document.querySelector<HTMLInputElement>('[aria-label="Category account for Bank debit"]')!;
    await vi.waitFor(async () => { await act(async () => {}); expect(input().disabled).toBe(false); });
    expect(button("Add").disabled).toBe(true);
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Show accounts for Bank debit"]')!.click());
    enter(input(), "1050");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelector('[role="option"]')?.textContent).toContain("1050 · Employee salary advances recoverable");
    });
    act(() => document.querySelector<HTMLElement>('[role="option"]')!.click());
    expect(button("Add").disabled).toBe(false);
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Details for Bank debit"]')!.click());
    enter(document.querySelector('[placeholder="Employee ID, client or other reference"]')!, "EMP-104");
    act(() => button("Add").click());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(posted).toMatchObject({ category: "Chart of accounts", account_code: 1050, statement_id: row.id, notes: "EMP-104" });
      expect(button("Posted & matched1")).toBeTruthy();
    });
    act(() => button("Posted & matched1").click());
    expect(document.body.textContent).toContain("Posted · 1050 · Employee salary advances recoverable");
  } finally { act(() => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); }
});
