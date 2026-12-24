// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { DailyWork, MonthlyReview } from "./BusinessWorkflows";
import { Quotations } from "./Quotations";
import Invoices from "@/components/site/Invoices";
import { allowedTab } from "@/lib/adminNavigation";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const wait = async (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });
const click = (name: string) => act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(name))!.click());
const enter = (label: string, value: string) => act(() => {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(field.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
});
function mount(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  act(() => root.render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>));
  return () => { act(() => root.unmount()); qc.clear(); host.remove(); };
}
const profile = { name: "Example Supplier", address: "", phone: "", email: "", website: "", gstin: "", payment_details: "" };
const seed = { company_id: "example", billing_mode: "managed_services" as const, client_name: "Example Factory", client_address: "Mysuru", client_gstin: "", invoice_date: "2026-12-02", due_date: "2026-12-17", service_month: "2026-11", billing_period: "November 2026", invoice_number: "", supplier: profile, lines: [{ key: "item_quote_0", category: "Workforce services", description: "Packing staff (Person / month)", quantity: "2", rate: "16000", amount: null }], service_percentage: "10", esi_percentage: "0", pf_percentage: "0", cgst_percentage: "9", sgst_percentage: "9", gst_amount: "0", notes: "Quotation QA revision 2. Review actual quantities." };

const exampleQuote = { id: "quote", number: "BWS-Q-QA", company_name: "Example Factory", company_id: "example", title: "Packing support", status: "Approved", quote_date: "2026-12-01", valid_until: "2099-12-31", contract_start: null, contract_end: null, payment_days: 15, billing_mode: "managed_services", lines: [{ description: "Packing", unit: "Person / month", quantity: "2", rate: "16000" }], service_percentage: "10", esi_percentage: "0", pf_percentage: "0", cgst_percentage: "9", sgst_percentage: "9", terms: "Approved reference", revision: 2, created_at: "2026-12-01", updated_at: "2026-12-01" };

it("opens live actions without writing records and saves follow-ups only on submit", async () => {
  const requests: { url: string; method: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"; const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method, body });
    if (method === "PUT") return Response.json({ ...body, id: "task", revision: 1 });
    return Response.json({ date: "2026-12-02", generated: [{ id: "attendance", title: "Review today’s attendance", detail: "2 items need attention", date: "2026-12-02", tab: "attendance" }], tasks: [{ id: "existing", title: "Existing follow-up", due_date: "2026-12-03", responsible: "Owner", notes: "Check documents", status: "Open", revision: 1, created_at: "2026-12-01", completed_by: null }] });
  }));
  const navigate = vi.fn(); const pending = vi.fn(); const cleanup = mount(<DailyWork onNavigate={navigate} onPendingChange={pending} />);
  try {
    await wait(() => expect(document.body.textContent).toContain("2 items need attention"));
    click("Open attendance"); expect(navigate).toHaveBeenCalledWith("attendance", "attendance");
    expect(requests.every(r => r.method === "GET")).toBe(true);
    enter("Task title", "Follow up joining documents"); expect(pending).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(requests.filter(r => r.method === "PUT")).toHaveLength(1));
    expect(requests.find(r => r.method === "PUT")!.body).toMatchObject({ title: "Follow up joining documents", status: "Open" });
    expect(requests.every(r => r.url.includes("/workflows/"))).toBe(true);
    await wait(() => expect(pending).toHaveBeenLastCalledWith({ dirty: false, busy: false }));
    click("Review / update"); enter("Task title", "Updated existing follow-up");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(requests.filter(r => r.method === "PUT")).toHaveLength(2));
    const update = requests.filter(r => r.method === "PUT")[1];
    expect(update.body).toMatchObject({ title: "Updated existing follow-up", revision: 1 });
    expect(update.body).not.toHaveProperty("created_at"); expect(update.body).not.toHaveProperty("completed_by");
  } finally { cleanup(); }
});

