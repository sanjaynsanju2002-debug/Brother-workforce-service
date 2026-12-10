// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import Admin from "./Admin";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("shows and hides the entered PIN without submitting the login form", async () => {
  const fetchStub = vi.fn(async (_path: string, _request?: RequestInit) => Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", fetchStub);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  const getPin = () => container.querySelector<HTMLInputElement>("#admin-security-pin")!;
  const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
  const loginRequests = () => fetchStub.mock.calls.filter(([path]) => path === "/api/admin/login");

  try {
    await act(async () => root.render(<QueryClientProvider client={queryClient}><MemoryRouter><Admin /></MemoryRouter></QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(getPin()?.type).toBe("password");
    });

    act(() => {
      const pin = getPin();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(pin, "246810");
      pin.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click("Show security PIN");
    expect(getPin().type).toBe("text");
    expect(getPin().value).toBe("246810");
    click("Hide security PIN");
    expect(getPin().type).toBe("password");
    expect(getPin().value).toBe("246810");
    expect(loginRequests()).toHaveLength(0);

    click("Show security PIN");
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="admin-pin-submit"]')!.click());
    expect(getPin().type).toBe("password");
    expect(loginRequests()).toHaveLength(1);
    expect(loginRequests()[0]?.[1]?.body).toBe(JSON.stringify({ pin: "246810", username: null }));
  } finally {
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
    vi.unstubAllGlobals();
  }
});
