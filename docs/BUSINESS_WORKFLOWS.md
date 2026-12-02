# Business workflow rollout

## Release 1 — owner workflows

The first release connects existing records. It introduces no AI provider, outbound messaging, payments or new external user access.

- **Your day → Today’s work:** live actions use the current operations overview. Manual follow-ups have a due date, responsible-person label, notes, Open/Done state, revision checks and completion history. Only the owner sees or updates these records. Naming a responsible person does not provision a staff inbox, send messages or grant access. Resolve live actions in the original editor; completing a manual task does not hide or change the underlying financial/attendance record.
- **Finance → Monthly review:** six evidence sections cover attendance, payroll, invoices, receipts/payments, banking and financial reports. Confirm each section with findings or unresolved items. All confirmations reference a stable fingerprint of the inspected business records. Source changes make prior confirmations outdated. The current/future month cannot report the checklist completed. This is a review record, not a period lock, statutory certification, financial posting or automatic resolution of missing records. Banking source differences still require review in the existing reconciliation editor. All steps can be reviewed even with unresolved items: read the findings, not just the completion badge.
- **Finance → Quotations & terms:** reusable company pricing, quantities/units, charge percentages, validity, service dates, payment terms and approval references. Draft/Sent/Approved/Declined are internal records of actions handled separately. The module does not send quotations, prove client acceptance or create signed contracts. Existing Documents & Reminders remains the signed-document store. Changing approved terms in the editor returns the form to Draft. All pricing runs through the existing invoice calculator, including services-only billing. PDF export labels quantities and totals as estimates.
- **Prepare invoice draft:** allowed only for approved, unexpired quotations and service months overlapping the recorded contract dates. Copies company, rates and terms into the existing invoice editor with no number and no saved invoice. Review actual quantities, partial periods, tax/charge applicability and the service month before saving. No invoice, expense, payroll or payment is automatically created. The quote number and revision appear in the draft notes.
- **Arna:** welcome actions open Today’s work, Monthly review and Quotations. The floating assistant retains its guided attendance/payroll workflows.
- **Persistence:** the three new collections have indexes, are included in owner business backups and use revision checks. Staff roles retain their existing permissions. New task and quote changes are recorded in the existing activity history. Existing records have not been migrated.

## Next releases

| Area | Next deliverable | Before enabling |
| --- | --- | --- |
| Recruitment to joining | Required onboarding templates, readiness checks and explicit deployment handoff | Define required items per client/role; keep hiring decisions with authorised staff |
| Cash planning and collections | Dated expected receipts, planned salaries/expenses, shortfall forecast and reviewable reminder drafts | Agree timing assumptions; label forecasts separately from actual balances |
| Client portal | Company-scoped login, attendance acknowledgement, invoice downloads and queries | Implement identity, isolation tests and invitation/revocation; owner selects actual recipients |
| Employee self-service | Own payslips, leave requests, document submissions and discrepancy tickets | Reuse employee identity; verify assignment boundaries and approval routing |
| Background reliability | Durable scheduled tasks, delivery/retry history, automated backup retention and recovery drills | Select retention and hosting/storage destination; prove restore in an isolated environment |
| Stronger sign-in | MFA enrollment and recovery | Select supported identity method and complete private owner enrollment |

Portals must start with no external accounts or invitations. Reports and reminders must use durable jobs before claiming unattended reliability. Outbound delivery needs a configured destination and an approved messaging policy. No new paid service or infrastructure is selected by this release.
