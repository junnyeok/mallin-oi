package com.mallinoi.site;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.os.Bundle;
import android.os.PowerManager;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Set;

public final class SiteApplication extends Application implements Application.ActivityLifecycleCallbacks {
    private final Set<Activity> visibleActivities = Collections.newSetFromMap(new IdentityHashMap<>());
    private volatile int visibleActivityCount;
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

    boolean isInUse() {
        PowerManager power = getSystemService(PowerManager.class);
        KeyguardManager lockScreen = getSystemService(KeyguardManager.class);
        return visibleActivityCount > 0 && power.isInteractive() && !lockScreen.isDeviceLocked();
    }

    @Override public void onActivityCreated(Activity activity, Bundle state) {}

    @Override
    public void onActivityStarted(Activity activity) {
        visibleActivities.add(activity);
        visibleActivityCount = visibleActivities.size();
    }

    @Override
    public void onActivityResumed(Activity activity) {
        if (activity instanceof SiteWebActivity) appUpdate.onSiteShown();
    }

    @Override
    public void onActivityPaused(Activity activity) {
        if (activity instanceof SiteWebActivity) appUpdate.onSiteHidden();
    }

    @Override
    public void onActivityStopped(Activity activity) {
        visibleActivities.remove(activity);
        visibleActivityCount = visibleActivities.size();
    }

    @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
    @Override public void onActivityDestroyed(Activity activity) {}
}
