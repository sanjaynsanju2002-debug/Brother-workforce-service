// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useDraftGuard, type LeaveGuard } from "./useDraftGuard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("keeps edits when navigation is cancelled and refuses to leave during a save", () => {
  const guard: LeaveGuard = {current:null};
  const root = createRoot(document.createElement("div"));
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  function Editor({value, busy}: {value:string; busy:boolean}) {
    useDraftGuard({value}, busy, guard);
    return null;
  }
  const show = (value:string, busy = false) => act(() => root.render(<Editor value={value} busy={busy} />));
  try {
    show("original");
    expect(guard.current?.()).toBe(true);
    show("changed");
    expect(guard.current?.()).toBe(false);
    expect(window.dispatchEvent(new Event("beforeunload", {cancelable:true}))).toBe(false);
    confirm.mockReturnValue(true);
    expect(guard.current?.()).toBe(true);
    show("changed", true);
    expect(guard.current?.()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(guard.current).toBeNull();
});
