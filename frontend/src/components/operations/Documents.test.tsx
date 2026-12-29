// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { allowedTab } from "@/lib/adminNavigation";
import Documents from "./Documents";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("shows owner-only business documents and saves new files under a business category", async () => {
  expect(allowedTab("owner", "business-documents")).toBe(true);
  expect(allowedTab("operator", "business-documents")).toBe(false);
  expect(allowedTab("finance", "business-documents")).toBe(false);
  const listing = "/api/admin/operations/documents";
  const records = [
    { id: "1", title: "BWS letterhead", category: "Letterhead", owner_only: true, filename: "letterhead.docx", revision: 1 },
    { id: "2", title: "GST certificate", category: "GST", owner_only: true, revision: 1 },
    { id: "3", title: "Customer agreement", category: "Company agreement", company_id: "company", revision: 1 },
  ];
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === "PUT" ? {} : records));
  vi.stubGlobal("fetch", fetcher);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const field = <T extends HTMLElement>(label: string) => host.querySelector<T>(`[aria-label="${label}"]`)!;
  const wait = (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); });

  try {
    act(() => root.render(<QueryClientProvider client={client}><Documents isOwner internalOnly /></QueryClientProvider>));
    await wait(() => expect(host.textContent).toContain("BWS letterhead"));
    expect(host.textContent).toContain("GST certificate");
    expect(host.textContent).not.toContain("Customer agreement");
    expect(field("Document company or worker")).toBeNull();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([listing]);

    act(() => {
      const filter = field<HTMLSelectElement>("Filter document category");
      filter.value = "GST";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain("GST certificate");
    expect(host.textContent).not.toContain("BWS letterhead");
    act(() => {
      const category = field<HTMLSelectElement>("Document category");
      category.value = "PF Registration";
      category.dispatchEvent(new Event("change", { bubbles: true }));
      const title = field<HTMLInputElement>("Document title");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "PF certificate");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const addForm = host.querySelector("form")!;
    const file = new File(["%PDF-1.4"], "registration.pdf", { type: "application/pdf" });
    act(() => {
      const attachment = field<HTMLInputElement>("Attach file");
      const selection = new DataTransfer();
      selection.items.add(file);
      attachment.files = selection.files;
      attachment.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => addForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await wait(() => expect(fetcher.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(true));
    const write = fetcher.mock.calls.find(([, options]) => options?.method === "PUT")!;
    expect(write[0]).toMatch(/^\/api\/admin\/operations\/documents\/[^/]+\/with-file$/);
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
    const body = write[1]?.body as FormData;
    expect((body.get("file") as File).name).toBe("registration.pdf");
    expect(JSON.parse(String(body.get("details")))).toMatchObject({
      title: "PF certificate", category: "PF Registration", owner_only: true, company_id: null, worker_id: null,
    });
  } finally {
    act(() => root.unmount());
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});
