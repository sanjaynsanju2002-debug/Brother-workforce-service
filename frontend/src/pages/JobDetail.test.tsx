// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { candidateCopy } from "@/lib/candidateLanguage";
import JobDetail from "./JobDetail";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("@/lib/track", () => ({trackVisit: vi.fn(), trackJourney: vi.fn(), watchContactActions: vi.fn()}));

it("offers Kannada recovery links and retries alternatives without reopening a closed role", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  localStorage.setItem("bws-candidate-language", "kn");
  let attempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/jobs/old")) return Response.json({}, {status: 404});
    if (!attempts++) return Response.json({}, {status: 503});
    return Response.json([{id: "old", title: "Closed"}, {id: "new", title: "Operator", location: "Mysore"}]);
  }));
  const wait = async (text: string) => vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(host.textContent).toContain(text);
  });
  try {
    act(() => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/jobs/old"]}>
      <Routes><Route path="/jobs/:jobId" element={<JobDetail />} /></Routes>
    </MemoryRouter></QueryClientProvider>));
    await wait(candidateCopy.kn.loadError);
    expect(host.textContent).toContain(candidateCopy.kn.closedTitle);
    expect(host.querySelector('a[href="/#worker-registration"]')).toBeTruthy();
    await act(async () => { host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(); });
    await wait(candidateCopy.kn.otherJobs);
    expect(host.querySelector('a[href="/jobs/new"]')).toBeTruthy();
    expect(host.querySelector('a[href="/jobs/old"]')).toBeNull();
    expect(host.querySelector("#apply")).toBeNull();
  } finally {
    act(() => root.unmount());
    localStorage.clear();
    client.clear();
    vi.unstubAllGlobals();
  }
});
