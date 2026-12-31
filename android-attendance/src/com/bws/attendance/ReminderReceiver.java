package in.brothersworkforcesolutions.attendance;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.app.NotificationManager;
import android.util.Log;

public class ReminderReceiver extends BroadcastReceiver {
    private static final int JOB = 7131;
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("attendance_reminders",Context.MODE_PRIVATE); }
    // Notifications are optional: platform scheduler errors must not crash attendance.
    static boolean schedule(Context c) {
        try {
            AlarmManager alarms=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
            PendingIntent old=PendingIntent.getBroadcast(c,1,new Intent(c,ReminderReceiver.class)
                    .setAction("in.brothersworkforcesolutions.attendance.DAILY_REMINDER"),
                    PendingIntent.FLAG_NO_CREATE|PendingIntent.FLAG_IMMUTABLE);
            if(old!=null){if(alarms!=null)alarms.cancel(old);old.cancel();}
            JobScheduler jobs=(JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if(jobs==null)return false;
            if(!prefs(c).getBoolean("enabled",true)||prefs(c).getString("device_token","").isEmpty()){
                jobs.cancel(JOB);jobs.cancel(JOB+1);return true;
            }
            if(hasJob(jobs))return true;
            return jobs.schedule(new JobInfo.Builder(JOB,new ComponentName(c,ReminderJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15*60*1000L)
                    .setPersisted(true).build())==JobScheduler.RESULT_SUCCESS;
        } catch(RuntimeException e) {
            Log.w("BWSAttendance","Reminder scheduling unavailable",e);
            return false;
        }
    }
    private static boolean hasJob(JobScheduler jobs) {
        for(JobInfo j:jobs.getAllPendingJobs())if(j.getId()==JOB)return true;
        return false;
    }
    static boolean isScheduled(Context c) {
        try {
            JobScheduler jobs=(JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            return jobs!=null&&hasJob(jobs);
        }catch(RuntimeException e){return false;}
    }
    static void immediate(Context c) { schedule(c); }
    static void register(Context c,String token) {
        prefs(c).edit().putString("device_token",token).remove("seen_event").remove("seen_manual").remove("schedule_key").apply();
        immediate(c);
    }
    static void clear(Context c) {
        prefs(c).edit().remove("device_token").remove("seen_event").remove("seen_manual").remove("schedule_key").apply();
        cancelNotification(c);schedule(c);
    }
    static void cancelNotification(Context c) {
        NotificationManager manager=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        try{if(manager!=null)manager.cancel(71);}catch(RuntimeException e){Log.w("BWSAttendance","Unable to clear reminder",e);}
    }
    static void createChannel(Context c){try{ReminderJob.createChannel(c);}catch(RuntimeException e){Log.w("BWSAttendance","Unable to create reminder channel",e);}}
    @Override public void onReceive(Context c, Intent i){schedule(c);UpdateJob.schedule(c);}
}
