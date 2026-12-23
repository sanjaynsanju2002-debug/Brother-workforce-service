# Simplification rollout

## What changed

| Phase | Changes on this branch | Remaining work |
| --- | --- | --- |
| 1 | Jobs and forms come first. Company content expands from one heading. Desktop menus are shorter. Existing anchor links and mobile links remain. | Validate the main paths with Kannada and English speakers on phones. |
| 2 | Four core registration fields plus consent. Optional education, skills and CV. Phone-only employer enquiries. Additional job filters and closed-job alternatives. Status lookup requires the receipt reference and mobile. | Verify delivery with the configured mail provider. Closed openings show current alternatives without matching to an unavailable description. |
| 3 | Search permitted dashboard sections. Daily work includes the business overview and attendance count. | Cross-record search and custom shortcuts. |
| 4 | Recruitment stage totals link to filtered records. Related modules link to existing deployment and staffing workflows. | Unified company profile and enquiry-to-job drafts. |
| 5 | Employee and company search, attendance shortcuts and unmarked count. | Consolidated employee history and end-to-end client verification with test accounts. |
| 6 | Attendance, payroll and payments link together. Filter outstanding salaries. | Validate pay-cycle handoffs against historical examples before automating any further transitions. |
| 7 | Outstanding invoices show due or overdue dates. Quotation and billing links preserve existing approval steps. | Reconcile a full contract month in staging before extending automated billing. |
| 8 | Company results sort by profit. Related reports are accessible together. | Reconcile against accounting exports. |
| 9 | Cheri links to actions in both languages. Arna loads on first use and stays mounted when minimised. | Extend Arna's business questions beyond existing guided tasks. |
| 10 | Regression checks, on-demand modules and larger stationary form targets. | Staging, backup verification and live release checks below. |

## Data and release checks

No migration, bulk update, restore, payment instruction or change to wage or tax formulas is included. The status endpoint uses the existing public request budget and returns only a coarse label. The job filters use session storage. Email remains validated when provided. Deploy the compatible API before or alongside the public form.

Render showed the website at `2a234a0` and attendance at `ebc2419` during review. Recheck both before deploying. Follow [the earlier release notes](WEBSITE_RELEASE.md) to resolve the recorded discrepancy between live and database totals. Verify the active database, owner access and backup coverage for both records and files. Restore into a separate test environment and compare record counts, attachment retrieval, attendance approvals, monthly payroll, invoice balances and payments. Keep credentials and personal data out of logs.

Exercise operator, finance, recruiter, client and owner accounts in staging. Check that restricted modules stay inaccessible and draft changes still prompt before navigation. Use test data for submissions. Verify deep links, status lookup, email acknowledgements and failed upload retries. On a regression, revert the affected service to its previously verified build. Preserve records created since rollout. A build rollback does not reverse database writes.
