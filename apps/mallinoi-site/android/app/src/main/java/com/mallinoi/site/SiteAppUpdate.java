package com.mallinoi.site;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;
import androidx.core.content.pm.PackageInfoCompat;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.install.model.UpdateAvailability;
import java.util.concurrent.TimeUnit;

final class SiteAppUpdate {
    static final String OFFERED_VERSION = "offered_update_version";
    static final String OPEN_UPDATE = "com.mallinoi.site.OPEN_UPDATE";
    static final String DEFER_UPDATE = "com.mallinoi.site.DEFER_UPDATE";
    private static final String UPDATE_CHANNEL = "mallinoi_app_updates";
    private static final String UPDATE_NOTIFICATION = "app_update";
    private static final long CHECK_INTERVAL = TimeUnit.MINUTES.toMillis(5);
    private static final long RETRY_INTERVAL = TimeUnit.MINUTES.toMillis(1);
    private static final long DEFER_INTERVAL = TimeUnit.HOURS.toMillis(24);
    private static final long LOOKUP_TIMEOUT = TimeUnit.SECONDS.toMillis(15);

    private final Context context;
    private final SharedPreferences preferences;
    private final long installedVersion;
    private final Handler main = new Handler(Looper.getMainLooper());
    private AppUpdateManager updateManager;
    private Runnable lookupTimeout;
    private Runnable launcherChanged;
    private boolean siteVisible;
    private long nextCheckAt;
    private int availableVersion;
    private int openedVersion;
    private long openedUntil;

    SiteAppUpdate(Context context) {
        this.context = context;
        preferences = context.getSharedPreferences("site_app_update", Context.MODE_PRIVATE);
        installedVersion = installedVersion(context);
        if (preferences.getInt("active_notification_version", 0) <= installedVersion) {
            clearNotification();
        }
    }

    private static long installedVersion(Context context) {
        try {
            return PackageInfoCompat.getLongVersionCode(
                context.getPackageManager().getPackageInfo(context.getPackageName(), 0));
        } catch (PackageManager.NameNotFoundException unavailable) {
            return Long.MAX_VALUE;
        }
    }

    void check() {
        if (isChecking() || SystemClock.elapsedRealtime() < nextCheckAt) return;
        if (updateManager == null) updateManager = AppUpdateManagerFactory.create(context);
        availableVersion = 0;

        Runnable timeout = () -> finishLookup(0, RETRY_INTERVAL, false);
        lookupTimeout = timeout;
        main.postDelayed(timeout, LOOKUP_TIMEOUT);
        updateManager.getAppUpdateInfo().addOnCompleteListener(task -> {
            if (lookupTimeout != timeout) return;
            if (!task.isSuccessful()) {
                finishLookup(0, RETRY_INTERVAL, false);
                return;
            }
            var info = task.getResult();
            int availability = info.updateAvailability();
            int version = availability == UpdateAvailability.UPDATE_AVAILABLE
                ? info.availableVersionCode() : 0;
            finishLookup(version, availability == UpdateAvailability.UNKNOWN
                ? RETRY_INTERVAL : CHECK_INTERVAL,
                availability == UpdateAvailability.UPDATE_NOT_AVAILABLE);
        });
    }

    private void finishLookup(int version, long interval, boolean unavailable) {
        main.removeCallbacks(lookupTimeout);
        lookupTimeout = null;
        availableVersion = version;
        nextCheckAt = SystemClock.elapsedRealtime() + interval;
        if (unavailable) clearNotification();
        if (launcherChanged != null) launcherChanged.run();
        notifyIfSiteVisible();
    }

    boolean isChecking() {
        return lookupTimeout != null;
    }

    int offeredVersion() {
        if (availableVersion <= installedVersion) return 0;
        if (availableVersion == openedVersion && SystemClock.elapsedRealtime() < openedUntil) return 0;
        if (preferences.getInt("version", 0) == availableVersion
            && preferences.getLong("resume_at", 0) > System.currentTimeMillis()) {
            return 0;
        }
        return availableVersion;
    }

