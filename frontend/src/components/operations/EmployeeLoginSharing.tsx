import { useRef, useState } from "react";
import { Copy, Download, LogIn, MessageCircle } from "lucide-react";
import { employeeLoginUrl } from "@/lib/employeeLogin";

const qr = "/BWS-Attendance-QR.png";
const message = "Open BWS Attendance and sign in with your employee ID and six-digit PIN. Keep your PIN private.\n" + employeeLoginUrl;
const whatsapp = "https://wa.me/?text=" + encodeURIComponent(message);
const action = "bws-btn-soft-lift inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center text-sm font-semibold";

export default function EmployeeLoginSharing() {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");

  async function copyLoginLink() {
    try {
      await navigator.clipboard.writeText(employeeLoginUrl);
      setStatus("Employee login link copied.");
    } catch {
      input.current?.focus();
      input.current?.select();
      setStatus("Use Copy on the selected link, or press Ctrl+C or ⌘C.");
    }
  }

  return <section aria-label="Share employee login" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="grid min-w-0 items-center gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
      <div className="min-w-0">
        <h3 className="font-semibold text-[#0F2444]">Employee login link</h3>
        <p className="mt-1 text-sm text-slate-600">Use this link or QR code for every company. Give each employee their PIN privately.</p>
        <input ref={input} aria-label="Employee login link" value={employeeLoginUrl} readOnly onFocus={e => e.currentTarget.select()}
          className="mt-3 min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700" />
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          <a href={employeeLoginUrl} referrerPolicy="no-referrer" className={action + " border-[#0F2444] bg-[#0F2444] text-white hover:bg-[#18395e]"}>
            <LogIn className="size-4 shrink-0" aria-hidden="true" />Open Attendance Web App
          </a>
          <button type="button" onClick={() => void copyLoginLink()} className={action + " border-slate-300 text-[#0F2444] hover:bg-slate-50"}>
            <Copy className="size-4 shrink-0" aria-hidden="true" />Copy Employee Login Link
          </button>
          <a href={whatsapp} referrerPolicy="no-referrer" className={action + " border-emerald-700 text-emerald-800 hover:bg-emerald-50"}>
            <MessageCircle className="size-4 shrink-0" aria-hidden="true" />Share via WhatsApp
          </a>
          <a href={qr} download="BWS-Attendance-QR.png" className={action + " border-slate-300 text-[#0F2444] hover:bg-slate-50"}>
            <Download className="size-4 shrink-0" aria-hidden="true" />Download Attendance QR Code
          </a>
        </div>
        <p role="status" className="mt-2 text-sm text-slate-700 empty:hidden">{status}</p>
      </div>
      <figure className="justify-self-center text-center">
        <img src={qr} alt="Scan for BWS employee login" width="147" height="147" className="mx-auto rounded-lg border border-slate-200" />
        <figcaption className="mt-1 text-xs text-slate-600">Scan to sign in</figcaption>
      </figure>
    </div>
  </section>;
}
