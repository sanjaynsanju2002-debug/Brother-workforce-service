# Website assistants

**Cheri** is the public website FAQ assistant. It answers from approved website facts in the visitor's browser. It has no access to admin records and sends no questions to an AI provider.

**Arna** is the owner's guided admin assistant, opened using the floating **Ask Arna** button at the bottom-right of any admin section or **Your day → Arna · Admin assistant**. Its chat-style panel matches Cheri’s navy header and orange launcher. It expands for attendance and payroll, supports a compact/expanded toggle, and can be minimised with its close control or Escape. Reopening keeps the selected company, month and unsaved work within the current dashboard session. Leaving the dashboard still checks for unsaved changes and running saves. No model, API key, AI subscription or external AI service is required. It offers one guided task at a time:

- **Record leave & attendance:** choose company/month, select dates, apply leave, prepare remaining unmarked staff as present, review and confirm saving. Payroll includes only explicitly approved days.
- **Prepare payroll:** choose company/month, import approved attendance, review covered dates/rates/deductions and the server-calculated totals, then confirm saving. Agency payroll updates the existing Expenses and Profit & Loss projections. It never initiates a salary payment.
- **Check this month:** read approved attendance totals, pending draft counts and saved payroll totals. Warn when saved payroll references older approved attendance revisions. Payroll with manual attendance is labelled accordingly.

Arna reuses the existing authenticated attendance and payroll editors and backend validation, including revision checks, rather than creating a second calculation or data store. Company/month are locked during a guided task. Changing tasks/periods or leaving the dashboard prompts before discarding edits and is blocked while requests are running. Switching dashboard sections leaves Arna mounted so its work remains available. Payroll history deletion is not exposed in guided mode. Existing staff permissions and normal editor behavior remain in place; Arna is initially owner-only.

This is a guided assistant, not a free-form language model. It does not interpret arbitrary instructions, operate autonomously, or send business records to an external AI provider. Future natural-language support needs a separately configured model and an explicit decision about hosting, cost and data handling.
