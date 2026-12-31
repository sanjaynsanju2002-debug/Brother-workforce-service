package in.brothersworkforcesolutions.attendance;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import org.json.JSONObject;

import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;

/** Only updates the installed BWS package. No API credentials are sent with APK downloads. */
public final class AppUpdate extends BroadcastReceiver {
    private static final String ROOT = "https://brothersworkforcesolutions.in/downloads/";
    private static final String ACTION = "in.brothersworkforcesolutions.attendance.INSTALL_STATUS";
    static final int SETTINGS_REQUEST = 2701;
    private static final int LIMIT = 16 * 1024 * 1024;
    private static int flags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }
    private static long version(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }
    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder();
        for (byte b : bytes) result.append(String.format(Locale.US, "%02x", b & 255));
        return result.toString();
    }
    private static String signer(PackageInfo p) throws Exception {
        Signature[] signers = Build.VERSION.SDK_INT >= 28 ? p.signingInfo.getApkContentsSigners() : p.signatures;
        if (signers == null || signers.length != 1) throw new SecurityException();
        return hex(MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray()));
    }
    static PackageInfo installed(Context c) throws Exception {
        return c.getPackageManager().getPackageInfo(c.getPackageName(), flags());
    }
    static boolean available(Context c, JSONObject r) throws Exception {
        PackageInfo current = installed(c);
        if (r == null || r.getLong("version_code") <= version(current)) return false;
        if (!signer(current).equalsIgnoreCase(r.getString("signer_sha256"))
                || !r.getString("version_name").matches("[0-9]+([.][0-9]+){1,3}")
                || !r.getString("sha256").matches("[0-9a-fA-F]{64}")
                || !r.getString("download_url").matches(java.util.regex.Pattern.quote(ROOT) + "[A-Za-z0-9_-][A-Za-z0-9._-]*[.]apk"))
            throw new SecurityException();
        return true;
    }
    static boolean permitted(Context c) {
        return Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls();
    }
    static void permission(Activity a) {
        a.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + a.getPackageName())), SETTINGS_REQUEST);
    }
    private static void download(JSONObject r, File apk) throws Exception {
        HttpsURLConnection http = (HttpsURLConnection)new URL(r.getString("download_url")).openConnection();
        http.setConnectTimeout(12000);
        http.setReadTimeout(20000);
        http.setInstanceFollowRedirects(false);
        http.setUseCaches(false);
        try {
            if (http.getResponseCode() != 200 || http.getContentLength() > LIMIT) throw new IOException();
            try (InputStream in = http.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                byte[] block = new byte[16384];
                int total = 0, n;
                while ((n = in.read(block)) != -1) {
                    total += n;
                    if (total > LIMIT || Thread.currentThread().isInterrupted()) throw new IOException();
                    out.write(block, 0, n);
                }
            }
        } finally { http.disconnect(); }
    }
    static void verify(Context c, JSONObject r, File apk) throws Exception {
        if (!available(c, r) || apk.length() == 0 || apk.length() > LIMIT) throw new SecurityException();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(apk)) {
            byte[] b = new byte[16384];
            int n;
            while ((n = input.read(b)) != -1) digest.update(b, 0, n);
        }
        if (!hex(digest.digest()).equalsIgnoreCase(r.getString("sha256"))) throw new SecurityException();
        PackageInfo file = c.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), flags());
        if (file == null || !c.getPackageName().equals(file.packageName)
                || version(file) != r.getLong("version_code") || !r.getString("version_name").equals(file.versionName)
                || !signer(file).equals(signer(installed(c)))) throw new SecurityException();
    }
    static void install(Context c, JSONObject r) throws Exception {
        if (!permitted(c) || !available(c, r)) throw new SecurityException();
        File apk = File.createTempFile("bws-update-", ".apk", c.getCacheDir());
        try {
            download(r, apk);
            submit(c, r, apk);
        } finally { apk.delete(); }
    }
    private static void submit(Context c, JSONObject r, File apk) throws Exception {
        if (!permitted(c)) throw new SecurityException();
        verify(c, r, apk);
        PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(c.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31)
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int id = installer.createSession(params);
        boolean submitted = false;
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                byte[] b = new byte[16384];
                int n;
                while ((n = in.read(b)) != -1) out.write(b, 0, n);
                session.fsync(out);
            }
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            Intent result = new Intent(c, AppUpdate.class).setAction(ACTION);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            session.commit(PendingIntent.getBroadcast(c, id, result, flags).getIntentSender());
            submitted = true;
        } finally { if (!submitted) installer.abandonSession(id); }
    }
    @Override public void onReceive(Context c, Intent result) {
        if (!ACTION.equals(result.getAction())) return;
        int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent prompt = result.getParcelableExtra(Intent.EXTRA_INTENT);
            if (prompt != null) {
                try { c.startActivity(prompt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return; }
                catch (RuntimeException ignored) { }
            }
        }
        String msg = status == PackageInstaller.STATUS_SUCCESS ? "BWS Attendance updated."
                : status == PackageInstaller.STATUS_FAILURE_ABORTED ? "Update cancelled."
                : "Update could not finish. Keep your installed app and contact BWS.";
        Toast.makeText(c, msg, Toast.LENGTH_LONG).show();
    }
}
