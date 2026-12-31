package in.brothersworkforcesolutions.attendance;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import java.util.Calendar;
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
import android.content.Intent;
import android.net.Uri;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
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
    private volatile String token = null;
    private String selected = null;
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
        UpdateJob.schedule(this);
        fromAlert = UpdateJob.OPEN.equals(getIntent().getAction());
    }
    private boolean foreground, fromAlert;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable pollRelease = new Runnable() {
        @Override public void run() {
            if (!foreground) return;
            if (!hasWindowFocus() || busy || checkingUpdate || pendingUpdate != null || updateDialog != null) {
                handler.postDelayed(this, 5000);
                return;
            }
            checkUpdate(!fromAlert);
            fromAlert = false;
            handler.postDelayed(this, 15*60*1000L);
        }
    };
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (UpdateJob.OPEN.equals(intent.getAction())) fromAlert = true;
    }
    @Override protected void onPause() {
        foreground = false;
        handler.removeCallbacks(pollRelease);
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        handler.removeCallbacks(pollRelease);
        handler.postDelayed(pollRelease, 600);
        if (token != null && dashboard != null && !busy && !showingSlips) refresh();
    }
    @Override protected void onDestroy() {
        token = null; updater.shutdownNow(); network.shutdownNow(); super.onDestroy();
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
        showingSlips = false;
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
        token=null;pendingSlip=null;dashboard=null;selected=null;busy=false;resetPage();header("Brothers Workforce Solutions");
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
        updateControl(page);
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
            add(today,text(item.optBoolean("payroll_ready")?"Attendance approved.":"Attendance already recorded; contact your manager.",15,MUTED,false),9);
            add(today,text("Use Request attendance correction below if needed.",13,MUTED,false),6);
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
        LinearLayout tools=group(16,WHITE,16);add(tools,text("Employee services",19,NAVY,true),0);
        Button slips = button("My Payslips", false);
        slips.setOnClickListener(v -> openPayslips());
        add(tools, slips, 10);
        Button calendar=button("Monthly attendance calendar",false);calendar.setOnClickListener(v->openCalendar(dashboard.optString("server_date").substring(0,7)));add(tools,calendar,10);
        Button correction=button("Request attendance correction",false);correction.setOnClickListener(v->requestForm("Correction"));add(tools,correction,8);
        Button leave=button("Request leave",false);leave.setOnClickListener(v->requestForm("Leave"));add(tools,leave,8);
        Button requests=button("My requests",false);requests.setOnClickListener(v->openHistory(false));add(tools,requests,8);
        Button notifications=button("Notification history",false);notifications.setOnClickListener(v->openHistory(true));add(tools,notifications,8);
        Button idCard=button("Digital employee ID",false);idCard.setOnClickListener(v->renderEmployeeId());add(tools,idCard,8);
        updateControl(tools);
        add(page,tools,12);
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
    private interface DataScreen { void render(JSONObject data); }
    private void loadFeature(String path, DataScreen next) {
        if(busy||token==null)return;
        busy=true;String access=token;
        Toast.makeText(this,"Loading…",Toast.LENGTH_SHORT).show();
        network.execute(()->{try{
            JSONObject data=call("GET",path,null,access);
            runOnUiThread(()->{if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;next.render(data);});
        }catch(Exception e){runOnUiThread(()->featureFailure(access,e));}});
    }
    private void featureFailure(String access, Exception e) {
        if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;
        if(e instanceof ApiFailure&&((ApiFailure)e).status==401){showLogin("Session expired. Sign in again.");return;}
        new AlertDialog.Builder(this).setTitle("Unable to complete request").setMessage(error(e)).setPositiveButton("OK",null).show();
    }
    private static final int SAVE_SLIP = 2608;
    // Never persist a login, payslip, or pending selection across activity recreation.
    private String pendingSlip;
    private boolean showingSlips;

    private void openPayslips() {
        loadFeature("/self-service", this::renderPayslips);
    }

    private void renderPayslips(JSONObject data) {
        featureHeader("My Payslips");
        showingSlips = true;
        LinearLayout intro = group(16, WHITE, 16);
        boolean enabled = data.optBoolean("enabled");
        JSONArray rows = data.optJSONArray("payslips");
        if (!enabled) {
            add(intro, text("Self-service is off", 18, NAVY, true), 0);
            add(intro, text("Ask BWS to enable employee self-service for your attendance login.", 15, MUTED, false), 6);
        } else if (rows == null || rows.length() == 0) {
            add(intro, text("No payslips available yet", 18, NAVY, true), 0);
            add(intro, text("Your payslips appear when BWS releases the payroll and records your full payment.", 15, MUTED, false), 6);
        } else {
            add(intro, text("Monthly salary slips", 18, NAVY, true), 0);
            add(intro, text("Choose a month and save the PDF to a private folder. A saved copy stays there after sign-out.", 14, MUTED, false), 6);
        }
        Button refreshSlips = button("Refresh payslips", false);
        refreshSlips.setOnClickListener(v -> openPayslips());
        add(intro, refreshSlips, 12);
        add(page, intro, 12);
        if (!enabled || rows == null) return;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            String month = row.optString("month");
            String id = row.optString("id");
            if (!month.matches("[0-9]{4}-(0[1-9]|1[0-2])") ||
                !id.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) continue;
            String period = new java.text.DateFormatSymbols(Locale.ENGLISH)
                .getMonths()[Integer.parseInt(month.substring(5))-1] + " " + month.substring(0,4);
            LinearLayout card = group(16, WHITE, 16);
            add(card, text(period, 20, NAVY, true), 0);
            add(card, text("Paid in full", 14, Color.rgb(4,120,87), true), 5);
            add(card, text("Net pay   ₹" + row.optString("net_pay"), 17, NAVY, true), 9);
            Button download = button("Download PDF", true);
            download.setContentDescription("Download PDF for " + period);
            download.setOnClickListener(v -> chooseDestination(id, month));
            add(card, download, 12);
            add(page, card, 12);
        }
    }

    @Override public void onBackPressed() {
        if (showingSlips) {
            if (!busy) renderDashboard();
            return;
        }
        super.onBackPressed();
    }

    private Intent saveIntent(String month) {
        String employee = dashboard.optJSONObject("employee").optString("employee_id", "")
                .replaceAll("[^a-zA-Z0-9_-]", "");
        String name = "BWS-Payslip-" + month + (employee.isEmpty() ? "" : "-" + employee) + ".pdf";
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/pdf").putExtra(Intent.EXTRA_TITLE, name);
    }

    private void chooseDestination(String id, String month) {
        if (token == null || busy || !showingSlips) return;
        busy = true;
        pendingSlip = id;
        try {
            startActivityForResult(saveIntent(month), SAVE_SLIP);
        } catch (RuntimeException e) {
            busy = false;
            pendingSlip = null;
            Toast.makeText(this, "Enable the Android Files app and try again.", Toast.LENGTH_LONG).show();
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == AppUpdate.SETTINGS_REQUEST) {
            JSONObject release = pendingUpdate;
            pendingUpdate = null;
            if (release != null && AppUpdate.permitted(this)) startUpdate(release);
            else updateMessage("Update paused. You can keep using this version.");
            return;
        }
        if (request != SAVE_SLIP || pendingSlip == null) return;
        final String id = pendingSlip;
        pendingSlip = null;
        final String access = token;
        final Uri destination = data == null ? null : data.getData();
        if (access == null || result != RESULT_OK || destination == null || !"content".equals(destination.getScheme())) {
            busy = false;
            return;
        }
        Toast.makeText(this, "Downloading payslip…", Toast.LENGTH_SHORT).show();
        network.execute(() -> {
            try {
                // Recheck the employee's release and payment on the server after the picker returns.
                byte[] pdf = fetchPayslip(id, access);
                if (!access.equals(token) || Thread.currentThread().isInterrupted()) return;
                savePdf(destination, pdf);
                runOnUiThread(() -> {
                    if (!access.equals(token) || isFinishing() || isDestroyed()) return;
                    busy = false;
                    Toast.makeText(this, "Payslip saved to your selected folder.", Toast.LENGTH_LONG).show();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (!access.equals(token) || isFinishing() || isDestroyed()) return;
                    if (error instanceof ApiFailure && (((ApiFailure)error).status == 403 || ((ApiFailure)error).status == 404)) {
                        busy = false;
                        renderDashboard();
                        Toast.makeText(this, "This payslip is no longer available. Check with BWS.", Toast.LENGTH_LONG).show();
                    } else {
                        featureFailure(access, error instanceof ApiFailure ? error :
                            new ApiFailure(0, "Could not save the PDF. Check your connection and folder, then retry."));
                    }
                });
            }
        });
    }

    private void savePdf(Uri destination, byte[] pdf) throws IOException {
        try (OutputStream out = getContentResolver().openOutputStream(destination, "wt")) {
            if (out == null) throw new IOException("Could not open destination");
            out.write(pdf);
        }
    }

    private byte[] fetchPayslip(String id, String access) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection)new URL(API + "/self-service/payslips/" + id + ".pdf").openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Authorization", "Bearer " + access);
            conn.setRequestProperty("Cache-Control", "no-store");
            conn.setRequestProperty("Accept", "application/pdf");
            int status = conn.getResponseCode();
            if (status != 200) throw new ApiFailure(status, "Payslip unavailable. Refresh and try again.");
            try (InputStream input = conn.getInputStream()) {
                return readPdf(input, conn.getContentType());
            }
        } finally {
            conn.disconnect();
        }
    }

    private static byte[] readPdf(InputStream input, String type) throws IOException {
        if (type == null || !"application/pdf".equalsIgnoreCase(type.split(";", 2)[0].trim()))
            throw new IOException("Expected a PDF");
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] block = new byte[8192];
        int n;
        while ((n = input.read(block)) != -1) {
            if (buffer.size() + n > 5 * 1024 * 1024) throw new IOException("PDF too large");
            buffer.write(block, 0, n);
        }
        byte[] pdf = buffer.toByteArray();
        int tail = Math.max(0, pdf.length - 1024);
        if (pdf.length < 10 || !new String(pdf, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-") ||
            !new String(pdf, tail, pdf.length-tail, StandardCharsets.US_ASCII).trim().endsWith("%%EOF"))
            throw new IOException("Invalid or incomplete PDF");
        return pdf;
    }

    private void renderEmployeeId(){
        if(dashboard==null)return;
        featureHeader("Digital employee ID");
        JSONObject employee=dashboard.optJSONObject("employee");
        LinearLayout card=group(20,WHITE,18);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.app_icon);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(dp(68),dp(68));lp.gravity=Gravity.CENTER_HORIZONTAL;card.addView(logo,lp);
        TextView brand=text("Brothers Workforce Solutions",20,NAVY,true);brand.setGravity(Gravity.CENTER);add(card,brand,12);
        TextView fullName=text(employee.optString("full_name"),24,NAVY,true);fullName.setGravity(Gravity.CENTER);add(card,fullName,18);
        add(card,text("Employee ID",13,MUTED,true),16);add(card,text(employee.optString("employee_id","Not assigned"),19,NAVY,true),4);
        add(card,text("Assigned company",13,MUTED,true),14);add(card,text(employee.optString("company_name"),17,NAVY,true),4);
        add(card,text("Role",13,MUTED,true),14);add(card,text(employee.optString("role","Not set"),17,NAVY,true),4);
        add(page,card,12);
    }
    private JSONObject pendingUpdate;
    private boolean checkingUpdate;
    private final ExecutorService updater = Executors.newSingleThreadExecutor();
    private void updateControl(LinearLayout parent) {
        Button check = button("Check for app update", false);
        check.setOnClickListener(v -> checkUpdate(false));
        add(parent, check, 8);
        try { add(parent, text("BWS Attendance v" + AppUpdate.installed(this).versionName, 13, MUTED, false), 6); }
        catch (Exception ignored) { }
    }
    private void updateMessage(String message) {
        if (!isDestroyed() && !isFinishing()) Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
    private AlertDialog updateDialog;
    private void checkUpdate(boolean automatic) {
        if (checkingUpdate || pendingUpdate != null || updateDialog != null) return;
        checkingUpdate = true;
        if (!automatic) updateMessage("Checking for updates…");
        updater.execute(() -> {
            try {
                JSONObject r = call("GET", "/app-release", null, null).optJSONObject("release");
                boolean newer = AppUpdate.available(this, r);
                runOnUiThread(() -> {
                    checkingUpdate = false;
                    if (!foreground || isFinishing() || isDestroyed()) return;
                    if (newer) showUpdate(r, automatic);
                    else if (!automatic) updateMessage("No newer BWS release is available.");
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    checkingUpdate = false;
                    if (!automatic) updateMessage(e instanceof SecurityException ? "This update does not match your BWS installation. Contact BWS."
                            : "Unable to check for updates. Please try again.");
                });
            }
        });
    }
    private void showUpdate(JSONObject r, boolean automatic) {
        long code = r.optLong("version_code");
        if (updateDialog != null || pendingUpdate != null || isFinishing() || isDestroyed()) return;
        if (automatic && (busy || UpdateJob.deferred(this, code))) return;
        String message = "BWS Attendance " + r.optString("version_name")
            + " is ready. Tap Update to download it and keep your settings. Android will ask you to confirm."
            + (AppUpdate.permitted(this) ? "" : " If prompted, allow updates from BWS Attendance in Android settings, then return here.");
        updateDialog = new AlertDialog.Builder(this).setTitle("Update available")
            .setMessage(message).setNegativeButton("Later", (d, which) -> UpdateJob.later(this, code))
            .setOnCancelListener(d -> UpdateJob.later(this, code))
            .setPositiveButton("Update", (dialog, which) -> {
                try {
                    if (AppUpdate.permitted(this)) startUpdate(r);
                    else { pendingUpdate = r; AppUpdate.permission(this); }
                } catch (RuntimeException e) { pendingUpdate = null; updateMessage("Unable to start the update. Contact BWS."); }
            }).create();
        updateDialog.setOnDismissListener(d -> updateDialog = null);
        updateDialog.show();
        UpdateJob.reviewed(this, code);
    }
    private void startUpdate(JSONObject release) {
        if (checkingUpdate) return;
        checkingUpdate = true;
        updateMessage("Downloading and checking the BWS update…");
        updater.execute(() -> {
            try { AppUpdate.install(this, release); }
            catch (Exception e) { runOnUiThread(() -> updateMessage("Update failed. Your current version is unchanged. Try again or contact BWS.")); }
            finally { runOnUiThread(() -> checkingUpdate = false); }
        });
    }
    private void featureHeader(String title) {
        resetPage();dashboardHeader(dashboard.optJSONObject("employee"));
        Button back=button("Back to attendance",false);back.setOnClickListener(v->{if(!busy)renderDashboard();});add(page,back,10);
        add(page,text(title,23,NAVY,true),16);
    }
    private String moveMonth(String month,int offset) {
        try {
            SimpleDateFormat f=new SimpleDateFormat("yyyy-MM",Locale.US);f.setLenient(false);
            Calendar c=Calendar.getInstance();c.setTime(f.parse(month));c.add(Calendar.MONTH,offset);
            return f.format(c.getTime());
        }catch(Exception e){return month;}
    }
    private void openCalendar(String month) {loadFeature("/calendar?month="+month,this::renderCalendar);}
    private void renderCalendar(JSONObject data) {
        String month=data.optString("month");featureHeader("Monthly attendance calendar");
        LinearLayout controls=new LinearLayout(this);controls.setOrientation(LinearLayout.HORIZONTAL);
        Button prev=button("‹",false),next=button("›",false);
        prev.setContentDescription("Previous month");next.setContentDescription("Next month");
        prev.setOnClickListener(v->openCalendar(moveMonth(month,-1)));next.setOnClickListener(v->openCalendar(moveMonth(month,1)));
        TextView title=text(month,20,NAVY,true);title.setGravity(Gravity.CENTER);
        controls.addView(prev,new LinearLayout.LayoutParams(dp(54),dp(54)));controls.addView(title,new LinearLayout.LayoutParams(0,dp(54),1));controls.addView(next,new LinearLayout.LayoutParams(dp(54),dp(54)));add(page,controls,10);
        if(data.optBoolean("locked"))add(page,text("Month locked by owner",14,MUTED,true),8);
        add(page,text("Tap a date to see attendance and shift. P = Present · A = Absent · H = Half-day · L = Leave · O = Off · — = Other / unmarked",13,MUTED,false),8);
        LinearLayout grid=group(8,WHITE,10);
        LinearLayout labels=new LinearLayout(this);
        for(String label:new String[]{"Mon","Tue","Wed","Thu","Fri","Sat","Sun"}){TextView t=text(label,11,MUTED,true);t.setGravity(Gravity.CENTER);labels.addView(t,new LinearLayout.LayoutParams(0,dp(28),1));}
        add(grid,labels,0);JSONArray days=data.optJSONArray("days");int offset=0;
        try{Calendar c=Calendar.getInstance();c.setTime(new SimpleDateFormat("yyyy-MM-dd",Locale.US).parse(month+"-01"));offset=(c.get(Calendar.DAY_OF_WEEK)+5)%7;}catch(Exception ignored){}
        int count=days==null?0:days.length();
        for(int line=0;line<(offset+count+6)/7;line++){
            LinearLayout week=new LinearLayout(this);
            for(int col=0;col<7;col++){
                int i=line*7+col-offset;JSONObject entry=i>=0&&i<count?days.optJSONObject(i):null;
                TextView cell=text("",13,NAVY,true);cell.setGravity(Gravity.CENTER);cell.setPadding(dp(2),dp(4),dp(2),dp(4));
                if(entry!=null){
                    String status=entry.optString("status"),day=entry.optString("attendance_date");
                    String code=status.equals("Present")?"P":status.equals("Absent")?"A":status.equals("Half-day")?"H":status.contains("leave")||status.equals("Leave")?"L":status.equals("Scheduled off")||status.equals("Weekly off")||status.equals("Holiday")?"O":"—";
                    cell.setText((i+1)+"\n"+code);cell.setContentDescription(day+": "+status);
                    cell.setBackground(bg(code.equals("P")?Color.rgb(220,252,231):code.equals("A")?Color.rgb(254,226,226):BG,7,0));
                    cell.setOnClickListener(v->new AlertDialog.Builder(this).setTitle(formattedDate(day)).setMessage(status+" · "+entry.optString("shift")+"\nOvertime: "+entry.optString("overtime_hours","0")+" hours\n"+(entry.optBoolean("payroll_ready")?"Approved":"Not approved / not recorded")).setPositiveButton("OK",null).show());
                }
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,dp(48),1);lp.setMargins(dp(1),dp(2),dp(1),dp(2));week.addView(cell,lp);
            }add(grid,week,0);
        }
        add(page,grid,10);
    }
    private void requestForm(String kind) {
        if(busy||token==null)return;
        LinearLayout form=group(16,WHITE,0);
        String defaultDay=dashboard.optString("server_date");
        final String[] chosen={defaultDay};
        Button date=button("Date: "+defaultDay,false);add(form,date,0);
        date.setOnClickListener(v->{Calendar c=Calendar.getInstance();try{c.setTime(new SimpleDateFormat("yyyy-MM-dd",Locale.US).parse(chosen[0]));}catch(Exception ignored){}
            new DatePickerDialog(this,(picker,y,m,d)->{chosen[0]=String.format(Locale.US,"%04d-%02d-%02d",y,m+1,d);date.setText("Date: "+chosen[0]);},c.get(Calendar.YEAR),c.get(Calendar.MONTH),c.get(Calendar.DAY_OF_MONTH)).show();});
        Spinner choices=new Spinner(this);choices.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,statuses));
        if(kind.equals("Correction")){add(form,text("Correct attendance to",14,NAVY,true),10);add(form,choices,4);}
        else add(form,text("Your manager will decide whether leave is paid or unpaid. Submit one date at a time.",14,MUTED,false),10);
        EditText reason=new EditText(this);reason.setHint("Reason (at least 5 characters)");reason.setTextColor(NAVY);reason.setHintTextColor(MUTED);reason.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);reason.setFilters(new InputFilter[]{new InputFilter.LengthFilter(300)});reason.setMinLines(2);add(form,reason,10);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(kind.equals("Leave")?"Request leave":"Request attendance correction").setView(form).setNegativeButton("Cancel",null).setPositiveButton("Submit",null).create();
        dialog.setOnShowListener(v->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(w->{
            String why=reason.getText().toString().trim();if(why.length()<5){reason.setError("Enter at least 5 characters");return;}
            if(busy)return;dialog.dismiss();sendRequest(kind,chosen[0],kind.equals("Correction")?String.valueOf(choices.getSelectedItem()):null,why);
        }));dialog.show();
    }
    private void sendRequest(String kind,String day,String status,String reason){
        if(busy||token==null)return;busy=true;String access=token;
        network.execute(()->{try{
            JSONObject body=new JSONObject().put("kind",kind).put("attendance_date",day).put("reason",reason);
            if(status!=null)body.put("status",status);
            call("POST","/requests",body,access);
            runOnUiThread(()->{if(!access.equals(token)||isFinishing()||isDestroyed())return;busy=false;Toast.makeText(this,"Request submitted for review",Toast.LENGTH_LONG).show();openHistory(false);});
        }catch(Exception e){runOnUiThread(()->featureFailure(access,e));}});
    }
    private void openHistory(boolean notifications){loadFeature(notifications?"/notifications":"/requests",data->renderHistory(data,notifications));}
    private void renderHistory(JSONObject data,boolean notifications) {
        featureHeader(notifications?"Notification history":"My requests");
        if(notifications)add(page,text("Reminder offers may be delayed or hidden by Android. Request decisions appear here after review.",13,MUTED,false),8);
        JSONArray rows=data.optJSONArray(notifications?"notifications":"requests");
        if(rows==null||rows.length()==0)add(page,text("No history yet.",15,MUTED,false),12);
        else for(int i=0;i<rows.length();i++){
            JSONObject item=rows.optJSONObject(i);if(item==null)continue;
            LinearLayout card=group(14,WHITE,12);
            add(card,text(formattedDate(item.optString("attendance_date")),13,MUTED,false),0);
            add(card,text(notifications?item.optString("type"):item.optString("kind")+" · "+item.optString("state"),17,NAVY,true),6);
            if(notifications)add(card,text(item.optString("message"),15,NAVY,false),5);
            else {
                if(!item.isNull("requested_status"))add(card,text("Requested: "+item.optString("requested_status"),14,NAVY,false),5);
                add(card,text(item.optString("reason"),14,MUTED,false),5);
                if(!item.isNull("approved_status"))add(card,text("Approved: "+item.optString("approved_status"),15,NAVY,true),5);
                if(!item.isNull("review_reason"))add(card,text("Manager: "+item.optString("review_reason"),14,MUTED,false),5);
            }
            add(page,card,10);
        }
        Button reload=button("Refresh history",false);reload.setOnClickListener(v->openHistory(notifications));add(page,reload,12);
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
    static JSONObject call(String method,String path,JSONObject data,String access)throws Exception{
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
