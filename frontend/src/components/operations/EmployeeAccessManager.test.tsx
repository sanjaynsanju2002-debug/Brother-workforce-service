// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import EmployeeAccessManager from "./EmployeeAccessManager";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("sets and disables an upcoming employee's PIN in Attendance Access", async () => {
  let enabled = false;
  const employee = { assignment_id: "worker-1", full_name: "Test Employee", employee_id: "BWS-TEST", role: "Operator", shift: "Morning", upcoming_start_date: "2099-12-24" };
  const fetchStub = vi.fn(async (path: string, request?: RequestInit) => {
    if (path.endsWith("/attendance-companies")) return Response.json([{ id: "company-1", name: "Test Company" }]);
    if (path.includes("/access/schedule/config")) return Response.json({ configured: false, config: { shifts: { General: {start:"09:00",end:"18:00"}, Morning: {start:"06:00",end:"14:00"}, Afternoon: {start:"14:00",end:"22:00"}, Night: {start:"22:00",end:"06:00"} }, workdays:[0,1,2,3,4],holidays:[],first_after_minutes:30,second_before_minutes:60,allow_self_select:true } });
    if (path.includes("/access/schedule/roster")) return Response.json([]);
    if (path.endsWith("/attendance/access?company_id=company-1")) return Response.json([{ ...employee, access_enabled: enabled }]);
    if (path.endsWith("/attendance/access/worker-1") && request?.method === "PUT") { enabled = true; return Response.json({ok:true}); }
    if (path.endsWith("/attendance/access/worker-1") && request?.method === "DELETE") { enabled = false; return Response.json({ok:true}); }
    return Response.json({}, {status:404});
  });
  vi.stubGlobal("fetch", fetchStub);
  vi.stubGlobal("confirm", vi.fn(() => true));
  const host=document.createElement("div"); document.body.append(host);
  const root=createRoot(host);
  const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const button=(label:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.trim()===label)!;
  const wait=async(check:()=>void)=>vi.waitFor(async()=>{await act(async()=>{});check();});
  try {
    await act(async()=>root.render(<QueryClientProvider client={qc}><EmployeeAccessManager/></QueryClientProvider>));
    expect(host.querySelector("a[target='_blank']")).toBeNull();
    expect(host.querySelector('[data-testid="attendance-access-manager"]')).not.toBeNull();
    expect(host.querySelector("select")).not.toBeNull();
    await wait(()=>expect(host.querySelector("select option[value='company-1']")).not.toBeNull());
    await act(async()=>{
      const select=host.querySelector("select")!;
      select.value="company-1"; select.dispatchEvent(new Event("change",{bubbles:true}));
    });
    await wait(()=>expect(button("Enable access")).toBeTruthy());
    expect(host.textContent).toContain("Starts 24/12/2099. App sign-in opens on this date.");
    expect(button("Enable access").disabled).toBe(true);
    await act(async()=>{
      const pin=host.querySelector<HTMLInputElement>("#access-pin-worker-1")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(pin,"246810");
      pin.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await act(async()=>button("Enable access").click());
    await wait(()=>expect(button("Reset PIN")).toBeTruthy());
    expect(fetchStub.mock.calls.some(([path,request])=>path.endsWith("/access/worker-1")&&request?.method==="PUT"&&request.body===JSON.stringify({pin:"246810"}))).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#access-pin-worker-1")?.value).toBe("");
    await act(async()=>button("Disable").click());
    await wait(()=>expect(button("Enable access")).toBeTruthy());
    expect(fetchStub.mock.calls.some(([path,request])=>path.endsWith("/access/worker-1")&&request?.method==="DELETE")).toBe(true);
    expect(host.querySelector("a[target='_blank']")).toBeNull();
    // Workforce row shortcuts open this same page for the chosen employee.
    await act(async()=>root.render(<QueryClientProvider client={qc}><EmployeeAccessManager key="shortcut" initialCompanyId="company-1" initialAssignmentId="worker-1"/></QueryClientProvider>));
    await wait(()=>expect(host.querySelector<HTMLInputElement>("#access-pin-worker-1")).not.toBeNull());
    expect(host.textContent).toContain("Starts 24/12/2099");
    expect(host.querySelector<HTMLSelectElement>("select")?.value).toBe("company-1");
    expect(button("Show all employees & shifts")).toBeTruthy();
    await act(async()=>button("Show all employees & shifts").click());
    await wait(()=>expect(button("Show all employees & shifts")).toBeUndefined());
    expect(host.querySelector("a[target='_blank']")).toBeNull();
  } finally {
    act(()=>root.unmount()); qc.clear(); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});
