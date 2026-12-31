import { useRef, useState } from "react";
import { Copy, Download, MessageCircle, Smartphone } from "lucide-react";

const apkUrl = "https://brothersworkforcesolutions.in/downloads/BWS_Attendance.apk";
const message = [
  "BWS Attendance for Android",
  "Download the latest app from Brothers Workforce Solutions, then sign in with your employee ID and six-digit PIN. Keep your PIN private.",
  apkUrl,
].join("\n\n");
const shareUrl = "https://wa.me/?text=" + encodeURIComponent(message);
const action = "bws-btn-soft-lift inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center text-sm font-semibold";

export default function AndroidAppSharing() {
  const input = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(apkUrl);
      setFeedback("APK link copied.");
    } catch {
      input.current?.focus();
      input.current?.select();
      setFeedback("Use Copy on the selected link, or press Ctrl+C or ⌘C.");
    }
  }

  return <section aria-label="Share Android APK" className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
    <h3 className="flex items-center gap-2 font-semibold text-[#0F2444]">
      <Smartphone className="size-5 shrink-0 text-[#C2410C]" aria-hidden="true" />
      BWS Attendance for Android
    </h3>
    <p className="mt-1 text-sm text-slate-600">Share this link with employees at any company. It downloads the latest approved APK.</p>
    <input ref={input} aria-label="Latest Android APK download link" value={apkUrl} readOnly
      onFocus={event => event.currentTarget.select()}
      className="mt-3 min-h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700" />
    <div className="mt-3 grid gap-2 lg:grid-cols-[1.4fr_1fr_1fr]">
      <a href={shareUrl} referrerPolicy="no-referrer" className={action + " border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800"}>
        <MessageCircle className="size-4 shrink-0" aria-hidden="true" />Share APK via WhatsApp
      </a>
      <button type="button" onClick={() => void copy()} className={action + " border-slate-300 text-[#0F2444] hover:bg-slate-50"}>
        <Copy className="size-4 shrink-0" aria-hidden="true" />Copy APK Link
      </button>
      <a href={apkUrl} download referrerPolicy="no-referrer" className={action + " border-slate-300 text-[#0F2444] hover:bg-slate-50"}>
        <Download className="size-4 shrink-0" aria-hidden="true" />Download APK
      </a>
    </div>
    <p role="status" className="mt-2 text-sm text-slate-700 empty:hidden">{feedback}</p>
  </section>;
}
