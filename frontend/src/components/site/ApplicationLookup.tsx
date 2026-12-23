import { useState } from "react";
import { ApiError, apiPost } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const labels = {
  New: ["Application received", "ಅರ್ಜಿ ಸ್ವೀಕರಿಸಲಾಗಿದೆ"],
  Received: ["Application received", "ಅರ್ಜಿ ಸ್ವೀಕರಿಸಲಾಗಿದೆ"],
  Contacted: ["Contacted", "ಸಂಪರ್ಕಿಸಲಾಗಿದೆ"],
  Deployed: ["Deployed", "ಕೆಲಸಕ್ಕೆ ನಿಯೋಜಿಸಲಾಗಿದೆ"],
  Archived: ["Archived", "ಸಂಗ್ರಹಿಸಲಾಗಿದೆ"],
};

export default function ApplicationLookup({ kn }: { kn: boolean }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  return <details id="application-status" className="mt-4 scroll-mt-32 rounded-xl border bg-white p-4">
    <summary className="cursor-pointer font-semibold text-[#0F2444]">{kn ? "ಅರ್ಜಿಯ ಸ್ಥಿತಿ ಪರಿಶೀಲಿಸಿ" : "Check application status"}</summary>
    <form className="mt-4 grid gap-3 text-sm" onChange={() => setMessage("")} onSubmit={async event => {
      event.preventDefault();
      if (pending) return;
      const data = new FormData(event.currentTarget);
      setPending(true);
      setMessage("");
      try {
        const result = await apiPost<{ status: keyof typeof labels }>("/application-status", {
          reference: data.get("reference"), mobile: data.get("mobile"),
        });
        setMessage(labels[result.status][kn ? 1 : 0]);
      } catch (error) {
        const code = error instanceof ApiError ? error.status : 0;
        if (code === 429) setMessage(kn ? "15 ನಿಮಿಷಗಳ ನಂತರ ಪ್ರಯತ್ನಿಸಿ" : "Try again in 15 minutes.");
        else if ([404, 422].includes(code)) setMessage(kn ? "ಅರ್ಜಿ ಸಂಖ್ಯೆ ಮತ್ತು ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಪರಿಶೀಲಿಸಿ." : "Check your application reference and mobile number.");
        else setMessage(kn ? "ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ." : "Status unavailable. Please try again later.");
      } finally { setPending(false); }
    }}>
      <label>{kn ? "ಅರ್ಜಿ ಸಂಖ್ಯೆ" : "Application reference"}
        <Input required disabled={pending} name="reference" placeholder="BWS-12345678ABCD" maxLength={24} autoComplete="off" />
      </label>
      <label>{kn ? "ಮೊಬೈಲ್ ಸಂಖ್ಯೆ" : "Registered mobile number"}
        <Input required disabled={pending} name="mobile" type="tel" autoComplete="tel" maxLength={24} />
      </label>
      <Button disabled={pending} type="submit">{kn ? "ಪರಿಶೀಲಿಸಿ" : "Check status"}</Button>
      <p role="status">{message}</p>
    </form>
  </details>;
}
