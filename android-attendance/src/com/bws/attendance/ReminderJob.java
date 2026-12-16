package in.brothersworkforcesolutions.attendance;

import android.Manifest;
import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

public class ReminderJob extends JobService {
    private static final String CHANNEL="daily_attendance";
    private volatile boolean stopped;
    static void createChannel(Context c){
        if(Build.VERSION.SDK_INT>=26){
            NotificationManager nm=c.getSystemService(NotificationManager.class);
            if(nm!=null)nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Attendance reminders",NotificationManager.IMPORTANCE_DEFAULT));
        }
    }
    @Override public boolean onStartJob(JobParameters params){
        stopped=false;
        final SharedPreferences p=ReminderReceiver.prefs(this);
        final String token=p.getString("device_token","");
        if(token.isEmpty()||!p.getBoolean("enabled",true))return false;
        new Thread(()->{
            HttpsURLConnection connection=null;
            try{
                connection=(HttpsURLConnection)new URL("https://brothersworkforcesolutions.in/api/employee-attendance/reminders").openConnection();
                connection.setConnectTimeout(12000);connection.setReadTimeout(12000);connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("Authorization","Bearer "+token);
                connection.setRequestProperty("Accept","application/json");connection.setUseCaches(false);
                int code=connection.getResponseCode();
                if(stopped||!token.equals(p.getString("device_token","")))return;
                if(code==401){ReminderReceiver.clear(this);return;}
                if(code!=200)return;
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                try(InputStream stream=connection.getInputStream()){byte[] b=new byte[2048];int n;while((n=stream.read(b))!=-1){bytes.write(b,0,n);if(bytes.size()>65536)throw new IOException("Oversized response");}}
                JSONObject response=new JSONObject(bytes.toString("UTF-8"));
                synchronized(ReminderJob.class){
                    if(stopped||!token.equals(p.getString("device_token",""))||!p.getBoolean("enabled",true))return;
                    JSONObject schedule=response.optJSONObject("schedule");
                    if(schedule==null)return;
                    String date=schedule.optString("attendance_date"), duty=schedule.optString("duty");
                    String fingerprint=date+"|"+duty+"|"+schedule.optString("start")+"|"+schedule.optString("end");
                    String previous=p.getString("schedule_key","");
                    p.edit().putString("schedule_key",fingerprint).apply();
                    if(!response.optBoolean("pending")){ReminderReceiver.cancelNotification(this);return;}
                    JSONObject automatic=response.optJSONObject("event"), manual=response.optJSONObject("manual");
                    JSONObject event=null; String seenKey="seen_event";
                    if(manual!=null&&!manual.optString("id").equals(p.getString("seen_manual",""))){event=manual;seenKey="seen_manual";}
                    else if(automatic!=null&&!automatic.optString("id").equals(p.getString("seen_event","")))event=automatic;
                    if(event!=null){
                        if(notifyEmployee(event.optString("message")))p.edit().putString(seenKey,event.optString("id")).apply();
                    }else if(!previous.isEmpty()&&previous.startsWith(date+"|")&&!previous.equals(fingerprint)){
                        notifyEmployee("Your scheduled shift changed. Open BWS Attendance to review it.");
                    }
                }
            }catch(Exception ignored){}finally{
                if(connection!=null)connection.disconnect();
                if(!stopped)jobFinished(params,false);
            }
        },"bws-reminder-sync").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){stopped=true;return false;}
    private boolean notifyEmployee(String message){
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return false;
        NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if(nm==null||(Build.VERSION.SDK_INT>=24&&!nm.areNotificationsEnabled()))return false;
        createChannel(this);
        Intent open=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent action=PendingIntent.getActivity(this,2,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
        nm.notify(71,b.setSmallIcon(R.drawable.notification_icon).setContentTitle("BWS Attendance")
          .setContentText(message).setStyle(new Notification.BigTextStyle().bigText(message)).setContentIntent(action)
          .setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build());
        return true;
    }
}
