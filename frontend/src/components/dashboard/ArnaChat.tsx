import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Maximize2, MessageCircle, Minimize2, X } from "lucide-react";
const Arna = lazy(() => import("./Arna"));

/** Keep the guided workspace mounted when minimised so edits and requests survive. */
export default function ArnaChat({ open, onOpenChange, onPendingChange, onNavigate }: {
  onNavigate?: (tab: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPendingChange: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const [visited, setVisited] = useState(open);
  const [expanded, setExpanded] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) { setVisited(true); closeButton.current?.focus(); }
    else if (wasOpen.current) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-40 sm:bottom-6 sm:right-6" data-testid="arna-chat">
    {(visited || open) && <section id="admin-panel-arna" role="dialog" aria-label="Arna admin assistant" hidden={!open}
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onOpenChange(false); } }}
      className={`${open ? "flex" : "hidden"} h-[min(680px,calc(100dvh-5rem))] ${expanded ? "w-[min(1100px,calc(100vw-2rem))]" : "w-[min(390px,calc(100vw-2rem))]"} flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_24px_70px_rgba(15,36,68,0.30)]`}>
      <div className="flex shrink-0 items-center gap-3 bg-[#0F2444] px-4 py-4 text-white">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#C2410C]"><MessageCircle className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">Arna</h2><p className="text-sm text-slate-300">Your admin assistant</p></div>
        <button type="button" onClick={() => setExpanded(value => !value)} aria-label={expanded ? "Compact Arna" : "Expand Arna"} aria-pressed={expanded}
          className="rounded-lg p-2 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          {expanded ? <Minimize2 className="size-5" aria-hidden="true" /> : <Maximize2 className="size-5" aria-hidden="true" />}
        </button>
        <button ref={closeButton} type="button" onClick={() => onOpenChange(false)} aria-label="Minimise Arna" title="Minimise — keep your place"
          className="rounded-lg p-2 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"><X className="size-5" aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F8FAFC] p-4">
        <Suspense fallback={<p role="status">Loading Arna…</p>}><Arna chat onNavigate={onNavigate} onPendingChange={onPendingChange} onWorkspaceChange={setExpanded} /></Suspense>
      </div>
      <p className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 text-center text-sm text-slate-500">Guided tasks · Review before saving</p>
    </section>}
    {!open && <button ref={launcher} type="button" aria-label="Ask Arna" aria-expanded={false} aria-controls="admin-panel-arna" onClick={() => onOpenChange(true)}
      className="flex items-center gap-2 rounded-full bg-[#C2410C] px-4 py-3 text-sm font-semibold text-white shadow-[0_12px_32px_rgba(15,36,68,0.28)] transition-transform hover:-translate-y-0.5 hover:bg-[#9A3412] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]">
      <MessageCircle className="size-5" aria-hidden="true" />Ask Arna
    </button>}
  </div>;
}
