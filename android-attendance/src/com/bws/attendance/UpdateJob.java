package in.brothersworkforcesolutions.attendance;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONObject;

/** Public release checks are independent of employee credentials and shift reminders. */
public final class UpdateJob extends JobService {
    private static final String CHANNEL = "bws_app_updates";
    static final String OPEN = "in.brothersworkforcesolutions.attendance.REVIEW_UPDATE";
    private static final int JOB = 7135, ALERT = 75;
    private volatile boolean stopped;

    static void schedule(Context context) {
        try {
            JobScheduler jobs = context.getSystemService(JobScheduler.class);
            if (jobs == null) return;
            for (JobInfo job : jobs.getAllPendingJobs()) if (job.getId() == JOB) return;
            jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, UpdateJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(60 * 60 * 1000L)
                    .setPersisted(true).build());
        } catch (RuntimeException ignored) { }
    }
    static SharedPreferences state(Context c) { return c.getSharedPreferences(CHANNEL, MODE_PRIVATE); }
    static boolean deferred(Context c, long code) {
        SharedPreferences p = state(c);
        long delta = System.currentTimeMillis() - p.getLong("laterAt", 0);
        return p.getLong("laterCode", -1) == code && delta >= 0 && delta < 24*60*60*1000L;
    }
    static void later(Context c, long code) {
        state(c).edit().putLong("laterCode", code).putLong("laterAt", System.currentTimeMillis()).apply();
    }
    static void reviewed(Context c, long code) {
        state(c).edit().putLong("alerted", code).apply();
        try { c.getSystemService(NotificationManager.class).cancel(ALERT); } catch (RuntimeException ignored) { }
    }
    @Override public boolean onStartJob(JobParameters parameters) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        stopped = false;
        new Thread(() -> {
            try {
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm == null || (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled())) return;
                JSONObject r = MainActivity.call("GET", "/app-release", null, null).optJSONObject("release");
                if (stopped || !AppUpdate.available(this, r)) return;
                long code = r.getLong("version_code");
                if (state(this).getLong("alerted", -1) >= code || deferred(this, code)) return;
                if (Build.VERSION.SDK_INT >= 26)
                    nm.createNotificationChannel(new NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT));
                Intent open = new Intent(this, MainActivity.class).setAction(OPEN)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent action = PendingIntent.getActivity(this, ALERT, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
                if (stopped) return;
                nm.notify(ALERT, builder.setContentTitle("BWS Attendance update available")
                        .setSmallIcon(R.drawable.notification_icon).setAutoCancel(true)
                        .setContentText("Tap to review version " + r.getString("version_name") + ".")
                        .setContentIntent(action).build());
                state(this).edit().putLong("alerted", code).apply();
            } catch (Exception ignored) { }
            finally { if (!stopped) jobFinished(parameters, false); }
        }, "bws-release-check").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters parameters) { stopped = true; return false; }
}
