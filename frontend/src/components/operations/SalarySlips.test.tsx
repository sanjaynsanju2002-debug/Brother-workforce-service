// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import * as operations from "@/lib/operations";
import { allowedTab } from "@/lib/adminNavigation";
import SalarySlips from "./SalarySlips";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("downloads by saved register, clears stale results and keeps ZIP independent of search", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const save = vi.spyOn(operations, "downloadPrivate").mockResolvedValue(undefined);
  const prefix = "/api/admin/operations/payroll/";
  const response = (body: unknown) => new Response(JSON.stringify(body));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/payroll/companies")) return response([{ id: "co1", name: "First" }, { id: "co2", name: "Second" }]);
    if (url === prefix + "slip-months?company_id=co1") return response(["2026-11"]);
    if (url === prefix + "slip-months?company_id=co2") return response([]);
    if (url === prefix + "slips?company_id=co1&month=2026-11") return response({
      id: "run", revision: 4, items: [
        { assignment_id: "a1", employee_id: "E1", full_name: "Alice", payable: "100.00" },
        { assignment_id: "a2", employee_id: "E2", full_name: "Bob", payable: "200.00" },
      ],
    });
    throw new Error("Unexpected URL " + url);
  }));
  const enter = (label: string, value: string) => act(() => {
    const el = host.querySelector<HTMLInputElement | HTMLSelectElement>('[aria-label="' + label + '"]')!;
    const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const wait = (text: string) => vi.waitFor(async () => {
    await act(async () => {});
    expect(host.textContent).toContain(text);
  });
  try {
    act(() => root.render(<QueryClientProvider client={client}><SalarySlips /></QueryClientProvider>));
    await wait("First");
    enter("Salary slips company", "co1");
    await wait("2026");
    enter("Salary slips month", "2026-11");
    await wait("Bob");
    enter("Search salary slips", "E1");
    expect(host.textContent).not.toContain("Bob");
    await act(async () => host.querySelector<HTMLButtonElement>("li button")!.click());
    expect(save).toHaveBeenCalledWith("/admin/operations/payroll/run/payslip/a1.pdf?revision=4", "BWS-Payslip-2026-11-E1-Alice.pdf");
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("Download all (2)"))!.click());
    expect(save).toHaveBeenCalledWith("/admin/operations/payroll/run/payslips.zip?revision=4", "BWS-Payslips-First-2026-11.zip");
    enter("Salary slips company", "co2");
    expect(host.textContent).not.toContain("Alice");
    await wait("No saved payroll");
    expect(host.textContent).not.toContain("Download all");
  } finally {
    act(() => root.unmount());
    host.remove();
    client.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it("limits the tab to payroll users", () => {
  for (const role of ["owner", "finance", "operator", "viewer", "attendance", "recruiter", "client"]) {
    expect(allowedTab(role, "salary-slips")).toBe(["finance", "owner"].includes(role));
  }
});