it("shows stale monthly evidence and requires findings before a review confirmation", async () => {
  const writes: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { writes.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({}); }
    return Response.json({ month: "2026-11", fingerprint: "a".repeat(64), period_ended: true, completed: false, steps: [{ id: "billing", title: "Review invoices", tab: "invoices", detail: "1 invoice for this service month", reviewed: false, record: { revision: 2, notes: "Previous check", reviewed_by: "Owner" } },
      { id: "reports", title: "Review financial reports", tab: "profit-loss", detail: "Figures for the selected period", reviewed: false, record: null }] });
  }));
  const navigate = vi.fn();
  const cleanup = mount(<MonthlyReview onNavigate={navigate} />);
  try {
    await wait(() => expect(document.body.textContent).toContain("Records changed · review again"));
    click("Open Profit & Loss"); expect(navigate).toHaveBeenLastCalledWith("profit-loss");
    click("Open Balance Sheet"); expect(navigate).toHaveBeenLastCalledWith("balance-sheet");
    expect([...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Confirm reviewed")!.disabled).toBe(true);
    enter("Review invoices notes", "Reviewed actual quantities and billing terms"); click("Confirm reviewed");
    await wait(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ fingerprint: "a".repeat(64), revision: 2, notes: "Reviewed actual quantities and billing terms" });
    expect(writes[0].url).toContain("/month-review/");
  } finally { cleanup(); }
});

it("hands an approved quotation to an unsaved invoice and returns edited approved terms to draft", async () => {
  const writes: string[] = []; const draft = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") writes.push(url);
    if (url.includes("invoice-draft")) return Response.json(seed);
    return Response.json([exampleQuote]);
  }));
  const cleanup = mount(<Quotations onInvoiceDraft={draft} />);
  try {
    await wait(() => expect(document.body.textContent).toContain("BWS-Q-QA"));
    click("Prepare invoice draft"); await wait(() => expect(draft).toHaveBeenCalledWith(seed)); expect(writes).toEqual([]);
    click("Review / edit");
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Quotation status"]')!.value).toBe("Approved");
    enter("Quotation item 1 rate", "17000");
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Quotation status"]')!.value).toBe("Draft");
  } finally { cleanup(); }
});

it("deletes the selected revision only after confirmation and clears its editor", async () => {
  const deleted: string[] = [];
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      deleted.push(url);
      return new Response(null, { status: 204 });
    }
    return Response.json(deleted.length ? [] : [exampleQuote]);
  }));
  const cleanup = mount(<Quotations onInvoiceDraft={vi.fn()} />);
  try {
    await wait(() => expect(document.body.textContent).toContain("BWS-Q-QA"));
    click("Review / edit");
    enter("Quotation title", "Unsaved change");

    click("Delete quotation");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("BWS-Q-QA for Example Factory"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Unsaved edits"));
    expect(deleted).toEqual([]);
    expect(document.querySelector<HTMLInputElement>('[aria-label="Quotation title"]')?.value).toBe("Unsaved change");

    click("Delete quotation");
    await wait(() => expect(document.body.textContent).toContain("Quotation moved to the recycle bin."));
    expect(deleted).toEqual(["/api/admin/workflows/quotations/quote?revision=2"]);
    expect(document.body.textContent).toContain("No quotations saved yet.");
    expect(document.querySelector<HTMLInputElement>('[aria-label="Quotation title"]')?.value).toBe("Workforce services quotation");
  } finally { cleanup(); }
});

