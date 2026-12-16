package in.brothersworkforcesolutions.attendance;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class ReminderReceiver extends BroadcastReceiver {
    private static final String PREFS = "attendance_reminders";
    private static final String ALARM = "in.brothersworkforcesolutions.attendance.DAILY_REMINDER";
    private static final String CHANNEL = "daily_attendance";
    static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static String indiaDate() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("Asia/Kolkata"));
        return format.format(new Date());
    }
    static void schedule(Context context) {
        SharedPreferences p = prefs(context);
        AlarmManager manager = (AlarmManager)context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent operation = PendingIntent.getBroadcast(context, 1,
            new Intent(context, ReminderReceiver.class).setAction(ALARM),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.cancel(operation);
        if (!p.getBoolean("enabled", false)) return;
        Calendar next = Calendar.getInstance(TimeZone.getTimeZone("Asia/Kolkata"));
        next.set(Calendar.HOUR_OF_DAY, p.getInt("hour", 20));
        next.set(Calendar.MINUTE, p.getInt("minute", 0));
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DATE, 1);
        // Deliberately inexact to avoid special exact-alarm privileges and battery drain.
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), operation);
    }
    static void updateAccount(Context context, String key, boolean marked, String day) {
        SharedPreferences p = prefs(context);
        SharedPreferences.Editor edit = p.edit();
        if (!key.equals(p.getString("account", ""))) edit.remove("marked_day");
        edit.putString("account", key);
        if (marked) edit.putString("marked_day", day);
        else if (day.equals(p.getString("marked_day", ""))) edit.remove("marked_day");
        if (!p.contains("enabled")) edit.putBoolean("enabled", true);
        edit.apply();
        schedule(context);
    }
    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Attendance reminders", NotificationManager.IMPORTANCE_DEFAULT));
        }
    }
    @Override public void onReceive(Context context, Intent intent) {
        SharedPreferences p = prefs(context);
        if (ALARM.equals(intent.getAction()) && p.getBoolean("enabled", false)
            && !indiaDate().equals(p.getString("marked_day", ""))
            && (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)) {
            createChannel(context);
            NotificationManager manager = (NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && (Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled())) {
                Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent launch = PendingIntent.getActivity(context, 2, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
                manager.notify(71, b.setSmallIcon(R.drawable.notification_icon)
                    .setContentTitle("BWS Attendance").setContentText("Please mark your attendance for today.")
                    .setContentIntent(launch).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build());
            }
        }
        schedule(context);
    }
}
