import { useEffect, useLayoutEffect, useState } from "react";
import { toast } from "sonner";

export type LeaveGuard = { current: (() => boolean) | null };

export function useDraftGuard<T extends object>(form: T, busy: boolean, guard?: LeaveGuard) {
  const [baseline, setBaseline] = useState(form);
  const dirty = Object.keys(form).some(key => form[key as keyof T] !== baseline[key as keyof T]);

  function canLeave() {
    if (busy) {
      toast.info("Wait for the current save to finish.");
      return false;
    }
    return !dirty || window.confirm("Discard the changes you made to this draft?");
  }

  useLayoutEffect(() => {
    if (!guard) return;
    guard.current = canLeave;
    return () => { guard.current = null; };
  });
  useEffect(() => {
    if (!busy && !dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  return { canLeave, setBaseline };
}