it("loads the quotation seed into the invoice editor without saving an invoice", async () => {
  const writes: string[] = []; const consumed = vi.fn(); const pending = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { writes.push(url); return Response.json({ line_amounts: {}, subtotal: "35200", total: "41536" }); }
    if (url.includes("/admin/clients")) return Response.json([]);
    if (url.endsWith("/profile")) return Response.json(profile);
    if (url.endsWith("/companies")) return Response.json([{ id: "example", name: "Example Factory", address: "Mysuru", gstin: "" }]);
    return Response.json({ items: [], total: 0, page: 1, page_size: 20 });
  }));
  const cleanup = mount(<Invoices initialDraft={seed} onInitialDraftUsed={consumed} onPendingChange={pending} />);
  try {
    await wait(() => expect(document.querySelector('[data-testid="invoice-lines"]')).toBeTruthy());
    expect(document.body.textContent).toContain("Example Factory");
    expect(document.querySelector<HTMLInputElement>('input[value="16000"]')).toBeTruthy();
    expect(document.querySelector<HTMLTextAreaElement>("#invoice-notes")?.value ?? document.body.textContent).toContain("Quotation QA");
    expect(consumed).toHaveBeenCalledOnce(); expect(pending).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    expect(writes.every(url => url.endsWith("/preview"))).toBe(true);
  } finally { cleanup(); }
});

it("links a company to a quotation invoice draft and keeps the pricing", async () => {
  const writes: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      writes.push(url);
      return Response.json({ line_amounts: {}, subtotal: "35200", total: "41536" });
    }
    if (url.includes("/admin/clients")) return Response.json([]);
    if (url.endsWith("/profile")) return Response.json(profile);
    if (url.endsWith("/companies")) return Response.json([{ id: "example", name: "Example Factory", address: "Mysuru", gstin: "" }]);
    return Response.json({ items: [], total: 0, page: 1, page_size: 20 });
  }));
  const cleanup = mount(<Invoices initialDraft={{ ...seed, company_id: null }} />);
  try {
    await wait(() => expect(document.querySelector('[data-testid="invoice-lines"]')).toBeTruthy());
    const save = document.querySelector<HTMLButtonElement>('[data-testid="invoice-save"]')!;
    expect(save.disabled).toBe(true);
    click("Add company");
    expect(document.querySelector<HTMLInputElement>("#invoice-company-name")?.value).toBe("Example Factory");
    click("Cancel");
    act(() => {
      const select = document.querySelector<HTMLSelectElement>("#invoice-company")!;
      select.value = "example";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(document.querySelector<HTMLInputElement>('input[value="16000"]')).toBeTruthy();
    expect(document.querySelector<HTMLTextAreaElement>("#invoice-notes")?.value).toContain("Quotation QA");
    expect(save.disabled).toBe(false);
    expect(writes.every(url => url.endsWith("/preview"))).toBe(true);
  } finally { cleanup(); }
});

it("keeps new financial workflows owner-only", () => {
  for (const tab of ["daily-work", "monthly-review", "quotations"]) {
    expect(allowedTab("owner", tab)).toBe(true);
    for (const role of [undefined, "finance", "attendance", "operator", "recruiter", "viewer"]) expect(allowedTab(role, tab)).toBe(false);
  }
});

