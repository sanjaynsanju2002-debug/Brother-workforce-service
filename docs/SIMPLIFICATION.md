# Simplification rollout

## Branch checkpoint for PR #104

The December 24, 9 AM IST target covers the eight remaining phases. The table tracks code delivered and verification separately. The changes do not modify production until released.

| Phase | Implemented | Verification still needed |
| --- | --- | --- |
| 1 | Shorter desktop navigation, two main calls to action, direct access to forms and expandable company information. | Device and language checks with actual users. |
| 2 | Four core worker fields, optional CV and education, phone-only employer enquiries, persistent filters, direct application and status lookup. Closed jobs rank alternatives using listing context when available. | Mail delivery from staging. |
| 3 | Permission-aware navigation, pinned shortcuts, daily overview, owner record search by name, ID or mobile. | Confirm production role assignments after release. |
| 4 | Linked company profiles, stage counts, enquiry-to-requirement and job drafts. Staff choose the correct company before saving. Contact details stay out of job descriptions. | Check representative contracts in staging. |
| 5 | Linked assignments, hiring history, document status, attendance, pay and advances. Client review opens with the selected company and month. | Compare historical assignments against the authoritative data source. |
| 6 | Monthly payroll and salary balances, outstanding filter and warnings about stale or manual attendance references. Existing approval and lock rules apply. | Reconcile a real closed period in a restored environment. |
| 7 | Company-specific billing and receipts, duplicate billing warnings, due dates and links into existing locked-attendance drafts. Rates, approvals and issuance remain explicit. | Reconcile contract rates, invoice totals and payments in staging. |
| 8 | Profit sorting, monthly comparisons, opening balances and voided payment handling. | Check reports against actual accounting exports. |
| 9 | Cheri links to registration, applications, status, staffing and contact in both languages. Arna answers seven preset owner questions from reports. | Confirm business responses against the restored records. |
| 10 | On-demand dashboard modules, regression tests, role isolation and recovery comparison tooling. | Production identity, snapshot, isolated recovery and release remain open. |

## Read-only recovery checks

Render logged eight verified automatic business backups dated December 17–24, 2026. The live readiness endpoint returned ready. Neither establishes the authoritative Atlas cluster, the completeness of stored files or a successful recovery. The portable export excludes credentials, employee self-service access, payslip releases, attendance PINs, sessions, email credentials, analytics and hosting configuration.

Run the recovery comparison only from a private environment with existing BWS storage settings and read access to the live database and an independently restored copy. Set the expected host and database independently of the live connection string. Supply a separate recovery URI and database through private environment settings. See the variables in [the verification script](../backend/scripts/verify_recovery.py).

From the backend folder run `python -m scripts.verify_recovery YYYY-MM-DD` for the recovery date. This reads the encrypted archive, validates its checksum and file coverage, compares its records to the isolated recovery and streams the same exportable live records and attachments to detect missing, added or edited content, even when record counts match. It never creates a restore or updates records. A successful comparison covers the portable archive only. Check a full provider snapshot and excluded data independently. Resolve any later legitimate changes by comparing the snapshot timestamp with the change history.

## Data and release checks

No migration, bulk update, restore, payment instruction or change to wage or tax formulas is included. The status endpoint uses the existing public request budget and returns only a coarse label. The job filters use session storage. Email remains validated when provided. Deploy the compatible API before or alongside the public form.

Render showed the website at `2a234a0` and attendance at `ebc2419` during review. Recheck both before deploying. Follow [the earlier release notes](WEBSITE_RELEASE.md) to resolve the recorded discrepancy between live and database totals. Verify the active database, owner access and backup coverage for both records and files. Restore into a separate test environment and compare record counts, attachment retrieval, attendance approvals, monthly payroll, invoice balances and payments. Keep credentials and personal data out of logs.

Exercise operator, finance, recruiter, client and owner accounts in staging. Check that restricted modules stay inaccessible and draft changes still prompt before navigation. Use test data for submissions. Verify deep links, status lookup, email acknowledgements and failed upload retries. On a regression, revert the affected service to its previously verified build. Preserve records created since rollout. A build rollback does not reverse database writes.

## Overnight verification notes

Dashboard shortcuts prompt before discarding changed recruitment and staffing forms and prevent leaving during a save. The owner’s outstanding invoice list now uses the same all-month invoice balances as the overview, including opening receipts and excluding voids. Monthly checks flag discrepancies without editing payroll, invoices or receipts.

The recovery comparison reports only collection names. Changes after a snapshot can be legitimate. Reconcile each difference against dated activity before release. A successful application readiness response and automatic backup readback cannot establish cluster identity or prove that a restore is usable.


## December 24, 6 AM IST checkpoint

- Directory paging reached 25 same-name workers across three pages without repeating IDs. Browser checks covered forward and back navigation at 375 and 1440 pixels.
- Monthly views keep balances per invoice and employee. Review credits, excess wage payments and payments without an employee link separately. These views do not write transactions.
- Arna separates expired documents, documents expiring today and upcoming expiries from unrelated follow-ups.
- An isolated test restored a synthetic archive into an empty test store, compared the restored records and file bytes, and repeated the restore with zero new records. The test used synthetic data throughout.

