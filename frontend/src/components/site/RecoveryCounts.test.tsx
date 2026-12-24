// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import RecoveryCounts from "./RecoveryCounts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("loads counts only on request and distinguishes missing counts from zero", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const fetcher = vi.fn(async () => Response.json({
    checked_at: "2026-12-23T21:37:00Z", counts: { invoice_counters: 0, visits: 1234 },
  }));
  vi.stubGlobal("fetch", fetcher);
  try {
    act(() => root.render(<QueryClientProvider client={client}><RecoveryCounts /></QueryClientProvider>));
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { host.querySelector("button")!.click(); });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      expect(host.querySelectorAll("dd")).toHaveLength(6);
    });
    expect([...host.querySelectorAll("dd")].map(node => node.textContent)).toEqual([
      "Unavailable", "Unavailable", "Unavailable", "0", "1,234", "Unavailable",
    ]);
  } finally {
    act(() => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
