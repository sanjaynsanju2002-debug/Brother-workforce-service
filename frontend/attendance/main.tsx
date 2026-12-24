import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import AttendanceApp from "@/pages/AttendanceApp";
import { queryClient } from "@/lib/queryClient";
import "@/index.css";

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      await registration?.update();
    } catch {
      // Offline or restricted browsers can still use the loaded attendance page.
      console.warn("Attendance app update unavailable. Retrying on next load.");
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AttendanceApp />
      <Toaster position="top-right" richColors />
    </QueryClientProvider>
  </StrictMode>,
);
