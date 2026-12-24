// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TaskLinks } from "./TaskLinks";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("limits links and search results to the current role and delegates navigation", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const navigate = vi.fn();
  const client = new QueryClient();
  const show = (role: string) => act(() => root.render(<QueryClientProvider client={client}><TaskLinks role={role} active="attendance" navigate={navigate} /></QueryClientProvider>));
  show("owner");
  const payroll = Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Payroll");
  act(() => payroll!.click());
  expect(navigate).toHaveBeenCalledWith("payroll");
  show("operator");
  expect(host.textContent).not.toContain("Payroll");
  const input = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "payroll");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("No matching sections");
  show("client");
  expect(host.childElementCount).toBe(0);
  act(() => root.unmount());
});
