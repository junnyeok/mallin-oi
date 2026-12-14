package com.mallinoi.site;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import androidx.browser.customtabs.CustomTabsIntent;

public final class MainActivity extends Activity {
    static final Uri HOME = Uri.parse("https://mallin-oi.com/");
    private static final Uri PROFILE = Uri.withAppendedPath(HOME, "profile.html");
    private static final long UPDATE_NAVIGATION_DELAY = 2000;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable initialNavigation = this::openInitialSite;
    private final Runnable updateChanged = this::onUpdateChanged;
    private SiteAppUpdate appUpdate;
    private SitePushRegistration pushRegistration;
    private AlertDialog updateDialog;
    private int updateDialogVersion;
    private Uri pendingDestination;
    private boolean initialNavigationPending;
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
        appUpdate = ((SiteApplication) getApplication()).appUpdate();
        if (savedInstanceState != null) {
            askingPermission = savedInstanceState.getBoolean("asking_permission");
            permissionAskedThisLaunch = savedInstanceState.getBoolean("permission_asked_this_launch");
            initialNavigationPending = savedInstanceState.getBoolean("initial_navigation_pending");
            String destination = savedInstanceState.getString("pending_destination");
            if (destination != null) pendingDestination = Uri.parse(destination);
        } else {
            pendingDestination = destinationFrom(getIntent());
            initialNavigationPending = pendingDestination == null;
        }
        showOpening(initialNavigationPending);
        findViewById(R.id.open_site).setOnClickListener(view -> {
            leaveLauncher();
            openSite(HOME, true);
        });
        findViewById(R.id.open_offline_articles).setOnClickListener(view -> {
            browserRequest++;
            leaveLauncher();
            startActivity(new Intent(this, OfflineArticlesActivity.class));
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        appUpdate.check();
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
            appUpdate.listenToLauncher(updateChanged);
            appUpdate.check();
            onUpdateChanged();
            if (initialNavigationPending && updateDialog == null) {
                mainHandler.postDelayed(initialNavigation, UPDATE_NAVIGATION_DELAY);
            }
        }
    }

    private void openPendingDestination() {
        Uri destination = pendingDestination;
        pendingDestination = null;
        leaveLauncher();
        openSite(destination, false);
    }

    private void onUpdateChanged() {
        if (!launcherResumed || isFinishing()) return;
        int version = appUpdate.offeredVersion();
        if (updateDialog != null) {
            if (appUpdate.isChecking() || version == updateDialogVersion) return;
            updateDialog.setOnDismissListener(null);
            updateDialog.dismiss();
            updateDialog = null;
        }
        if (version > 0) {
            showUpdateDialog(version);
        } else if (!appUpdate.isChecking()) {
            openInitialSite();
        }
    }

    private void showUpdateDialog(int version) {
        mainHandler.removeCallbacks(initialNavigation);
        appUpdate.dismissNotification(version);
        updateDialogVersion = version;
        updateDialog = new AlertDialog.Builder(this)
            .setTitle(R.string.app_update_title)
            .setMessage(R.string.app_update_message)
            .setPositiveButton(R.string.app_update_open, (prompt, which) -> {
                leaveLauncher();
                showOpening(false);
                appUpdate.openPlayStore(this, version);
            })
            .setNegativeButton(R.string.app_update_later, (prompt, which) -> appUpdate.postpone(version))
            .setOnCancelListener(prompt -> appUpdate.postpone(version))
            .create();
        updateDialog.setOnDismissListener(prompt -> {
            updateDialog = null;
            openInitialSite();
        });
        updateDialog.show();
    }

    private void openInitialSite() {
        if (!launcherResumed || !initialNavigationPending || updateDialog != null) return;
        leaveLauncher();
        openSite(HOME, true);
    }

    private void leaveLauncher() {
        initialNavigationPending = false;
        stopWaitingForUpdate();
        if (updateDialog != null) updateDialog.dismiss();
    }

    private void stopWaitingForUpdate() {
        mainHandler.removeCallbacks(initialNavigation);
        appUpdate.stopListeningToLauncher(updateChanged);
    }

    @Override
    protected void onPause() {
        launcherResumed = false;
        updateResumed = false;
        stopWaitingForUpdate();
        showOpening(false);
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("asking_permission", askingPermission);
        state.putBoolean("permission_asked_this_launch", permissionAskedThisLaunch);
        state.putBoolean("initial_navigation_pending", initialNavigationPending);
        if (pendingDestination != null) state.putString("pending_destination", pendingDestination.toString());
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onDestroy() {
        leaveLauncher();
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
