package in.brothersworkforcesolutions.attendance.smoke;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.job.JobScheduler;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import java.lang.reflect.Method;
import org.json.JSONObject;

public class StartupSmoke extends Instrumentation {
    private String stage;
    @Override public void onCreate(Bundle args) { super.onCreate(args); stage=args.getString("stage"); start(); }
    private static String sha(byte[] bytes) throws Exception {
        StringBuilder result = new StringBuilder();
        for (byte b : java.security.MessageDigest.getInstance("SHA-256").digest(bytes))
            result.append(String.format(java.util.Locale.US, "%02x", b & 255));
        return result.toString();
    }
    private void checkUpgrade(Context c, SharedPreferences prefs) throws Exception {
        Class<?> update=c.getClassLoader().loadClass(c.getPackageName()+".AppUpdate");
        Method verify=update.getDeclaredMethod("verify",Context.class,JSONObject.class,java.io.File.class);
        verify.setAccessible(true);
        java.io.File apk=java.io.File.createTempFile("upgrade-", ".apk", c.getCacheDir());
        try {
            byte[] content;
            try (java.io.InputStream input=getContext().getAssets().open("candidate.apk");
                 java.io.FileOutputStream output=new java.io.FileOutputStream(apk)) {
                content=input.readAllBytes();
                output.write(content);
            }
            android.content.pm.PackageInfo next=c.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), android.content.pm.PackageManager.GET_SIGNATURES);
            long code=next.getLongVersionCode();
            String fingerprint=sha(next.signatures[0].toByteArray());
            JSONObject release=new JSONObject().put("version_code",code).put("version_name",next.versionName)
                .put("sha256",sha(content)).put("signer_sha256",fingerprint)
                .put("download_url","https://brothersworkforcesolutions.in/downloads/BWS_Attendance.apk");
            verify.invoke(null,c,release,apk);
            for (String field : new String[]{"version_code","version_name","sha256","signer_sha256","download_url"}) {
                JSONObject bad=new JSONObject(release.toString());
                if (field.equals("version_code")) bad.put(field,code-1);
                else if (field.equals("version_name")) bad.put(field,"1.1");
                else if (field.equals("download_url")) bad.put(field,"https://brothersworkforcesolutions.in.example.org/downloads/BWS.apk");
                else bad.put(field,new String(new char[64]).replace((char)0,'a'));
                try {
                    verify.invoke(null,c,bad,apk);
                    throw new AssertionError("Invalid "+field+" accepted");
                } catch (java.lang.reflect.InvocationTargetException expected) {
                    require(expected.getCause() instanceof SecurityException, "Expected rejection for "+field);
                }
            }
            require(prefs.edit().putLong("next",code).putString("marker","preserved").commit(),"Persist test marker");
            Intent open=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            Activity screen=startActivitySync(open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            waitForIdleSync();
            Method show=screen.getClass().getDeclaredMethod("showUpdate",JSONObject.class,boolean.class);
            show.setAccessible(true);
            java.lang.reflect.Field dialog=screen.getClass().getDeclaredField("updateDialog");
            dialog.setAccessible(true);
            final Throwable[] problem = new Throwable[1];
            runOnMainSync(() -> {
                try {
                    show.invoke(screen,release,true);
                    android.app.AlertDialog popup=(android.app.AlertDialog)dialog.get(screen);
                    require(popup!=null && popup.isShowing(),"Automatic prompt not shown");
                    require(contains(popup.getWindow().getDecorView(),"Update available"),"Missing update title");
                    require("Update".contentEquals(popup.getButton(-1).getText()),"Update action missing");
                    require("Later".contentEquals(popup.getButton(-2).getText()),"Later action missing");
                    popup.getButton(-2).performClick();
                } catch (Throwable e) { problem[0]=e; }
            });
            waitForIdleSync();
            if(problem[0]!=null)throw new AssertionError("Update popup failed",problem[0]);
            runOnMainSync(() -> {
                try {
                    require(dialog.get(screen)==null,"Later should close dialog");
                    show.invoke(screen,release,true);
                    require(dialog.get(screen)==null,"Later should suppress repeated prompts");
                    show.invoke(screen,release,false);
                    android.app.AlertDialog manual=(android.app.AlertDialog)dialog.get(screen);
                    require(manual!=null && manual.isShowing(),"Manual check must bypass Later");
                    manual.dismiss();
                    require(c.getSystemService(JobScheduler.class).getAllPendingJobs().stream().anyMatch(job->job.getId()==7135),"Missing background release check");
                } catch (Throwable e) { problem[0]=e; }
            });
            waitForIdleSync();
            if(problem[0]!=null)throw new AssertionError("Later failed",problem[0]);
            Bundle checked=new Bundle();
            checked.putString("stream","\nBWS_UPDATE_POPUP_PASS\n");
            sendStatus(0,checked);
            Method submit=update.getDeclaredMethod("submit",Context.class,JSONObject.class,java.io.File.class);
            submit.setAccessible(true);
            submit.invoke(null,c,release,apk);
            // Keep this test app in the foreground until Android replaces it.
            sendStatus(0, new Bundle());
            Thread.sleep(60000);
            throw new AssertionError("Android did not complete the update");
        } finally { apk.delete(); }
    }
    private static boolean contains(View view,String expected){
        if(view instanceof TextView && ((TextView)view).getText().toString().contains(expected))return true;
        if(view instanceof ViewGroup){
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++)if(contains(group.getChildAt(i),expected))return true;
        }
        return false;
    }
    private static void require(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    @Override public void onStart(){
        Bundle result=new Bundle();
        Activity activity=null;
        try {
            Context c=getTargetContext();
            SharedPreferences marker=c.getSharedPreferences("upgrade_test",Context.MODE_PRIVATE);
            if ("PREPARE".equals(stage)) {
                checkUpgrade(c,marker);
                return;
            }
            require("preserved".equals(marker.getString("marker","")),"App data lost in upgrade");
            require(c.getPackageManager().getPackageInfo(c.getPackageName(),0).getLongVersionCode()==marker.getLong("next",-1),"Wrong version installed");
            Intent launch=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            require(launch!=null,"Missing launcher activity");
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity=startActivitySync(launch);
            final Activity screen=activity;
            waitForIdleSync();
            final Throwable[] failure=new Throwable[1];
            runOnMainSync(()->{
                try{
                    require(contains(screen.getWindow().getDecorView(),"Employee sign in"),"Login screen not rendered");
                    require(contains(screen.getWindow().getDecorView(),"Six-digit PIN"),"PIN entry missing");
                    require(contains(screen.getWindow().getDecorView(),"Check for app update"),"Login update button missing");
                    // Exercise the Android 14 network-bound scheduler without real employee data.
                    SharedPreferences prefs=c.getSharedPreferences("attendance_reminders",Context.MODE_PRIVATE);
                    prefs.edit().putBoolean("enabled",true).putString("device_token","offline-smoke-test").commit();
                    Class<?> receiver=screen.getClassLoader().loadClass(c.getPackageName()+".ReminderReceiver");
                    Method schedule=receiver.getDeclaredMethod("schedule",Context.class);schedule.setAccessible(true);
                    Method clear=receiver.getDeclaredMethod("clear",Context.class);clear.setAccessible(true);
                    try{
                        require(Boolean.TRUE.equals(schedule.invoke(null,screen)),"Reminder scheduling failed");
                        JobScheduler scheduler=(JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
                        require(scheduler.getAllPendingJobs().stream().anyMatch(job->job.getId()==7131),"Reminder job missing");
                    }finally{clear.invoke(null,screen);}
                    JSONObject dashboard=new JSONObject("{\"employee\":{\"full_name\":\"Smoke Test Employee\",\"company_name\":\"Example Company\",\"employee_id\":\"TEST-001\",\"role\":\"Assembler\"},\"today\":{\"attendance_date\":\"2026-12-16\",\"state\":\"unmarked\"},\"schedule\":{\"attendance_date\":\"2026-12-16\",\"duty\":\"Morning\",\"self_select\":true,\"configured\":true},\"recent\":[]}");
                    Method set=screen.getClass().getDeclaredMethod("setDashboard",JSONObject.class);set.setAccessible(true);set.invoke(screen,dashboard);
                    Method render=screen.getClass().getDeclaredMethod("renderDashboard");render.setAccessible(true);render.invoke(screen);
                    View root=screen.getWindow().getDecorView();
                    require(contains(root,"Smoke Test Employee"),"Employee name missing");
                    require(contains(root,"Example Company"),"Company name missing");
                    require(contains(root,"Morning Shift"),"Shift picker missing");
                    require(contains(root,"Present")&&contains(root,"Absent")&&contains(root,"Half-day"),"Status controls missing");
                    require(contains(root,"Monthly attendance calendar")&&contains(root,"Request leave")&&contains(root,"Request attendance correction")&&contains(root,"Notification history"),"New attendance controls missing");
                    require(contains(root,"Digital employee ID")&&contains(root,"Check for app update"),"Phase 2 employee controls missing");
                    require(contains(root,"My Payslips"),"Payslips entry missing");
                    Method slips=screen.getClass().getDeclaredMethod("renderPayslips",JSONObject.class);
                    slips.setAccessible(true);
                    slips.invoke(screen, new JSONObject().put("enabled",false));
                    require(contains(root,"Self-service is off")&&!contains(root,"Download PDF"),"Access disabled state");
                    slips.invoke(screen, new JSONObject().put("enabled",true).put("payslips",new org.json.JSONArray()));
                    require(contains(root,"No payslips available")&&!contains(root,"Download PDF"),"Empty payroll state");
                    org.json.JSONArray periods=new org.json.JSONArray();
                    for(String month:new String[]{"2026-11","2026-10"}){
                        periods.put(new JSONObject().put("month",month).put("net_pay","12345.00")
                            .put("id",java.util.UUID.randomUUID().toString()));
                    }
                    slips.invoke(screen,new JSONObject().put("enabled",true).put("payslips",periods));
                    require(contains(root,"November 2026")&&contains(root,"October 2026")&&contains(root,"Download PDF")
                        &&contains(root,"12345.00"),"Released salary slip history");
                    Method picker=screen.getClass().getDeclaredMethod("saveIntent",String.class);
                    picker.setAccessible(true);
                    Intent save=(Intent)picker.invoke(screen,"2026-11");
                    require(Intent.ACTION_CREATE_DOCUMENT.equals(save.getAction())&&"application/pdf".equals(save.getType())
                        &&"BWS-Payslip-2026-11-TEST-001.pdf".equals(save.getStringExtra(Intent.EXTRA_TITLE)),"Save destination");
                    Method read=screen.getClass().getDeclaredMethod("readPdf",java.io.InputStream.class,String.class);
                    read.setAccessible(true);
                    java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
                    android.graphics.pdf.PdfDocument document = new android.graphics.pdf.PdfDocument();
                    android.graphics.pdf.PdfDocument.Page page = document.startPage(
                        new android.graphics.pdf.PdfDocument.PageInfo.Builder(595,842,1).create());
                    page.getCanvas().drawText("Sample payslip",20,40,new android.graphics.Paint());
                    document.finishPage(page);
                    document.writeTo(bytes);
                    document.close();
                    byte[] sample=bytes.toByteArray();
                    require(java.util.Arrays.equals(sample,(byte[])read.invoke(null,new java.io.ByteArrayInputStream(sample),"application/pdf")),"PDF data");
                    Method savePdf=screen.getClass().getDeclaredMethod("savePdf",android.net.Uri.class,byte[].class);
                    savePdf.setAccessible(true);
                    java.io.File saved=java.io.File.createTempFile("salary-slip-",".pdf",c.getCacheDir());
                    try {
                        savePdf.invoke(screen,android.net.Uri.fromFile(saved),sample);
                        try (android.os.ParcelFileDescriptor file=android.os.ParcelFileDescriptor.open(saved,android.os.ParcelFileDescriptor.MODE_READ_ONLY);
                             android.graphics.pdf.PdfRenderer pdf=new android.graphics.pdf.PdfRenderer(file)) {
                            require(pdf.getPageCount()==1 && saved.length()==sample.length,"Saved PDF could not be opened");
                        }
                    } finally { saved.delete(); }
                    for (String invalid:new String[]{"<html>Sign in</html>","%PDF-1.4 truncated"}) {
                        try {
                            read.invoke(null,new java.io.ByteArrayInputStream(invalid.getBytes("UTF-8")),"application/pdf");
                            throw new AssertionError("Invalid response accepted");
                        } catch (java.lang.reflect.InvocationTargetException e) {
                            require(e.getCause() instanceof java.io.IOException,"Unexpected PDF error");
                        }
                    }
                    screen.onBackPressed();
                    require(contains(root,"My Payslips")&&contains(root,"Present"),"Back from payslips failed");
                    Method id=screen.getClass().getDeclaredMethod("renderEmployeeId");id.setAccessible(true);id.invoke(screen);
                    require(contains(screen.getWindow().getDecorView(),"TEST-001")&&contains(screen.getWindow().getDecorView(),"Assembler")&&contains(screen.getWindow().getDecorView(),"Example Company"),"Digital employee ID failed to render");
                    Method calendar=screen.getClass().getDeclaredMethod("renderCalendar",JSONObject.class);calendar.setAccessible(true);
                    calendar.invoke(screen,new JSONObject("{\"month\":\"2026-12\",\"locked\":true,\"days\":[{\"attendance_date\":\"2026-12-01\",\"status\":\"Present\",\"shift\":\"Morning\",\"payroll_ready\":true}]}"));
                    require(contains(screen.getWindow().getDecorView(),"Month locked by owner")&&contains(screen.getWindow().getDecorView(),"1\nP"),"Calendar failed to render");
                    Method history=screen.getClass().getDeclaredMethod("renderHistory",JSONObject.class,boolean.class);history.setAccessible(true);
                    history.invoke(screen,new JSONObject("{\"requests\":[{\"attendance_date\":\"2026-12-01\",\"kind\":\"Leave\",\"state\":\"Approved\",\"approved_status\":\"Paid leave\",\"reason\":\"Example reason\"}]}"),false);
                    require(contains(screen.getWindow().getDecorView(),"Approved: Paid leave"),"Approved request history missing");
                }catch(Throwable t){failure[0]=t;}
            });
            if(failure[0]!=null)throw new AssertionError("UI regression",failure[0]);
            result.putString("stream","\nBWS_SMOKE_PASS\n");
            finish(Activity.RESULT_OK,result);
        }catch(Throwable e){
            result.putString("stream","\nBWS_SMOKE_FAIL: "+android.util.Log.getStackTraceString(e));
            finish(Activity.RESULT_CANCELED,result);
        }finally{if(activity!=null)activity.finish();}
    }
}
