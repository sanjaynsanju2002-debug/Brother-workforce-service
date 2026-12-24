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
    reminders: [
      {kind:"Document expiry", date:"2026-10-01", title:"Earlier agreement", tab:"documents"},
      {kind:"Document expiry", date:"2026-11-03", title:"Current licence", tab:"documents"},
      {kind:"Document expiry", date:"2026-11-20", title:"Upcoming renewal", tab:"documents"},
      {kind:"Document", date:"2026-11-03", title:"Follow-up only", tab:"documents"},
    ],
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
    await act(async () => { host.querySelectorAll("button")[3].click(); });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("Expired · 2026-10-01 · Earlier agreement");
      expect(host.textContent).toContain("Expires today · 2026-11-03");
      expect(host.textContent).toContain("Expires · 2026-11-20");
      expect(host.textContent).not.toContain("Follow-up only");
    });
  } finally {
    act(() => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