All eight remaining phases have changes in the branch. A phase with tested code still needs the checks in the last column above. No live deployment is authorised until the production source, attachment coverage and isolated recovery checks pass.

## Attachment checks before release

The owner download and restore preview report missing résumés, client logos and document files. Preview recounts files from archive contents, including older backups. Automatic backup keeps partial copies and logs a warning with counts. A successful storage readback only confirms the uploaded archive bytes. Review the dated copy before using it for recovery.

A logo displayed on the home page can come from a bundled fallback after the upload endpoint returns 404. Check the original logo endpoint and archived bytes separately. Preserve any available legacy upload directories. Keep the isolated restore disconnected from production storage writes, including deletes.

## Isolated portable recovery

Run from backend in a fresh process with the five R2 and backup settings. Use a disposable MongoDB instance with networking disabled, a private socket directory (0700), and no production mounts. Run
`python -m scripts.isolated_restore 2026-12-24 /private/socket/mongodb-27017.sock /private/repaired.bwsbak`.
Keep the encrypted output outside Git. A new database is generated per invocation. Dispose of the isolated server and its data after verification.

The empty-target import preserves archived periods exactly. The normal additive import uses attendance guards that can create empty periods when inserting older registers. Never delete production periods to compensate. The drill compares the unmodified source first, then supplements missing logos with the supplied PR 17 assets for the two uniquely named clients. These are replacements, not proof of the original upload bytes. The drill checks logo retrieval, attachment coverage, encrypted re-export, retry and disk readback.

The separate encrypted copy uses the existing BWS key and associated data `isolated/2026-12-24` for this date. In a private backend process use `lib.automatic_backups.decrypt(path.read_bytes(), backup_key(), "isolated/2026-12-24")` followed by `routers.backups.read_archive` and `scripts.verify_recovery.check_manifest`. Do not overwrite the dated R2 object. Compare the original archive against Atlas before accounting for the two additions. A portable restore does not cover credentials or other excluded data.

## Local API and recovery checks

From backend, run `python -m scripts.stage_checks /private/socket/mongodb-27017.sock` in a clean environment with the backend dependencies and a disposable, network-isolated MongoDB server. Use a private socket directory (0700). The script creates a new database with synthetic accounts, uses the in-process API without scheduler startup, and leaves the database for inspection until the disposable server is removed. Run with assertions enabled.

The January 2025 fixture starts one daily worker on the last day of the month. One approved day at ₹500 with no deductions yields ₹500 payable. Checks cover the lock before and after client approval, a stale verification, stale financial references, a locked register, payroll after unlocking, separate company assignments and revocation of an active client session. The client verifier is created after more than 201 other client accounts.

The local recovery drill used the repaired December 24 archive (516 records) and one synthetic document each for report deliveries, reminder devices, employee portal access, visits, invoice counters and journey events. A local encrypted dump restored into a separate empty database matched 522 documents, 52 collections and 160 indexes. Both invoice totals, payment statuses and payroll totals reconciled after restoration. The source contained no closed attendance month. Production-only documents, authentication settings, historical closed payroll and hosted staging still need independent verification before release.

## Checking records outside the portable archive

Under Operations & recovery, the owner can select **Check live counts** to read six collection totals on demand. Each count is read separately, so active writes can change totals during a check. The endpoint returns a timestamp and counts only. A failed count should prompt a retry. A missing value is shown as unavailable, never as zero.

For the December 24 Atlas review, all 88 report delivery records had sent status, a positive recipient count, a sending timestamp and a matching client. Both reminder devices had distinct token hashes, unexpired registrations and matching assignments. The one employee access record matched the assignment and company. The single counter was a positive integer. All 923 visits had distinct visit IDs, string paths and date timestamps. All 167 journey events used recognized event names and date timestamps.

These are read-only data checks. Delivery status does not prove inbox receipt. Before release, verify a full production snapshot in a separate environment, including excluded fields and credentials. Keep restored notification jobs disabled. Compare counts at the snapshot time and confirm that invoice numbering continues correctly without issuing a live invoice.

## Six-collection supplement

The encrypted file BWS-six-collections.bwsbak belongs outside Git. It contains operational and access data. Restrict access and retain the existing BWS_BACKUP_KEY separately. The file contains BSON encrypted with the application's authenticated BWSBAK1 format and associated data bws-six-v1. It is separate from the business ZIP and must never be uploaded to the website's ZIP restore form.

In a clean backend environment with backend dependencies and the existing backup key, run
`python -m scripts.restore_six /private/BWS-six-collections.bwsbak /private/socket/mongodb-27017.sock`.
Use an empty disposable MongoDB 8 instance with no network access, a private socket directory (0700), memory-backed storage and the mongod option `--setParameter ttlMonitorEnabled=false`. Keep application workers and outbound notifications disabled. The verifier creates a fresh randomly named database and compares each restored document in ID order, including BSON type and field order. Dispose of the instance and its memory-backed storage after checking the results.

The December 24 supplement contained 1,182 documents. A second Atlas read matched each document. The connector exposed index names and keys. Unique and expiry options were taken from backend/lib/db.py. The drill verified 14 indexes locally. Separate reads do not provide point-in-time snapshot semantics. Do not enable old device access, replay deliveries or reset a live invoice counter from this copy.