    void listenToLauncher(Runnable changed) {
        launcherChanged = changed;
    }

    void stopListeningToLauncher(Runnable changed) {
        if (launcherChanged == changed) launcherChanged = null;
    }

    void onSiteShown() {
        siteVisible = true;
        check();
        notifyIfSiteVisible();
    }

    void onSiteHidden() {
        siteVisible = false;
    }

    private void notifyIfSiteVisible() {
        if (!siteVisible || launcherChanged != null) return;
        int version = offeredVersion();
        if (version <= 0 || version == preferences.getInt("notified_version", 0)) return;

        NotificationManager manager = notifications();
        if ((Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) || !manager.areNotificationsEnabled()) return;

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            String title = context.getString(R.string.app_update_title);
            manager.createNotificationChannel(new NotificationChannel(UPDATE_CHANNEL, title,
                NotificationManager.IMPORTANCE_HIGH));
            if (manager.getNotificationChannel(UPDATE_CHANNEL).getImportance()
                == NotificationManager.IMPORTANCE_NONE) return;
            builder = new Notification.Builder(context, UPDATE_CHANNEL).setTimeoutAfter(DEFER_INTERVAL);
        } else {
            builder = new Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH);
        }

        PendingIntent open = notificationAction(OPEN_UPDATE, version);
        PendingIntent defer = notificationAction(DEFER_UPDATE, version);
        Notification notification = builder
            .setSmallIcon(R.drawable.site_notification_icon)
            .setContentTitle(context.getString(R.string.app_update_title))
            .setContentText(context.getString(R.string.app_update_message))
            .setContentIntent(open)
            .setAutoCancel(true)
            .addAction(new Notification.Action.Builder(null, context.getString(R.string.app_update_open), open).build())
            .addAction(new Notification.Action.Builder(null, context.getString(R.string.app_update_later), defer).build())
            .build();
        try {
            manager.notify(UPDATE_NOTIFICATION, 1, notification);
            preferences.edit()
                .putInt("notified_version", version)
                .putInt("active_notification_version", version)
                .apply();
        } catch (SecurityException permissionChanged) {
            // The notification permission may have changed after the check.
        }
    }

    private PendingIntent notificationAction(String action, int version) {
        Intent intent = new Intent(context, SiteAppUpdateActionActivity.class).setAction(action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(OFFERED_VERSION, version);
        return PendingIntent.getActivity(context, version, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private NotificationManager notifications() {
        return context.getSystemService(NotificationManager.class);
    }

    boolean isNotificationFor(int version) {
        return version > installedVersion && preferences.getInt("active_notification_version", 0) == version;
    }

    void dismissNotification(int version) {
        if (isNotificationFor(version)) clearNotification();
    }

    private void clearNotification() {
        if (preferences.getInt("active_notification_version", 0) <= 0) return;
        notifications().cancel(UPDATE_NOTIFICATION, 1);
        preferences.edit().remove("active_notification_version").apply();
    }

    void postpone(int version) {
        if (version <= installedVersion) return;
        preferences.edit()
            .putInt("version", version)
            .putLong("resume_at", System.currentTimeMillis() + DEFER_INTERVAL)
            .apply();
        dismissNotification(version);
    }

    void openPlayStore(Activity activity, int version) {
        Uri listing = Uri.parse("https://play.google.com/store/apps/details?id=" + activity.getPackageName());
        Intent intent = new Intent(Intent.ACTION_VIEW, listing);
        try {
            activity.startActivity(intent.setPackage("com.android.vending"));
        } catch (ActivityNotFoundException noPlayStore) {
            try {
                activity.startActivity(intent.setPackage(null));
            } catch (ActivityNotFoundException noBrowser) {
                Toast.makeText(activity, R.string.app_update_store_unavailable, Toast.LENGTH_SHORT).show();
                return;
            }
        }
        // Returning without installing should not postpone the update for a full day.
        openedVersion = version;
        openedUntil = SystemClock.elapsedRealtime() + RETRY_INTERVAL;
        dismissNotification(version);
    }
}
