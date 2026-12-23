const BUTTON = "button, summary, [role=button], [data-slot=button], .bws-btn-soft-lift, input:is([type=button], [type=submit], [type=reset])";
const EXCLUDED = ":disabled, [aria-disabled=true], [data-disabled], [role=checkbox], [role=radio], [role=switch]";

export function watchTouchLift(): () => void {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const animations = new WeakMap<Element, Animation>();

  function lift(event: PointerEvent) {
    if (event.pointerType !== "touch" || !event.isPrimary || reducedMotion.matches || !(event.target instanceof Element)) return;
    const button = event.target.closest(BUTTON);
    if (!button || button.matches(EXCLUDED) || typeof button.animate !== "function") return;

    // Start after release so the moving button cannot change the hit target during the tap.
    animations.get(button)?.cancel();
    const peak: Keyframe = { translate: "0 var(--bws-lift-distance)", offset: 0.35 };
    if (!button.matches(":focus-visible")) peak.boxShadow = "var(--bws-lift-shadow)";
    animations.set(button, button.animate([{}, peak, {}], { duration: 260, easing: "ease-out" }));
  }

  document.addEventListener("pointerup", lift, { capture: true, passive: true });
  return () => document.removeEventListener("pointerup", lift, true);
}
