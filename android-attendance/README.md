# BWS Attendance 2.7
Native Android employee attendance with employee ID and six-digit PIN. The signed-in dashboard header displays the authenticated employee name and assigned company on the upper right. Present, Absent, or Half-day; automatic row approval. No GPS. My Payslips uses the authenticated employee self-service API. Only the signed-in employee’s own released, fully paid slips are shown. The owner enables self-service and releases the reviewed register in Workforce → Employee services. The app asks Android where to save a PDF, then requests it again with the active session. It has no storage permission and keeps no private PDF cache. Previously saved copies remain under the employee’s control when access is withdrawn.

Website Admin / Attendance (Manage employee app access) and Company Workforce (Attendance app access in each employee row) includes company shift timings, working days, holidays, bulk assignments (up to seven days), off/leave and daily shift selection for eligible employees. Night shifts use the start date until the shift ends. For companies without enabled shift timings, employees can still select and record their shift; shift reminders require company timings. Employees can change a self-selected shift until attendance is submitted; an explicit manager roster or off/leave day remains locked.

Version 2.3 declares the network-state permission required by Android 14 job scheduling and treats reminder scheduling errors as non-fatal. The app registers a separate random read-only reminder credential, stored in app-private preferences. It cannot authenticate attendance submissions or access employee/admin dashboards. It expires after 90 days, is replaced on sign-in, and stops working when access/PIN changes. Sign-out clears it locally. The app asks for notification permission after login. Android JobScheduler performs best-effort network sync nominally every 15 minutes (not an exact guarantee). Notifications stop when the server reports attendance recorded; Android may delay or suppress sync when offline, force-stopped, or battery restricted. Manual reminders queue for the next sync (expire in two hours). This does not use Firebase/FCM. The server never auto-marks an employee absent. One active reminder device per employee.

## Employee updates

On the sign-in page or dashboard, tap **Check for app update**. A newer release must match the installed certificate. When asked, allow BWS Attendance to install the update and return to the app. Android shows a confirmation before installation. The app checks the BWS website URL, SHA-256, package name, version and signature. It downloads only on request and sends no employee credentials with the download.

The 2.6 pilot used a temporary certificate. Keep using it until BWS publishes the first permanent release. Before migrating, confirm the employee ID and PIN are available. Uninstall the pilot once, install the verified release, sign in and enable reminders. Subsequent releases must use the same private key. An Android update can restart the app and prompt for login. Attendance remains on the server.

## One-time signing setup for a new BWS identity

Use a trusted owner computer with JDK 17, Python 3.10+ and GitHub CLI authenticated to the BWS repository. Protect GitHub access with MFA and restrict workflow changes. If a company production key already exists, keep it and configure the existing keystore directly. Never create a replacement to fix a failed build.

1. On Windows, from the repository root, run `py android-attendance/setup_signing.py "E:\BWS-private\attendance.p12"` using the path to a private encrypted backup drive outside the repository. On Linux or macOS use `python3` and an appropriate private path. Never use a public or shared folder.
2. Generate a long random ASCII password in a password manager. Keep it separate from this encrypted backup. The helper checks the private key, displays the public certificate fingerprint and asks before saving the four GitHub Actions secrets and the public pin. For an interrupted setup, run the same command with `--resume` and the same backup. The helper rejects a different certificate.
3. Keep a second encrypted offline copy and verify it opens with `keytool -list -keystore <copy.p12>`. Compare the certificate SHA-256 without colons. Put only the lowercase 64-character public certificate fingerprint in the Render website setting `BWS_ANDROID_SIGNER_SHA256`. Keep private files and passwords out of Git, the website, issues and chat.

## Release procedure

1. Keep `in.brothersworkforcesolutions.attendance` and increase both Android versionCode and versionName on each update. The first permanent version uses code 9. Review the code on main.
2. Run **Build BWS Attendance Android APK** on main with **production_release** checked. The workflow tests a disposable signature and runs an Android 14 upgrade test. It signs the same aligned APK with the permanent certificate, checks the pinned fingerprint and creates the production artifact. Normal pushes produce no distributable pilot.
3. Check the signed artifact on a BWS phone. For an existing production release, install over that version without uninstalling. Verify reminders, attendance, employee access and My Payslips. Keep the working installation if the update fails.
4. Publish the versioned APK from the release artifact to `frontend/public/downloads/` and its public release.json as `frontend/public/downloads/bws-release.json` in the same reviewed change. Preserve older URLs. Verify the actual downloaded file against the release digest.
5. In **App releases**, use the five exact values from release.json and select **Publish trusted update**. Use the direct BWS HTTPS link. Android 2.7 rejects Drive links and redirected downloads. Confirm that the app-release endpoint returns this version. To fix an issue publish a higher version with the same key.

## Build and test

Use Android SDK Platform 35, Build Tools 35.0.0, Java 17 and zip. For emulator testing only run `BWS_CI_TEST_ONLY=1 bash android-attendance/build-apk.sh`. The CI upgrade test requires a fresh, disposable Android 14 emulator. It checks that an unrelated key cannot update BWS, that validation rejects incorrect metadata, and that a saved test preference survives the system update dialog. Do not run the emulator scripts on employee devices.
