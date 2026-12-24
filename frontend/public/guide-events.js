// Only send the predefined action, never contact details or URL parameters.
const actions = new Set();
document.addEventListener("click", event => {
  const link = event.target.closest("a");
  if (!link) return;
  const action = link.protocol === "tel:" ? "call_click" :
    link.hostname === "wa.me" ? "whatsapp_click" :
    link.hash === "#manpower-request" ? "guide_request" : null;
  if (!action || actions.has(action)) return;
  actions.add(action);
  fetch("/api/journey", {method:"POST", headers:{"Content-Type":"application/json"},
    credentials:"omit", referrerPolicy:"no-referrer", keepalive:true,
    body:JSON.stringify({event:action})}).catch(() => {});
});
