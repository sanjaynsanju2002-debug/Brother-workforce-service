// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { BackupCheck } from "./AdminControls";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("checks only on request and replaces the missing logo warning on recheck", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  let missing = 2;
  const fetcher = vi.fn(async () => Response.json({
    created_at: "2026-12-23T21:37:00Z", workers: 126, resumes: 101,
    missing_logos: missing, missing_resumes: 0, missing_documents: 0,
  }));
  vi.stubGlobal("fetch", fetcher);
  try {
    act(() => root.render(<QueryClientProvider client={client}><BackupCheck /></QueryClientProvider>));
    expect(fetcher).not.toHaveBeenCalled();
    for (const expected of ["Client logos (2)", "No missing attachments"]) {
      await act(async () => { host.querySelector("button")!.click(); });
      await vi.waitFor(async () => {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
        expect(host.textContent).toContain(expected);
      });
      expect(host.textContent).toContain("126 workers");
      missing = 0;
    }
    expect(host.textContent).not.toContain("Incomplete backup");
  } finally {
    act(() => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
