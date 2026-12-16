// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AdminNavigation, AdminSection } from "./AdminNavigation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("opens one menu group at a time without changing the page, then navigates to the chosen item", () => {
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  const navigate = vi.fn();
  function Dashboard() {
    const [tab, setTab] = useState("attendance");
    return <><AdminNavigation role="owner" activeTab={tab} onNavigate={(next) => { navigate(next); setTab(next); }} />
      <AdminSection activeTab={tab} value="attendance"><input aria-label="Unsaved draft" defaultValue="Keep these edits" /></AdminSection>
      <AdminSection activeTab={tab} value="invoices">Invoice editor</AdminSection>
      <AdminSection activeTab={tab} value="attendance-access">Employee PIN access</AdminSection></>;
  }
  const control = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const click = (id: string) => act(() => control(id).click());
  const visible = (id: string) => !control(id).closest('[aria-hidden="true"], details:not([open])');
  try {
    act(() => root.render(<Dashboard />));
    expect(host.querySelectorAll('h2 button[aria-expanded="false"]')).toHaveLength(5);
    expect(visible("admin-tab-attendance")).toBe(false);
    expect(visible("admin-tab-invoices")).toBe(false);
    click("admin-sidebar-toggle");
    click("admin-group-workforce-toggle");
    expect(control("admin-sidebar-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(visible("admin-tab-attendance")).toBe(true);
    expect(visible("admin-tab-attendance-access")).toBe(true);
    expect(control("admin-tab-attendance").nextElementSibling).toBe(control("admin-tab-attendance-access"));
    click("admin-group-finance-toggle");
    expect(visible("admin-tab-attendance")).toBe(false);
    expect(visible("admin-tab-invoices")).toBe(false);
    click("admin-group-finance-billing-toggle");
    expect(visible("admin-tab-invoices")).toBe(true);
    expect(visible("admin-tab-payroll")).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('[aria-label="Unsaved draft"]')?.value).toBe("Keep these edits");
    click("admin-tab-invoices");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("invoices");
    expect(control("admin-tab-invoices").getAttribute("aria-current")).toBe("page");
    expect(control("admin-sidebar-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[aria-label="Unsaved draft"]')).toBeNull();
    expect(host.querySelector("#admin-panel-invoices")?.textContent).toBe("Invoice editor");
    click("admin-group-finance-toggle");
    expect(visible("admin-tab-invoices")).toBe(false);
    expect(host.querySelector("#admin-panel-invoices")?.textContent).toBe("Invoice editor");
    click("admin-group-workforce-toggle");
    click("admin-tab-attendance-access");
    expect(control("admin-tab-attendance-access").getAttribute("aria-current")).toBe("page");
    expect(host.querySelector("#admin-panel-attendance-access")?.textContent).toBe("Employee PIN access");
    expect(host.querySelector("#admin-panel-invoices")).toBeNull();
  } finally { act(() => root.unmount()); host.remove(); }
});

it("keeps role restrictions when opening groups", () => {
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => root.render(<AdminNavigation role="attendance" activeTab="attendance" onNavigate={() => {}} />));
    expect(host.querySelector('[data-testid="admin-group-finance-toggle"]')).toBeNull();
    expect(host.querySelector('[data-testid="admin-tab-workforce"]')).toBeNull();
    expect(host.querySelector('[data-testid="admin-tab-attendance-access"]')).toBeNull();
    expect(host.querySelector('[data-testid="admin-tab-activity"]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="admin-group-workforce-toggle"]')!.click());
    expect(host.querySelector('[data-testid="admin-tab-attendance"]')?.closest('[aria-hidden="true"]')).toBeNull();
    expect(host.querySelector('[data-testid="admin-tab-security"]')).not.toBeNull();

    act(() => root.render(<AdminNavigation role="finance" activeTab="invoices" onNavigate={() => {}} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="admin-group-finance-toggle"]')!.click());
    expect(host.querySelector('[data-testid="admin-tab-attendance-access"]')).toBeNull();
    const invoiceTab = host.querySelector('[data-testid="admin-tab-invoices"]');
    expect(invoiceTab?.closest("details")?.open).toBe(true);
    expect(invoiceTab?.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector('[data-testid="admin-tab-profit-loss"]')).not.toBeNull();
    for (const key of ["quotations", "banking", "cash-planning", "balance-sheet", "accounting", "monthly-review"]) {
      expect(host.querySelector(`[data-testid="admin-tab-${key}"]`)).toBeNull();
    }
  } finally { act(() => root.unmount()); host.remove(); }
});
