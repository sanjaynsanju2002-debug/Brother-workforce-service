// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import Home from "./Home";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("starts homepage scroll observation alongside contact tracking and cleans both up", () => {
  const observed: Element[] = [];
  const disconnect = vi.fn();
  const unobserve = vi.fn();
  let reveal: IntersectionObserverCallback;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { reveal = callback; }
    observe(item: Element) { observed.push(item); }
    unobserve = unobserve;
    disconnect = disconnect;
  });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/jobs") || url.includes("/clients") ? [] : {}))));
  const remove = vi.spyOn(document, "removeEventListener");
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let mounted = false;
  try {
    act(() => root.render(<QueryClientProvider client={qc}><MemoryRouter><Home /></MemoryRouter></QueryClientProvider>)); mounted = true;
    expect(observed.length).toBeGreaterThan(30);
    const title = host.querySelector('h2')!.closest('[data-reveal]')!;
    act(() => reveal!([{ target: title, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(title.getAttribute('data-visible')).toBe('true');
    expect(unobserve).toHaveBeenCalledWith(title);
    act(() => root.unmount()); mounted = false;
    expect(disconnect).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('click', expect.any(Function));
  } finally {
    if (mounted) act(() => root.unmount());
    qc.clear(); host.remove(); remove.mockRestore(); vi.unstubAllGlobals();
  }
});

it("offers distinct job application, hiring and registration links in order", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  const previousLanguage = localStorage.getItem("bws-candidate-language");
  localStorage.setItem("bws-candidate-language", "en");
  try {
    act(() => root.render(<QueryClientProvider client={qc}><MemoryRouter><Home /></MemoryRouter></QueryClientProvider>));
    const hero = [...host.querySelectorAll<HTMLAnchorElement>('#home a[data-testid^="hero-btn-"]')];
    expect(hero.map(link => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Apply for job", "#jobs"], ["Hire workers", "#manpower-request"], ["Register for job", "#worker-registration"],
    ]);
    for (const link of hero) expect(host.querySelector(link.hash)).not.toBeNull();
    expect(host.querySelector("#worker-registration h2")?.textContent).toBe("Looking For Job Opportunities?");
    expect([...host.querySelectorAll('[id="mobile-navigation"] [data-testid]')].slice(-3).map(link => link.textContent))
      .toEqual(["Apply for job", "Hire workers", "Register for job"]);
    act(() => host.querySelector<HTMLButtonElement>('button[lang="kn"]')!.click());
    expect(hero.map(link => link.textContent)).toEqual(["ಉದ್ಯೋಗಕ್ಕೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ", "ಕೆಲಸಗಾರರನ್ನು ನೇಮಿಸಿಕೊಳ್ಳಿ", "ಉದ್ಯೋಗಕ್ಕಾಗಿ ನೋಂದಾಯಿಸಿ"]);
    expect(host.querySelectorAll('button[lang="kn"]')).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    qc.clear();
    host.remove();
    if (previousLanguage === null) localStorage.removeItem("bws-candidate-language");
    else localStorage.setItem("bws-candidate-language", previousLanguage);
    vi.unstubAllGlobals();
  }
});
