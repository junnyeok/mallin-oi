package com.mallinoi.site;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class SiteMessagingService extends FirebaseMessagingService {
    static final String OPEN_NOTIFICATION = "com.mallinoi.site.OPEN_NOTIFICATION";
    static final String NOTIFICATION_PATH = "notification_path";

    @Override
    public void onNewToken(String token) {
        new SitePushRegistration(this).refreshTokenIfNeeded(token);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        SiteApplication app = (SiteApplication) getApplication();
        if (app.isInUse() || !SitePushRegistration.canShowNotifications(this)
            || !new SitePushRegistration(this).hasBinding()) return;
        Map<String, String> data = message.getData();
        String group = data.get("group_id");
        String title = data.get("title");
        String body = data.get("body");
        if (group == null || group.isEmpty() || group.length() > 200
            || title == null || title.trim().isEmpty() || body == null) return;

        String path = SiteNotificationRoute.trustedPath(data.get("path"));
        Uri identity = new Uri.Builder().scheme("mallinoisite-notification").authority("group").appendPath(group).build();
        Intent tap = new Intent(this, MainActivity.class).setAction(OPEN_NOTIFICATION).setData(identity)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(NOTIFICATION_PATH, path);
        PendingIntent pendingTap = PendingIntent.getActivity(this, 0, tap,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        SitePushRegistration.ensureChannel(this);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, SitePushRegistration.CHANNEL_ID) : new Notification.Builder(this);
        Notification notification = builder
            .setSmallIcon(R.drawable.site_notification_icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(pendingTap)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setCategory(Notification.CATEGORY_SOCIAL)
            .setDefaults(Notification.DEFAULT_ALL)
            .build();

        try {
            getSystemService(NotificationManager.class).notify(group, 1, notification);
        } catch (SecurityException permissionChanged) {
            // Notification permission may have been removed after the initial check.
        }
    }
}
