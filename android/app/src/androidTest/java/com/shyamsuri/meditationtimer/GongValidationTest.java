package com.shyamsuri.meditationtimer;

import android.content.Intent;
import android.app.NotificationManager;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

// Tests the running Capacitor app's public validation API and actual Android
// alarm delivery. It does not drive UI controls or read personal watch data.
@RunWith(AndroidJUnit4.class)
public class GongValidationTest {
    private MainActivity activity;
    private String evaluate(String script) throws Exception {
        AtomicReference<String> value=new AtomicReference<>();
        CountDownLatch latch=new CountDownLatch(1);
        activity.runOnUiThread(() -> activity.getBridge().getWebView().evaluateJavascript(script, result -> {value.set(result);latch.countDown();}));
        assertTrue("WebView evaluation timed out",latch.await(5,TimeUnit.SECONDS));
        return value.get();
    }
    @Test public void acceleratedTimerDeliversAllSixCues() throws Exception {
        Intent intent=new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity=(MainActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(intent);
        long deadline=System.currentTimeMillis()+30000;
        while(System.currentTimeMillis()<deadline && !"true".equals(evaluate("Boolean(window.meditationDebug?.startGongValidation)"))) Thread.sleep(100);
        assertEquals("Validation build must be installed", "true", evaluate("Boolean(window.meditationDebug?.startGongValidation)"));
        evaluate("window.meditationDebug.startGongValidation(); 'started'");
        deadline=System.currentTimeMillis()+320000;
        String status="";
        while(System.currentTimeMillis()<deadline) {
            status=evaluate("window.meditationDebug.gongValidation?.status");
            if(status.equals("\"passed\"") || status.equals("\"failed\"")) break;
            Thread.sleep(250);
        }
        String message=evaluate("window.meditationDebug.gongValidation?.message");
        assertEquals("Native validation: "+message,"\"passed\"",status);
        assertTrue(message,message.contains("15m: 1 strike"));
        for(int count=2;count<=6;count++) assertTrue(message,message.contains((count*15)+"m: "+count));
        assertEquals("0",evaluate("document.getElementById('timer').textContent === '00:00' ? 0 : 1"));
    }
    private double energy(ByteBuffer data,int rate,double seconds) {
        double sum=0;
        int start=(int)(seconds*rate),count=rate/4;
        for(int i=0;i<count;i++){double sample=data.getShort(44+2*(start+i));sum+=sample*sample;}
        return sum/count;
    }
    @Test public void twoStrikeCueArrivesWhileAppIsBackgrounded() throws Exception {
        Intent intent=new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity=(MainActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(intent);
        long deadline=System.currentTimeMillis()+30000;
        while(System.currentTimeMillis()<deadline && !"true".equals(evaluate("Boolean(window.meditationDebug?.prepareBackgroundCue)"))) Thread.sleep(100);
        evaluate("window.meditationDebug.prepareBackgroundCue(); 'started'");
        deadline=System.currentTimeMillis()+5000;
        while(System.currentTimeMillis()<deadline && !"true".equals(evaluate("window.meditationDebug.backgroundCueReady"))) Thread.sleep(100);
        assertEquals("true",evaluate("window.meditationDebug.backgroundCueReady"));
        activity.runOnUiThread(() -> activity.moveTaskToBack(true));
        NotificationManager manager=InstrumentationRegistry.getInstrumentation().getTargetContext().getSystemService(NotificationManager.class);
        boolean delivered=false;
        deadline=System.currentTimeMillis()+15000;
        while(System.currentTimeMillis()<deadline && !delivered) {
            for(StatusBarNotification notification:manager.getActiveNotifications()) {
                if(notification.getId()==711800) {
                    delivered=true;
                    assertEquals("gong_v10_2",notification.getNotification().getChannelId());
                    assertTrue(manager.getNotificationChannel("gong_v10_2").getSound().toString().endsWith("/gong_2"));
                }
            }
            if(!delivered)Thread.sleep(100);
        }
        assertTrue("30-minute cue must arrive while app is backgrounded",delivered);
        // Let the whole two-strike sound finish before cleanup.
        Thread.sleep(22500);
        evaluate("window.meditationDebug.discardTimer(); 'discarded'");
    }
    @Test public void packagedSoundsContainOneThroughSixStrikes() throws Exception {
        int[] files={R.raw.gong,R.raw.gong_2,R.raw.gong_3,R.raw.gong_4,R.raw.gong_5,R.raw.gong_6};
        for(int i=0;i<files.length;i++) {
            byte[] bytes;
            try(InputStream input=InstrumentationRegistry.getInstrumentation().getTargetContext().getResources().openRawResource(files[i])) { bytes=input.readAllBytes(); }
            ByteBuffer data=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
            int rate=data.getInt(24),seconds=data.getInt(40)/2/rate;
            assertEquals(15+i*7,seconds);
            assertTrue(energy(data,rate,.1)>1e6);
            List<Integer> attacks=new ArrayList<>();
            for(int s=1;s<seconds-1;s++) if(energy(data,rate,s)>energy(data,rate,s-.5)*4) attacks.add(s);
            assertEquals(i,attacks.size());
            for(int n=0;n<i;n++) assertEquals(Integer.valueOf((n+1)*7),attacks.get(n));
        }
    }
}
