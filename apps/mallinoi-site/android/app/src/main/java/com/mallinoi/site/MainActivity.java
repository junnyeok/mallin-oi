package com.mallinoi.site;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import androidx.browser.customtabs.CustomTabsIntent;

public final class MainActivity extends Activity {
    static final Uri HOME = Uri.parse("https://mallin-oi.com/");
    private static final Uri PROFILE = Uri.withAppendedPath(HOME, "profile.html");
    private SiteAppUpdate appUpdate;
    private SitePushRegistration pushRegistration;
    private Uri pendingDestination;
    private boolean askingPermission;
    private boolean permissionAskedThisLaunch;
    private boolean launcherResumed;
    private boolean updateResumed;
    private int browserRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.site_launcher);
        pushRegistration = new SitePushRegistration(this);
        if (savedInstanceState != null) {
            askingPermission = savedInstanceState.getBoolean("asking_permission");
            permissionAskedThisLaunch = savedInstanceState.getBoolean("permission_asked_this_launch");
        }
        boolean firstLaunch = savedInstanceState == null;
        if (firstLaunch) pendingDestination = destinationFrom(getIntent());
        showOpening(firstLaunch && pendingDestination == null);
        appUpdate = new SiteAppUpdate(this, firstLaunch && pendingDestination == null,
            () -> openSite(HOME, true));
        findViewById(R.id.open_site).setOnClickListener(view -> {
            appUpdate.leaveLauncher();
            openSite(HOME, true);
        });
        findViewById(R.id.open_offline_articles).setOnClickListener(view -> {
            browserRequest++;
            appUpdate.leaveLauncher();
            startActivity(new Intent(this, OfflineArticlesActivity.class));
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri destination = destinationFrom(intent);
        if (destination != null) {
            pendingDestination = destination;
            if (launcherResumed && !askingPermission) openPendingDestination();
        }
    }

    private static Uri destinationFrom(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && "mallinoisite://profile".equals(intent.getDataString())) {
            return PROFILE;
        }
        if (SiteMessagingService.OPEN_NOTIFICATION.equals(intent.getAction())) {
            String path = SiteNotificationRoute.trustedPath(intent.getStringExtra(SiteMessagingService.NOTIFICATION_PATH));
            return Uri.parse("https://" + HOME.getHost() + path);
        }
        return null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        launcherResumed = true;
        if (askingPermission || isFinishing()) return;
        if (!permissionAskedThisLaunch && pushRegistration.requestFirstPermission(this)) {
            permissionAskedThisLaunch = true;
            askingPermission = true;
            return;
        }
        resumeLauncher();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != SitePushRegistration.PERMISSION_REQUEST) return;
        askingPermission = false;
        if (grantResults.length > 0) pushRegistration.recordPermissionDecision();
        if (launcherResumed && !isFinishing()) resumeLauncher();
    }

    private void resumeLauncher() {
        if (updateResumed) return;
        updateResumed = true;
        pushRegistration.syncPermission();
        if (pendingDestination != null) {
            openPendingDestination();
        } else {
            appUpdate.onResume();
        }
    }

    private void openPendingDestination() {
        Uri destination = pendingDestination;
        pendingDestination = null;
        appUpdate.leaveLauncher();
        openSite(destination, false);
    }

    @Override
    protected void onPause() {
        launcherResumed = false;
        updateResumed = false;
        appUpdate.onPause();
        showOpening(false);
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("asking_permission", askingPermission);
        state.putBoolean("permission_asked_this_launch", permissionAskedThisLaunch);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onDestroy() {
        appUpdate.onDestroy();
        super.onDestroy();
    }

    private void showOpening(boolean opening) {
        findViewById(R.id.home_launch_progress).setVisibility(opening ? View.VISIBLE : View.GONE);
        findViewById(R.id.open_site).setVisibility(opening ? View.GONE : View.VISIBLE);
        findViewById(R.id.open_offline_articles).setVisibility(opening ? View.GONE : View.VISIBLE);
    }

    private void openSite(Uri destination, boolean offerPairing) {
        int currentRequest = ++browserRequest;
        if (HOME.equals(destination)) showOpening(true);
        if (offerPairing) {
            pushRegistration.prepareBrowserUri(destination, uri -> launchSite(uri, currentRequest));
        } else {
            launchSite(destination, currentRequest);
        }
    }

    private void launchSite(Uri destination, int request) {
        SiteApplication app = (SiteApplication) getApplication();
        app.whenBrowserReady(() -> {
            if (request != browserRequest || !launcherResumed || isFinishing() || isDestroyed()) return;
            View error = findViewById(R.id.browser_error);
            error.setVisibility(View.GONE);
            try {
                openInBrowser(this, destination);
            } catch (ActivityNotFoundException unavailable) {
                showOpening(false);
                error.setVisibility(View.VISIBLE);
            }
        });
    }

    static void openInBrowser(Activity activity, Uri destination) {
        if (HOME.getScheme().equals(destination.getScheme())
            && HOME.getAuthority().equals(destination.getAuthority())) {
            destination = destination.buildUpon().appendQueryParameter("_app_launch", "android").build();
        }
        // Chrome supplies the current address as data when it sends this explicit intent.
        int mutableFlag = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        PendingIntent save = PendingIntent.getActivity(activity, 0,
            new Intent(activity, SaveOfflineArticleActivity.class), mutableFlag);
        PendingIntent library = PendingIntent.getActivity(activity, 1,
            new Intent(activity, OfflineArticlesActivity.class), PendingIntent.FLAG_IMMUTABLE);
        SiteApplication app = (SiteApplication) activity.getApplication();
        CustomTabsIntent tab = new CustomTabsIntent.Builder(app.browserSession())
            .setUrlBarHidingEnabled(true)
            .addMenuItem(activity.getString(R.string.save_offline_article), save)
            .addMenuItem(activity.getString(R.string.offline_articles), library)
            .build();
        tab.launchUrl(activity, destination);
    }
}
