// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import BusinessAnswers from "./BusinessAnswers";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("queries on demand, separates unmarked attendance and opens the related section", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const navigate = vi.fn();
  const client = new QueryClient();
  const fetcher = vi.fn(async () => Response.json({date:"2026-11-03", absent:5, unmarked:9,
    outstanding:"100", overdue:"100", open_invoices:[
      {client:"Example", number:"OLDER", balance:"100", due:"2025-01-01"},
    ]}));
  vi.stubGlobal("fetch", fetcher);
  try {
    act(() => root.render(<QueryClientProvider client={client}><BusinessAnswers navigate={navigate} /></QueryClientProvider>));
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { host.querySelector("button")!.click(); });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("5 marked absent · 9 unmarked");
    });
    act(() => host.querySelector<HTMLButtonElement>('[role="status"] button')!.click());
    expect(navigate).toHaveBeenCalledWith("attendance");
    await act(async () => { host.querySelectorAll("button")[1].click(); });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("Example · OLDER");
      expect(host.textContent).toContain("Overdue since 2025-01-01");
    });
  } finally {
    act(() => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
