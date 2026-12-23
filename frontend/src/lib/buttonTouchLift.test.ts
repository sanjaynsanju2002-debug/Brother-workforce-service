// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { watchTouchLift } from "./buttonTouchLift";

it("gives touch releases feedback without blocking actions and skips disabled controls", () => {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  const match = { matches: false };
  vi.stubGlobal("matchMedia", vi.fn(() => match));
  const host = document.createElement("div");
  host.innerHTML = `
    <button><span>Open</span></button>
    <a href="#jobs" class="bws-btn-soft-lift">Apply</a>
    <button disabled>Previous</button>
    <button role="checkbox">Consent</button>
  `;
  document.body.appendChild(host);
  for (const button of host.querySelectorAll("button, a")) Object.defineProperty(button, "animate", { value: animate });
  const stop = watchTouchLift();
  const release = (selector: string, pointerType = "touch") => host.querySelector(selector)!.dispatchEvent(
    new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType, isPrimary: true }),
  );
  try {
    expect(release("span")).toBe(true);
    expect(release("span")).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(release("a")).toBe(true);
    expect(animate).toHaveBeenCalledTimes(3);
    expect(animate).toHaveBeenLastCalledWith([{}, expect.objectContaining({ translate: "0 var(--bws-lift-distance)" }), {}],
      expect.objectContaining({ duration: 260 }));

    release("button[disabled]");
    release("button[role=checkbox]");
    release("a", "mouse");
    match.matches = true;
    release("span");
    expect(animate).toHaveBeenCalledTimes(3);
    match.matches = false;
    stop();
    release("span");
    expect(animate).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    host.remove();
    vi.unstubAllGlobals();
  }
});
