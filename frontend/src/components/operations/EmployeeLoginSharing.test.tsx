// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { employeeLoginUrl } from "@/lib/employeeLogin";
import Navbar from "@/components/site/Navbar";
import EmployeeAccessManager from "./EmployeeAccessManager";
import AttendanceApp from "@/pages/AttendanceApp";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function mount(content: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<QueryClientProvider client={client}><MemoryRouter>{content}</MemoryRouter></QueryClientProvider>));
  return { host, cleanup() { act(() => root.unmount()); client.clear(); host.remove(); } };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("links the desktop and phone headers to employee sign-in in both languages", () => {
  for (const language of ["en", "kn"] as const) {
    const { host, cleanup } = mount(<Navbar language={language} />);
    try {
      const links = host.querySelectorAll<HTMLAnchorElement>('a[href="' + employeeLoginUrl + '"]');
      expect(links).toHaveLength(2);
      expect(links[0].closest(".hidden.md\\:block")).not.toBeNull();
      expect(links[1].classList.contains("md:hidden")).toBe(true);
      for (const link of links) expect(link.textContent).toBe(language === "en" ? "Employee Login" : "ಉದ್ಯೋಗಿ ಲಾಗಿನ್");
      expect(host.querySelector('a[href="/admin"]')).not.toBeNull();
    } finally { cleanup(); }
  }
});

it("offers the same public URL before selecting a company and handles blocked clipboard permissions", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Blocked"));
  const { host, cleanup } = mount(<EmployeeAccessManager />);
  try {
    const section = host.querySelector('[aria-label="Share employee login"]')!;
    const [open, share, download] = Array.from(section.querySelectorAll<HTMLAnchorElement>("a"));
    expect(open.href).toBe(employeeLoginUrl);
    expect(new URL(share.href).origin).toBe("https://wa.me");
    const message = new URL(share.href).searchParams.get("text")!;
    expect(message.endsWith(employeeLoginUrl)).toBe(true);
    expect(message).not.toMatch(/\d{6}|BWS-\d+/);
    expect(download.download).toBe("BWS-Attendance-QR.png");
    expect(section.querySelector("img")!.src).toBe(download.href);
    expect(download.pathname).toBe("/BWS-Attendance-QR.png");
    const copy = section.querySelector("button")!;
    await act(async () => copy.click());
    expect(write).toHaveBeenCalledWith(employeeLoginUrl);
    expect(section.textContent).toContain("link copied");
    await act(async () => copy.click());
    const field = section.querySelector("input")!;
    expect(field.value).toBe(employeeLoginUrl);
    expect(field.selectionEnd).toBe(employeeLoginUrl.length);
    expect(section.textContent).toContain("selected link");
  } finally { cleanup(); }
});

it("opens employee sign-in even when the owner view was last used", () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 401 })));
  localStorage.setItem("bws-attendance-portal", "owner");
  window.history.replaceState(null, "", "/" + new URL(employeeLoginUrl).search);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const { host, cleanup } = mount(<AttendanceApp />);
  try {
    expect(host.querySelector("#employee-id")).not.toBeNull();
    expect(host.querySelector("#employee-pin")).not.toBeNull();
    expect(localStorage.getItem("bws-attendance-portal")).toBe("owner");
    const owner = Array.from(host.querySelectorAll("button")).find(el => el.textContent?.includes("Owner dashboard"))!;
    act(() => owner.click());
    expect(window.location.search).toBe("");
    expect(host.querySelector("#employee-id")).toBeNull();
  } finally { cleanup(); }
});

it("shares only the permanent Android APK link, independently of company and login information", async () => {
  const link = "https://brothersworkforcesolutions.in/downloads/BWS_Attendance.apk";
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Denied"));
  const { host, cleanup } = mount(<EmployeeAccessManager initialCompanyId="private-company" initialAssignmentId="private-employee" />);
  try {
    const card = host.querySelector('[aria-label="Share Android APK"]')!;
    const whatsapp = new URL(card.querySelector<HTMLAnchorElement>("a")!.href);
    expect(whatsapp.origin).toBe("https://wa.me");
    expect(whatsapp.pathname).toBe("/");
    expect(Array.from(whatsapp.searchParams.keys())).toEqual(["text"]);
    const text = whatsapp.searchParams.get("text")!;
    expect(text).toContain("BWS Attendance for Android");
    expect(text.endsWith(link)).toBe(true);
    expect(text).not.toMatch(/private-|admin|\d{6}|BWS-\d+|portal=employee/);
    expect(card.querySelector<HTMLAnchorElement>("a[download]")!.href).toBe(link);
    expect(host.querySelector('[aria-label="Share employee login"]')).not.toBeNull();
    const copy = card.querySelector("button")!;
    await act(async () => copy.click());
    expect(write).toHaveBeenCalledWith(link);
    expect(card.textContent).toContain("APK link copied.");
    await act(async () => copy.click());
    const input = card.querySelector("input")!;
    expect(input.value).toBe(link);
    expect(input.selectionEnd).toBe(link.length);
    expect(card.textContent).toContain("selected link");
  } finally { cleanup(); }
});
