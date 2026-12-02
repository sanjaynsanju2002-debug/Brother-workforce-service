// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import BusinessChat from "./BusinessChat";
import { getBusinessAnswer } from "@/lib/businessChat";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("introduces Cheri and preserves local FAQ answers without network calls", () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn());
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    act(() => root.render(<BusinessChat jobs={[]} clients={[]} />));
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Ask Cheri"]')!.click());
    expect(host.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Cheri website assistant");
    expect(host.textContent).toContain("I'm Cheri");
    expect(getBusinessAnswer("What is your name?", [], []).text).toContain("I'm Cheri");
    act(() => [...host.querySelectorAll("button")].find(button => button.textContent === "How do I apply for a job?")!.click());
    expect(host.querySelector('a[href="#worker-registration"]')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
