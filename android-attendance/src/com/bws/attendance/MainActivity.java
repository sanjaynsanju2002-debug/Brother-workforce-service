package in.brothersworkforcesolutions.attendance;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.TimePickerDialog;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String API = "https://brothersworkforcesolutions.in/api/employee-attendance";
    private static final int NAVY = Color.rgb(15,36,68), ORANGE = Color.rgb(194,65,12);
    private static final int WHITE = Color.WHITE, MUTED = Color.rgb(71,85,105), BG = Color.rgb(241,245,249), BORDER = Color.rgb(203,213,225);
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private String token = null, selected = null;
    private JSONObject dashboard;
    private LinearLayout page;
    private TextView notice;
    private boolean busy = false;
    private EditText employeeId, pin;
    private Button submit;
    private final String[] statuses = {"Present", "Absent", "Half-day"};

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        // Avoid screenshots with employee credentials or attendance.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        showLogin("");
        ReminderReceiver.createChannel(this);
        ReminderReceiver.schedule(this);
    }
    @Override protected void onResume() {
        super.onResume();
        if (token != null && dashboard != null && !busy) refresh();
    }
    @Override protected void onDestroy() {
        token = null; network.shutdownNow(); super.onDestroy();
    }
    private int dp(float n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private GradientDrawable bg(int color, int radius, int outline) {
        GradientDrawable g = new GradientDrawable(); g.setColor(color);g.setCornerRadius(dp(radius));
        if (outline != 0) g.setStroke(dp(1), outline); return g;
    }
    private TextView text(String value, int size, int color, boolean bold) {
        TextView v = new TextView(this); v.setText(value); v.setTextSize(size);v.setTextColor(color);
        if (bold) v.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        v.setLineSpacing(dp(2), 1); return v;
    }
    private void add(LinearLayout parent, View v, int top) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);lp.topMargin=dp(top);parent.addView(v,lp);
    }
    private LinearLayout group(int padding, int color, int radius) {
        LinearLayout box = new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(padding),dp(padding),dp(padding),dp(padding));box.setBackground(bg(color,radius,0)); return box;
    }
    private Button button(String title, boolean primary) {
        Button b = new Button(this);b.setText(title);b.setAllCaps(false);b.setTextSize(16);
        b.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        b.setTextColor(primary?WHITE:NAVY); b.setBackground(bg(primary?ORANGE:WHITE,12,primary?0:BORDER));
        b.setMinHeight(dp(54));b.setPadding(dp(12),dp(9),dp(12),dp(9));return b;
    }
    private void resetPage() {
        ScrollView scroll = new ScrollView(this);scroll.setFillViewport(true);scroll.setBackgroundColor(BG);
        page = group(20,BG,0);scroll.addView(page,new ScrollView.LayoutParams(-1,-2));setContentView(scroll);
    }
    private void header(String subtitle) {
        LinearLayout top = group(20,NAVY,18); ImageView logo=new ImageView(this);
        logo.setImageResource(R.drawable.app_icon);
        LinearLayout.LayoutParams icon=new LinearLayout.LayoutParams(dp(60),dp(60));top.addView(logo,icon);
        add(top,text("BWS Attendance",26,WHITE,true),14);
        add(top,text(subtitle,14,Color.rgb(226,232,240),false),5);add(page,top,0);
    }
    // Dashboard identity comes only from the authenticated employee profile.
    private void dashboardHeader(JSONObject employee) {
        LinearLayout top=new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.TOP);
        top.setPadding(dp(16),dp(14),dp(16),dp(14));
        top.setBackground(bg(NAVY,18,0));

        LinearLayout brand=new LinearLayout(this);
        brand.setOrientation(LinearLayout.VERTICAL);
        ImageView logo=new ImageView(this);
        logo.setImageResource(R.drawable.app_icon);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        brand.addView(logo,new LinearLayout.LayoutParams(dp(44),dp(44)));
        TextView title=text("BWS\nAttendance",14,WHITE,true);
        add(brand,title,5);
        top.addView(brand,new LinearLayout.LayoutParams(dp(84),-2));

        LinearLayout profile=new LinearLayout(this);
        profile.setOrientation(LinearLayout.VERTICAL);
        profile.setGravity(Gravity.END);
        LinearLayout.LayoutParams profileParams=new LinearLayout.LayoutParams(0,-2,1f);
        profileParams.leftMargin=dp(12);
        top.addView(profile,profileParams);

        String name=employee.optString("full_name","").trim();
        String company=employee.optString("company_name","").trim();
        String id=employee.optString("employee_id","").trim();
        TextView employeeName=text(name.isEmpty()?"Employee":name,18,WHITE,true);
        employeeName.setGravity(Gravity.END);
        add(profile,employeeName,0);
        TextView companyName=text(company.isEmpty()?"Company not assigned":company,14,Color.rgb(226,232,240),false);
        companyName.setGravity(Gravity.END);
        add(profile,companyName,5);
        if(!id.isEmpty()){
            TextView employeeIdLabel=text("ID: "+id,12,Color.rgb(203,213,225),false);
            employeeIdLabel.setGravity(Gravity.END);
            add(profile,employeeIdLabel,5);
        }
        add(page,top,0);
    }
    private EditText field(String hint, int type, int max) {
        EditText e=new EditText(this);e.setSingleLine(true);e.setInputType(type);
        e.setHint(hint);e.setTextSize(16);e.setTextColor(NAVY);e.setHintTextColor(MUTED);
        e.setPadding(dp(14),dp(12),dp(14),dp(12));e.setMinHeight(dp(54));
        e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});e.setBackground(bg(WHITE,10,BORDER));return e;
    }
    private void showLogin(String message) {
        token=null;dashboard=null;selected=null;busy=false;resetPage();header("Brothers Workforce Solutions");
        LinearLayout card=group(20,WHITE,18);add(card,text("Employee sign in",22,NAVY,true),0);
        add(card,text("Enter the employee ID and personal PIN given by your manager.",15,MUTED,false),8);
        TextView idLabel=text("Employee ID",14,NAVY,true);
        employeeId=field("e.g. BWS-001",InputType.TYPE_CLASS_TEXT,80);
        employeeId.setId(View.generateViewId());idLabel.setLabelFor(employeeId.getId());add(card,idLabel,22);add(card,employeeId,6);
        TextView pinLabel=text("Six-digit PIN",14,NAVY,true);
        pin=field("Enter PIN",InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_VARIATION_PASSWORD,6);
        pin.setId(View.generateViewId());pinLabel.setLabelFor(pin.getId());add(card,pinLabel,16);add(card,pin,6);
        if(Build.VERSION.SDK_INT>=26){pin.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);employeeId.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);}
        notice=text(message,14,Color.rgb(153,27,27),false);notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(card,notice,12);
        submit=button("Sign in",true);submit.setOnClickListener(v->signIn());add(card,submit,12);
        add(card,text("Forgot your PIN? Contact your manager for a reset.",13,MUTED,false),14);
        add(page,card,18);
    }
    private void signIn() {
        if(busy)return;
        String id=employeeId.getText().toString().trim(), code=pin.getText().toString();
        if(id.isEmpty()||!code.matches("[0-9]{6}")){notice.setText("Enter an employee ID and a six-digit PIN.");return;}
        ((InputMethodManager)getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(pin.getWindowToken(),0);
        pin.setText("");busy=true;submit.setEnabled(false);submit.setText("Signing in…");notice.setText("");
        network.execute(()->{
            try {
                JSONObject login=call("POST","/login",new JSONObject().put("employee_id",id).put("pin",code),null);
                String access=login.getString("token");
                JSONObject data=call("GET","/me",null,access);
                String device="";try{device=call("POST","/reminder-device",null,access).getString("token");}catch(Exception ignored){}
                final String reminderToken=device;
                runOnUiThread(()->{if(isFinishing()||isDestroyed())return;token=access;busy=false;ReminderReceiver.clear(this);if(!reminderToken.isEmpty())ReminderReceiver.register(this,reminderToken);setDashboard(data);renderDashboard();requestReminders();});
            } catch(Exception e) {runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;submit.setEnabled(true);submit.setText("Sign in");notice.setText(error(e));});}
        });
    }
    private String formattedDate(String day) {
        try {SimpleDateFormat in=new SimpleDateFormat("yyyy-MM-dd",Locale.US);in.setLenient(false);
            Date d=in.parse(day);return new SimpleDateFormat("EEEE, dd MMM yyyy",Locale.ENGLISH).format(d);
        }catch(Exception e){return day;}
    }
    private void setDashboard(JSONObject data){
        dashboard=data;selected=null;
        JSONObject item=data.optJSONObject("today");
        if(item!=null&&"completed".equals(item.optString("state")))ReminderReceiver.cancelNotification(this);
    }
    private void renderDashboard(){
        if(dashboard==null){showLogin("Please sign in again.");return;}
        resetPage();
        JSONObject employee=dashboard.optJSONObject("employee"), item=dashboard.optJSONObject("today");
        if(employee==null||item==null){showLogin("Unable to load attendance. Try again.");return;}
        dashboardHeader(employee);
        JSONObject schedule=dashboard.optJSONObject("schedule");
        String day=schedule==null?dashboard.optString("server_date"):schedule.optString("attendance_date",dashboard.optString("server_date"));
        String duty=schedule==null?"Unconfigured":schedule.optString("duty","Unconfigured");
        LinearLayout today=group(20,WHITE,18);add(today,text("Today's attendance",21,NAVY,true),0);
        add(today,text(formattedDate(day)+" · India time",14,MUTED,false),5);
        boolean isToday=day.equals(item.optString("attendance_date"));
        String state=item.optString("state"), status=item.optString("status","Unmarked");
        final String[] shifts={"General","Morning","Afternoon","Night"};
        final String[] shiftLabels={"General Shift","Morning Shift","Afternoon Shift","Night Shift"};
        int shiftIndex=java.util.Arrays.asList(shifts).indexOf(duty);
        if("completed".equals(state)&&isToday){
            String actual=item.optString("shift",duty);
            int actualIndex=java.util.Arrays.asList(shifts).indexOf(actual);
            if(actualIndex>=0)add(today,text("Recorded shift: "+shiftLabels[actualIndex],16,NAVY,true),12);
        }else if(isToday&&!"checked_in".equals(state)&&schedule!=null){
            add(today,text("Working shift",15,NAVY,true),12);
            if(schedule.optBoolean("self_select")){
                Button choose=button(shiftIndex<0?"Choose shift ▾":shiftLabels[shiftIndex]+" ▾",false);
                final int checked=shiftIndex;
                choose.setContentDescription(shiftIndex<0?"Choose your working shift":"Change working shift: "+shiftLabels[shiftIndex]);
                choose.setOnClickListener(v->{if(busy)return; new AlertDialog.Builder(this).setTitle("Choose your working shift")
                    .setSingleChoiceItems(shiftLabels,checked,(dialog,which)->{dialog.dismiss();selectShift(day,shifts[which]);})
                    .setNegativeButton("Cancel",null).show();});
                add(today,choose,6);
            }else{
                add(today,text(shiftIndex>=0?shiftLabels[shiftIndex]:duty,16,NAVY,true),6);
                if(shiftIndex>=0)add(today,text("Shift assignment is locked. Ask your manager if it needs changing.",12,MUTED,false),4);
            }
            if(!schedule.isNull("start"))add(today,text(schedule.optString("start")+"–"+schedule.optString("end")+(schedule.optBoolean("ends_next_day")?" (next day)":"")+" IST",13,MUTED,false),4);
        }
        notice=text("",14,Color.rgb(153,27,27),false);notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        if(!isToday||"checked_in".equals(state)){
            add(today,text("An earlier check-in is still open. Contact your manager to close it or correct today's attendance.",15,MUTED,false),20);
        }else if("completed".equals(state)){
            TextView confirmed=text(status,25,NAVY,true);confirmed.setPadding(dp(14),dp(14),dp(14),dp(14));
            confirmed.setBackground(bg(Color.rgb(220,252,231),12,0));add(today,confirmed,20);
            add(today,text(item.optBoolean("payroll_ready")?"Attendance approved automatically.":"Attendance already recorded; contact your manager.",15,MUTED,false),9);
            add(today,text("For corrections, contact your manager.",13,MUTED,false),6);
        }else if("Off".equals(duty)||"Leave".equals(duty)){
            add(today,text("No attendance required for this scheduled day.",15,MUTED,false),15);
        }else if("Rotational".equals(duty)){
            if(schedule!=null&&schedule.optBoolean("self_select"))add(today,text("Choose your shift before marking attendance.",15,MUTED,false),14);
            else add(today,text("Your manager has not assigned your shift yet.",15,MUTED,false),14);
        }else{
            add(today,text("Select a status for this shift.",15,MUTED,false),16);
            RadioGroup options=new RadioGroup(this);options.setOrientation(RadioGroup.VERTICAL);
            for(String option:statuses){
                RadioButton choice=new RadioButton(this);choice.setId(View.generateViewId());choice.setText(option);choice.setTextSize(17);choice.setTextColor(NAVY);
                choice.setMinHeight(dp(55));choice.setPadding(dp(10),0,dp(10),0);choice.setButtonTintList(ColorStateList.valueOf(ORANGE));choice.setBackground(bg(BG,10,0));
                RadioGroup.LayoutParams lp=new RadioGroup.LayoutParams(-1,-2);lp.topMargin=dp(8);options.addView(choice,lp);
            }
            add(today,options,5);submit=button("Submit attendance",true);submit.setEnabled(selected!=null&&!busy);
            options.setOnCheckedChangeListener((g,id)->{RadioButton v=g.findViewById(id);selected=v==null?null:v.getText().toString();submit.setEnabled(selected!=null&&!busy);});
            submit.setOnClickListener(v->{if(!busy&&selected!=null){
                final String s=selected;
                new AlertDialog.Builder(this).setTitle("Confirm "+s+"?")
                    .setMessage("This records attendance for the displayed shift date immediately. Contact your manager if you need a correction.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Submit",(dialog,which)->mark(day,s)).show();
            }});
            add(today,submit,16);
        }
        add(today,notice,8);add(page,today,12);
        LinearLayout reminders=group(16,WHITE,16);add(reminders,text("Shift reminders",18,NAVY,true),0);
        SharedPreferences p=ReminderReceiver.prefs(this);
        Switch toggle=new Switch(this);toggle.setText("Attendance notifications");toggle.setTextColor(NAVY);toggle.setChecked(p.getBoolean("enabled",true));
        toggle.setMinHeight(dp(48));add(reminders,toggle,7);
        toggle.setOnCheckedChangeListener((v,checked)->{p.edit().putBoolean("enabled",checked).apply();ReminderReceiver.schedule(this);if(checked)requestReminders();else ReminderReceiver.cancelNotification(this);});
        if(p.getString("device_token","").isEmpty()){
            add(reminders,text("Reminder sync is not registered. Refresh to retry.",13,MUTED,false),8);
        }else if(p.getBoolean("enabled",true)&&!ReminderReceiver.isScheduled(this)){
            add(reminders,text("Background reminders could not start. Refresh attendance to retry. You can still mark attendance.",13,MUTED,false),8);
        }else if(schedule==null||!schedule.optBoolean("configured")){
            add(reminders,text("Your company has not set shift reminders yet. Ask your manager.",13,MUTED,false),8);
        }else add(reminders,text("Your manager sets shift reminders. They stop when attendance is recorded. Android may delay background sync; keep notifications enabled and internet connected.",13,MUTED,false),8);
        add(page,reminders,12);
        LinearLayout history=group(16,WHITE,16);
        add(history,text("Recent attendance",19,NAVY,true),0);
        JSONArray recent=dashboard.optJSONArray("recent");
        if(recent==null||recent.length()==0)add(history,text("No recorded attendance yet.",14,MUTED,false),10);
        else for(int i=0;i<recent.length();i++){
            JSONObject r=recent.optJSONObject(i);if(r==null)continue;LinearLayout row=group(12,BG,10);
            add(row,text(formattedDate(r.optString("attendance_date")),13,MUTED,false),0);
            add(row,text(r.optString("status")+" · "+(r.optBoolean("payroll_ready")?"Approved":"Recorded"),16,NAVY,true),3);add(history,row,8);
        }
        add(page,history,12);
        Button reload=button("Refresh attendance",false);reload.setOnClickListener(v->refresh());add(page,reload,12);
        Button signOut=button("Sign out",false);signOut.setOnClickListener(v->signOut());add(page,signOut,8);
    }
    private void requestReminders(){
        if(Build.VERSION.SDK_INT>=33&&ReminderReceiver.prefs(this).getBoolean("enabled",true)
            &&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED
            &&!ReminderReceiver.prefs(this).getBoolean("permission_requested",false)){
            ReminderReceiver.prefs(this).edit().putBoolean("permission_requested",true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},7);
        }
    }
    private void refresh(){
        if(busy||token==null)return;busy=true;String access=token;
        network.execute(()->{try{JSONObject data=call("GET","/me",null,access);
            String device="";if(ReminderReceiver.prefs(this).getString("device_token","").isEmpty())try{device=call("POST","/reminder-device",null,access).getString("token");}catch(Exception ignored){}
            final String refreshedDevice=device;runOnUiThread(()->{
            if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;if(!refreshedDevice.isEmpty())ReminderReceiver.register(this,refreshedDevice);else ReminderReceiver.schedule(this);setDashboard(data);renderDashboard();
        });}catch(Exception e){runOnUiThread(()->networkFailure(access,e));}});
    }
    private void selectShift(String day,String shift){
        if(busy||token==null)return;busy=true;String access=token;
        network.execute(()->{try{JSONObject data=call("POST","/select-shift",new JSONObject().put("attendance_date",day).put("shift",shift),access);
            runOnUiThread(()->{if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;setDashboard(data);renderDashboard();});
        }catch(Exception e){runOnUiThread(()->networkFailure(access,e));}});
    }
    private void mark(String day,String status){
        if(busy||token==null)return;busy=true;submit.setEnabled(false);submit.setText("Submitting…");String access=token;
        network.execute(()->{
            try{JSONObject data=call("POST","/mark-status",new JSONObject().put("attendance_date",day).put("status",status),access);
                runOnUiThread(()->{if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;setDashboard(data);renderDashboard();Toast.makeText(this,"Attendance submitted",Toast.LENGTH_SHORT).show();});
            }catch(Exception e){runOnUiThread(()->networkFailure(access,e));}
        });
    }
    private void networkFailure(String access,Exception e){
        if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;
        if(e instanceof ApiFailure&&((ApiFailure)e).status==401){showLogin("Session expired. Sign in again.");return;}
        if(submit!=null&&dashboard!=null){submit.setText("Submit attendance");submit.setEnabled(selected!=null);}
        if(notice!=null)notice.setText(error(e));
        if(e instanceof ApiFailure&&((ApiFailure)e).status==409) {
            new AlertDialog.Builder(this).setMessage(error(e)).setPositiveButton("Refresh",(a,b)->refresh()).setNegativeButton("Close",null).show();
        }
    }
    private void signOut(){
        String access=token;ReminderReceiver.clear(this);showLogin("Signed out.");
        if(access!=null)network.execute(()->{try{call("POST","/logout",null,access);}catch(Exception ignored){}});
    }
    private static class ApiFailure extends Exception {final int status;ApiFailure(int status,String message){super(message);this.status=status;}}
    private String error(Exception e){
        if(e instanceof ApiFailure)return e.getMessage();
        return "Unable to connect. Check your internet connection and try again.";
    }
    private JSONObject call(String method,String path,JSONObject data,String access)throws Exception{
        HttpsURLConnection conn=(HttpsURLConnection)new URL(API+path).openConnection();
        try{
            conn.setRequestMethod(method);conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(15000);conn.setReadTimeout(30000);
            conn.setUseCaches(false);conn.setRequestProperty("Accept","application/json");conn.setRequestProperty("Cache-Control","no-store");
            if(access!=null)conn.setRequestProperty("Authorization","Bearer "+access);
            if(data!=null){conn.setDoOutput(true);conn.setRequestProperty("Content-Type","application/json");byte[] bytes=data.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=conn.getOutputStream()){out.write(bytes);}
            }
            int code=conn.getResponseCode();InputStream stream=code>=200&&code<300?conn.getInputStream():conn.getErrorStream();
            ByteArrayOutputStream output=new ByteArrayOutputStream();
            if(stream!=null)try(InputStream in=stream){byte[] buf=new byte[4096];int n;while((n=in.read(buf))!=-1){output.write(buf,0,n);if(output.size()>1_000_000)throw new IOException("Response too large");}}
            JSONObject body=null;try{body=new JSONObject(output.toString("UTF-8"));}catch(Exception ignored){}
            if(code<200||code>=300) {
                String message=body!=null&&body.opt("detail") instanceof String?body.optString("detail"):"Request failed. Try again or contact your manager.";
                throw new ApiFailure(code,message);
            }
            if(body==null)throw new IOException("Invalid response");
            return body;
        }finally{conn.disconnect();}
    }
}

