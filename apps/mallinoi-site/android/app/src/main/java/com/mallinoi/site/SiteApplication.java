package com.mallinoi.site;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.content.ComponentName;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Set;

public final class SiteApplication extends Application implements Application.ActivityLifecycleCallbacks {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Set<Activity> visibleActivities = Collections.newSetFromMap(new IdentityHashMap<>());
    private volatile int visibleActivityCount;
    private volatile boolean browserVisible;
    private CustomTabsSession browserSession;
    private CustomTabsCallback browserCallback;
    private boolean browserConnecting;
    private SiteAppUpdate appUpdate;

    @Override
    public void onCreate() {
        super.onCreate();
        appUpdate = new SiteAppUpdate(this);
        registerActivityLifecycleCallbacks(this);
    }

    SiteAppUpdate appUpdate() {
        return appUpdate;
    }

    private void prepareBrowser() {
        if (browserSession != null || browserConnecting) return;
        String browserPackage = CustomTabsClient.getPackageName(this, null);
        if (browserPackage == null) return;
        browserConnecting = CustomTabsClient.bindCustomTabsService(this, browserPackage,
            new CustomTabsServiceConnection() {
                @Override
                public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                    client.warmup(0);
                    browserCallback = new CustomTabsCallback() {
                        @Override
                        public void onNavigationEvent(int event, Bundle extras) {
                            if (browserCallback != this) return;
                            if (event == TAB_SHOWN) {
                                browserVisible = true;
                                appUpdate.onTabShown();
                            } else if (event == TAB_HIDDEN) {
                                browserVisible = false;
                                appUpdate.onTabHidden();
                            }
                        }
                    };
                    browserSession = client.newSession(browserCallback);
                    browserConnecting = false;
                }

                @Override
                public void onServiceDisconnected(ComponentName name) {
                    browserVisible = false;
                    appUpdate.onTabHidden();
                    browserCallback = null;
                    browserSession = null;
                    // Android retains the binding and can reconnect the service.
                    browserConnecting = true;
                }
            });
    }

    void whenBrowserReady(Runnable launch) {
        prepareBrowser();
        if (browserSession == null && browserConnecting) {
            // A short head start lets notification routes use the session even on a cold launch.
            main.postDelayed(launch, 300);
        } else {
            launch.run();
        }
    }

    CustomTabsSession browserSession() {
        return browserSession;
    }

    boolean isInUse() {
        PowerManager power = getSystemService(PowerManager.class);
        KeyguardManager lockScreen = getSystemService(KeyguardManager.class);
        return (visibleActivityCount > 0 || browserVisible) && power.isInteractive()
            && !lockScreen.isDeviceLocked();
    }

    @Override public void onActivityCreated(Activity activity, Bundle state) {}

    @Override
    public void onActivityStarted(Activity activity) {
        visibleActivities.add(activity);
        visibleActivityCount = visibleActivities.size();
        prepareBrowser();
    }

    @Override public void onActivityResumed(Activity activity) {}
    @Override public void onActivityPaused(Activity activity) {}

    @Override
    public void onActivityStopped(Activity activity) {
        visibleActivities.remove(activity);
        visibleActivityCount = visibleActivities.size();
    }

    @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
    @Override public void onActivityDestroyed(Activity activity) {}
}
