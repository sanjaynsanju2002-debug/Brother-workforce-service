import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, Phone, ShieldCheck, X, Lock, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { employeeLoginUrl } from "@/lib/employeeLogin";
import { BRAND } from "@/lib/brand";
import { candidateCopy, type CandidateLanguage } from "@/lib/candidateLanguage";
import { cn } from "@/lib/utils";

const LINKS = [
  { label: "Home", href: "#home" },
  { label: "About", href: "#about" },
  { label: "Services", href: "#services" },
  { label: "Industries", href: "#industries" },
  { label: "Compliance", href: "#compliance" },
  { label: "Contact", href: "#contact" },
];

export default function Navbar({ language }: { language: CandidateLanguage }) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { pathname } = useLocation();
  const copy = candidateCopy[language];
  const employeeLabel = language === "kn" ? "ಉದ್ಯೋಗಿ ಲಾಗಿನ್" : "Employee Login";
  const actions = [
    { label: copy.applyJob, href: "#jobs", testId: "nav-btn-find-jobs" },
    { label: copy.hireWorkers, href: "#manpower-request", testId: "nav-btn-hire-workforce" },
    { label: copy.registerJob, href: "#worker-registration", testId: "nav-btn-register-job" },
  ];

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    const el = document.querySelector(href);
    const panel = el?.closest("details");
    if (panel) panel.open = true;
    if (el) el.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <header
      className={cn(
        "sticky top-0 z-50 w-full border-b transition-all duration-300",
        scrolled
          ? "border-slate-200/80 bg-white/[0.88] shadow-[0_12px_36px_rgba(15,36,68,0.10)] backdrop-blur-xl"
          : "border-slate-200/60 bg-white/95 backdrop-blur-md",
      )}
      data-testid="main-navbar"
    >
      <div className="hidden bg-[#0F2444] text-slate-200 md:block">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-2 text-xs">
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-orange-400" />
            Licensed Labour Contractor &nbsp;·&nbsp; GST {BRAND.gst}
          </span>
          <div className="flex items-center gap-5">
            <a
              href={`tel:${BRAND.phoneRaw}`}
              className="inline-flex items-center gap-2 transition-colors hover:text-orange-400"
              data-testid="nav-contact-phone"
            >
              <Phone className="h-3.5 w-3.5" /> {BRAND.phone}
            </a>
            <a href={employeeLoginUrl} referrerPolicy="no-referrer"
              className="bws-btn-soft-lift inline-flex items-center gap-2 rounded-md bg-white px-3 py-2 font-semibold text-[#0F2444] hover:bg-orange-50 hover:text-[#C2410C]">
              <LogIn className="size-4 text-[#C2410C]" aria-hidden="true" />{employeeLabel}
            </a>
          </div>
        </div>
      </div>

      <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-3 sm:px-6 md:gap-4">
        <Link to="/" className="flex shrink-0 items-center gap-3" data-testid="brand-logo-link">
          <img src={BRAND.logo} alt="Brothers Workforce Solutions logo" className="h-11 w-11 object-contain transition-transform duration-300 hover:scale-105" />
          <span className="hidden leading-tight md:block">
            <span className="block font-[family-name:var(--font-heading)] text-sm font-bold tracking-tight text-[#0F2444]">
              BROTHERS <span className="text-[#C2410C]">WORKFORCE</span>
            </span>
            <span className="block text-[10px] uppercase tracking-[0.18em] text-slate-500">Solutions</span>
          </span>
        </Link>

        <nav className="ml-auto hidden flex-wrap items-center justify-end gap-1 xl:flex">
          {LINKS.filter(link => ["#home", "#about", "#contact"].includes(link.href)).map((l) => (
            <button
              key={l.href}
              onClick={() => go(l.href)}
              data-testid={`nav-link-${l.href.slice(1)}`}
              className="bws-nav-link rounded px-2.5 py-2 text-sm font-medium text-slate-700 hover:text-[#C2410C]"
            >
              {l.label}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 md:gap-2 xl:ml-2">
          <a href={employeeLoginUrl} referrerPolicy="no-referrer"
            className="bws-btn-soft-lift inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[#0F2444] px-2.5 text-center text-xs font-semibold text-white hover:bg-[#18395e] md:hidden">
            <LogIn className="hidden size-4 min-[360px]:block" aria-hidden="true" />{employeeLabel}
          </a>
          {actions.slice(0, 2).map(({ label, href, testId }, index) => (
            <Button key={href} variant={index === 0 ? "default" : "outline"}
              className={cn(
                "hidden transition-transform duration-150 active:scale-98 md:inline-flex",
                index === 0 ? "bg-[#C2410C] text-white hover:bg-[#9A3412]" : "border-[#0F2444] text-[#0F2444] hover:bg-[#0F2444] hover:text-white",
              )}
              onClick={() => go(href)} data-testid={testId}
            >
              {label}
            </Button>
          ))}
          <Link
            to="/admin"
            reloadDocument
            className="bws-btn-soft-lift rounded border border-slate-200 p-2 text-slate-500 transition-colors hover:text-[#0F2444]"
            aria-label="Admin access"
            data-testid="nav-btn-admin-access"
          >
            <Lock className="h-4 w-4" />
          </Link>
          <button
            className="rounded p-2 text-[#0F2444] xl:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle menu" aria-expanded={open} aria-controls="mobile-navigation"
            data-testid="nav-mobile-toggle"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      <div id="mobile-navigation" className={cn("border-t border-slate-200 bg-white xl:hidden", open ? "block" : "hidden")}>
        <nav className="mx-auto grid max-w-7xl gap-1 px-4 py-3">
          {[...LINKS, ...actions].map((l) => (
            <button
              key={l.href}
              onClick={() => go(l.href)}
              data-testid={`nav-mobile-link-${l.href.slice(1)}`}
              className="rounded px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {l.label}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
}
