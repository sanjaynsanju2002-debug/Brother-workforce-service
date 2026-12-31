// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import * as operations from "@/lib/operations";
import WorkforcePhase2 from "./WorkforcePhase2";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("reviews the verified APK without typing hashes and publishes only after owner confirmation", async () => {
  const candidate = {version_name:"2.8",version_code:10,sha256:"a".repeat(64),signer_sha256:"b".repeat(64),
    download_url:"https://brothersworkforcesolutions.in/downloads/BWS_Attendance_v2.8_10.apk"};
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const host = document.createElement("div");
  const root = createRoot(host);
  const noop = () => {};
  const button = (label:string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent===label);
  const post = vi.spyOn(api, "apiPost").mockResolvedValue(candidate);
  vi.spyOn(operations, "getCompanies").mockResolvedValue([]);
  vi.spyOn(api, "apiGet").mockImplementation(async <T,>() =>
    ({configured:true,candidate,release:post.mock.calls.length ? candidate : null}) as T);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm",confirm);
  const settle = async () => {await act(async()=>{await new Promise(r=>setTimeout(r,30));});};
  try {
    act(()=>root.render(<QueryClientProvider client={client}><WorkforcePhase2 onPendingChange={noop}
      onPayroll={noop} onInvoice={noop} onNavigate={noop} /></QueryClientProvider>));
    act(()=>button("App releases")!.click());
    await settle();
    expect(host.querySelector("a")?.href).toBe(candidate.download_url);
    expect(host.querySelectorAll("input")).toHaveLength(0);
    act(()=>button("Publish trusted update")!.click());
    expect(post).not.toHaveBeenCalled();
    act(()=>button("Publish trusted update")!.click());
    await settle();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledWith(expect.stringMatching(/phase2\/release$/),candidate);
    expect(host.textContent).toContain("The latest update is published");
    expect(button("Publish trusted update")).toBeUndefined();
  } finally {
    act(()=>root.unmount());
    client.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
