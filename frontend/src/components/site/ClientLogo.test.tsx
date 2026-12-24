// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import ClientLogo from "./ClientLogo";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each([true, false])("handles missing uploads and retries after replacement (admin=%s)", admin => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = { id: "test", name: "SSB Technologies", logo_filename: "logo.png" };
  const render = (revision?: number) => act(() => {
    root.render(<ClientLogo client={client} admin={admin} revision={revision} />);
  });
  const fail = () => act(() => { host.querySelector("img")!.dispatchEvent(new Event("error")); });
  const src = () => host.querySelector("img")?.getAttribute("src");
  render();
  expect(src()).toBe("/api/clients/test/logo");
  fail();
  expect(src()).toBe("/client-logos/ssbt.png");
  expect(host.textContent?.includes("Showing fallback")).toBe(admin);
  fail();
  expect(src()).toBeUndefined();
  expect(host.textContent?.includes("unavailable")).toBe(admin);
  render(123);
  expect(src()).toBe("/api/clients/test/logo?v=123");
  expect(host.textContent).toBe("");
  act(() => root.unmount());
});