it("previews and saves a recruitment quotation for a typed company name", async () => {
  const writes: { url: string; body: unknown }[] = [];
  const companyLookups: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/companies") || url.endsWith("/attendance-companies")) companyLookups.push(url);
    if (init?.method === "POST" || init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      writes.push({ url, body });
      if (init.method === "PUT") return Response.json({ ...body, id: url.split("/").at(-1), number: "BWS-Q-QA", revision: 1 });
      return Response.json({ service_charge: "16500", subtotal: "16500", cgst_amount: "0", sgst_amount: "0", total: "16500" });
    }
    return Response.json([]);
  }));
  const cleanup = mount(<Quotations onInvoiceDraft={vi.fn()} />);
  try {
    await wait(() => expect(document.body.textContent).toContain("No quotations saved yet."));
    enter("Company name", "New Factory");

    const placement = [...document.querySelectorAll("label")].find(label => label.textContent?.includes("One-Time Recruitment & Placement"))!;
    act(() => placement.querySelector("input")!.click());
    enter("Quotation item 1 description", "Machine operator");
    enter("Quotation item 1 quantity", "2");
    enter("Quotation item 1 rate", "5000");
    click("Add role");
    enter("Quotation item 2 description", "Shift lead");
    enter("Quotation item 2 rate", "6500");
    expect(document.body.textContent).toContain("3 expected placements");
    expect(document.querySelector('[aria-label="Quotation ESI charge (%)"]')).toBeNull();

    // Happy DOM checks decimal steps with floating-point remainder, which rejects valid rupee amounts.
    vi.spyOn(HTMLFormElement.prototype, "reportValidity").mockReturnValue(true);
    click("Calculate estimate");
    await wait(() => expect(document.body.textContent).toContain("₹16,500.00"));
    expect(writes.at(-1)).toMatchObject({
      url: "/api/admin/workflows/quotations/preview",
      body: { company_id: null, company_name: "New Factory", service_type: "one_time_recruitment", lines: [
        { description: "Machine operator", quantity: "2", rate: "5000", unit: "Placement" },
        { description: "Shift lead", quantity: "1", rate: "6500", unit: "Placement" },
      ] },
    });
    expect(writes).toHaveLength(1);
    enter("Quotation item 2 rate", "6000");
    expect(document.body.textContent).not.toContain("₹16,500.00");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(document.body.textContent).toContain("Quotation saved."));
    expect(writes).toHaveLength(2);
    expect(writes[1].body).toMatchObject({ company_name: "New Factory", company_id: null });
    expect(companyLookups).toEqual([]);
  } finally { cleanup(); }
});

it("selects an enquiry by reference and retains the link when reopening a quotation", async () => {
  const enquiry = { id: "enquiry", reference: "BWS-ENQ-001", company_name: "Sample Ceramics", contact_person: "Manager", work_location: "Bannimantap, Mysuru", job_role: "Sales" };
  const search = vi.fn();
  const save = vi.fn();
  let quotes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/company-requests?")) {
      search(new URL(url, "https://example.test").searchParams.get("q"));
      return Response.json({ items: [enquiry], total: 1 });
    }
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      save(body);
      const saved = { ...exampleQuote, ...body, revision: 1, enquiry_reference: enquiry.reference };
      quotes = [saved];
      return Response.json(saved);
    }
    return Response.json(quotes);
  }));
  const cleanup = mount(<Quotations onInvoiceDraft={vi.fn()} />);
  const companyField = () => document.querySelector<HTMLInputElement>('[aria-label="Company name"]')!;
  try {
    enter("Company enquiry search", "BWS-ENQ-001");
    click("Search");
    await wait(() => expect(document.body.textContent).toContain("Sample Ceramics · BWS-ENQ-001"));
    expect(search).toHaveBeenCalledWith("BWS-ENQ-001");
    click("Sample Ceramics · BWS-ENQ-001");
    expect(companyField().value).toBe("Sample Ceramics");
    expect(companyField().readOnly).toBe(true);
    expect(document.querySelector<HTMLInputElement>('[aria-label="Quotation contact person"]')?.value).toBe("Manager");
    expect(document.querySelector<HTMLInputElement>('[aria-label="Quotation worksite"]')?.value).toBe("Bannimantap, Mysuru");
    expect(save).not.toHaveBeenCalled();
    enter("Quotation item 1 description", "Sales staff");
    enter("Quotation item 1 rate", "18000");
    act(() => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(document.body.textContent).toContain("Quotation saved."));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ company_name: "Sample Ceramics", enquiry_id: "enquiry", company_id: null }));
    click("New quotation");
    await wait(() => expect(document.body.textContent).toContain("Enquiry BWS-ENQ-001"));
    click("Review / edit");
    expect(document.body.textContent).toContain("Linked enquiry BWS-ENQ-001");
    click("Remove enquiry link");
    expect(companyField().readOnly).toBe(false);
    expect(companyField().value).toBe("Sample Ceramics");
  } finally { cleanup(); }
});
