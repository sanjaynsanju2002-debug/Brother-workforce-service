# BWS Attendance — Android
Native Android employee attendance application. No location permission, no salary information and no owner/admin login. No webview.

- Employee ID and a six-digit PIN managed by the existing Company Workforce admin.
- Present, Absent or Half-day, one final submission per India calendar day. Request correction from the admin.
- Server-side row-specific automatic approval; the entire company sheet only auto-approves when every row has a direct approved entry. Legacy browser punches still require manager approval. Admin can reopen a completed sheet to correct records.
- Notifications are local, at a user-selected India time (default 20:00). Shift changes can be handled by changing the time. Android may delay alarms. A reminder is suppressed if this phone has seen a completed record for today, but a status entered from another phone or by the admin will only be known after refresh. Reminders require Android notification permission. No background credential storage or server polling.
- Uses HTTPS, Android network certificate validation, in-memory session tokens and existing server authentication. No offline submissions, GPS or payroll data.

## Build
Install Android SDK Platform 35 and Build Tools 35.0.0, Java 17+, zip, and set ANDROID_HOME. Run:
```sh
bash android-attendance/build-apk.sh
```
The verified APK is at `android-attendance/build/BWS_Attendance.apk`. The GitHub Actions workflow builds the pilot APK and publishes an artifact. Pilot builds use a locally generated signing key, so a new CI build may not update a previously installed build. For long-term distribution, use one securely backed up company-owned signing key outside Git, supplied via BWS_KEYSTORE, BWS_KEY_ALIAS, BWS_STORE_PASSWORD and BWS_KEY_PASSWORD. Never commit signing credentials. Android 6 or later supported; notification permission needed on Android 13+.

Complete real-device testing with a dedicated test employee before distribution. The API endpoint /api/employee-attendance/mark-status must be deployed on the website. The APK does not fabricate success if the API is unavailable.
