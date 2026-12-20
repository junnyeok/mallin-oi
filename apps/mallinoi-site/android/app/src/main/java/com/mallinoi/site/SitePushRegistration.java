package com.mallinoi.site;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.IOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

final class SitePushRegistration {
    static final String CHANNEL_ID = "mallinoi_community";
    static final int PERMISSION_REQUEST = 182;
    private static final long PAIR_LIFETIME = TimeUnit.MINUTES.toMillis(5);
    private static final int OPEN_SITE_TIMEOUT = 3500;
    private static final Executor requests = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());

    private final Context context;
    private final SharedPreferences state;

    SitePushRegistration(Context context) {
        this.context = context.getApplicationContext();
        state = this.context.getSharedPreferences("mallinoi_push", Context.MODE_PRIVATE);
        prepareWebViewInstallation();
    }

    private void prepareWebViewInstallation() {
        synchronized (SitePushRegistration.class) {
            if (state.getBoolean("webview_installation", false)) return;
            // Chrome and the new WebView have separate login sessions. Never keep receiving
            // the previous browser's account notifications while a new account signs in.
            state.edit().putBoolean("webview_installation", true)
                .putBoolean("legacy_binding_pending", state.getBoolean("bound", false))
                .putBoolean("bound", false).remove("token").remove("paused_on_server")
                .remove("pair_code").remove("pair_created").remove("pending_token").commit();
        }
    }

    private void disableLegacyBinding() {
        if (!state.getBoolean("legacy_binding_pending", false)) return;
        Installation install = readInstallation(false);
        if (install == null) {
            state.edit().remove("legacy_binding_pending").apply();
            return;
        }
        try {
            if (rpc("disable_mallinoi_push_installation", credentialPayload(install))) {
                state.edit().remove("legacy_binding_pending").apply();
            }
        } catch (JSONException unexpected) {
            // The legacy binding remains locally suppressed until a new pairing succeeds.
        }
    }

    boolean requestFirstPermission(Activity activity) {
        if (Build.VERSION.SDK_INT < 33 || !hasFirebase() || state.getBoolean("permission_decided", false)) {
            return false;
        }
        if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
            recordPermissionDecision();
            return false;
        }
        activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISSION_REQUEST);
        return true;
    }

    void recordPermissionDecision() {
        state.edit().putBoolean("permission_decided", true).apply();
    }

    void syncPermission() {
        if (state.getBoolean("legacy_binding_pending", false)) requests.execute(this::disableLegacyBinding);
        if (!hasFirebase()) return;
        ensureChannel(context);
        boolean allowed = canShowNotifications(context);
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        if (allowed != messaging.isAutoInitEnabled()) messaging.setAutoInitEnabled(allowed);
        if (!state.getBoolean("bound", false)) return;
        if (allowed) {
            messaging.getToken().addOnSuccessListener(token ->
                requests.execute(() -> refreshTokenIfNeeded(token)));
        } else if (!state.getBoolean("paused_on_server", false)) {
            requests.execute(this::pauseDelivery);
        }
    }

    boolean hasBinding() {
        return state.getBoolean("bound", false);
    }

    void prepareBrowserUri(Uri destination, Consumer<Uri> callback) {
        prepareBrowserUri(destination, false, callback);
    }

    void prepareBrowserUri(Uri destination, boolean forceNewPair, Consumer<Uri> callback) {
        if (!hasFirebase() || !canShowNotifications(context) || destination.getFragment() != null) {
            callback.accept(destination);
            return;
        }
        AtomicBoolean finished = new AtomicBoolean();
        Runnable fallback = () -> {
            if (finished.compareAndSet(false, true)) callback.accept(destination);
        };
        main.postDelayed(fallback, OPEN_SITE_TIMEOUT);
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful()) {
                main.removeCallbacks(fallback);
                fallback.run();
                return;
            }
            requests.execute(() -> {
                if (forceNewPair) clearPendingPair();
                Uri paired = pairingUri(destination, task.getResult());
                main.post(() -> {
                    main.removeCallbacks(fallback);
                    if (finished.compareAndSet(false, true)) callback.accept(paired);
                });
            });
        });
    }

    private void clearPendingPair() {
        state.edit().remove("pair_code").remove("pair_created").remove("pending_token").apply();
    }

    void disconnectWebViewBinding() {
        boolean needsDisable = hasBinding() || state.getBoolean("legacy_binding_pending", false)
            || state.getString("pair_code", null) != null;
        state.edit().putBoolean("bound", false).putBoolean("legacy_binding_pending", needsDisable)
            .remove("token").remove("paused_on_server").remove("pair_code").remove("pair_created")
            .remove("pending_token").apply();
        if (needsDisable) requests.execute(this::disableLegacyBinding);
    }

    private Uri pairingUri(Uri destination, String token) {
        if (!canShowNotifications(context)) return destination;
        disableLegacyBinding();
        Installation install = readInstallation(true);
        if (install == null) return destination;
        String code = freshPairCode();
        if (code == null || !token.equals(state.getString("pending_token", ""))) {
            code = UUID.randomUUID().toString();
            try {
                JSONObject request = credentialPayload(install)
                    .put("p_pair_code", code)
                    .put("p_platform", "android")
                    .put("p_token", token)
                    .put("p_environment", "production");
                if (!rpc("begin_mallinoi_push_pairing", request)) return destination;
            } catch (JSONException unexpected) {
                return destination;
            }
            if (!state.edit().putString("pair_code", code)
                .putString("pending_token", token)
                .putLong("pair_created", System.currentTimeMillis()).commit()) return destination;
        }
        return destination.buildUpon()
            .fragment("mallinoi-push=" + code + "&installation=" + install.id).build();
    }

    static boolean isPairingLink(Intent intent) {
        Uri uri = intent.getData();
        return Intent.ACTION_VIEW.equals(intent.getAction()) && uri != null
            && "mallinoisite".equals(uri.getScheme()) && "push-pair".equals(uri.getHost());
    }

    void completePairing(Intent intent, Runnable done) {
        Uri uri = intent.getData();
        if (!isPairingLink(intent) || uri == null || uri.getFragment() != null
            || !"push-pair".equals(uri.getAuthority())
            || (uri.getPath() != null && !uri.getPath().isEmpty())) {
            done.run();
            return;
        }
        List<String> codes = uri.getQueryParameters("code");
        List<String> proofs = uri.getQueryParameters("proof");
        if (uri.getQueryParameterNames().size() != 2 || codes.size() != 1 || proofs.size() != 1
            || !isUuid(codes.get(0)) || !isUuid(proofs.get(0))) {
            done.run();
            return;
        }
        String code = codes.get(0);
        String proof = proofs.get(0);
        requests.execute(() -> {
            try {
                confirmPairing(code, proof);
            } finally {
                main.post(done);
            }
        });
    }

    private void confirmPairing(String code, String proof) {
        if (!code.equals(freshPairCode()) || !canShowNotifications(context)) return;
        Installation install = readInstallation(false);
        if (install == null) return;
        try {
            JSONObject request = credentialPayload(install).put("p_pair_code", code).put("p_claim_proof", proof);
            if (!rpc("complete_android_mallinoi_push_pairing", request)) return;
            if (!code.equals(freshPairCode())) return;
            state.edit().putBoolean("bound", true).putBoolean("paused_on_server", false)
                .putString("token", state.getString("pending_token", ""))
                .remove("legacy_binding_pending").remove("pair_code").remove("pair_created")
                .remove("pending_token").commit();
        } catch (JSONException unexpected) {
            // JSONObject accepts all validated string values.
        }
    }

    void refreshTokenIfNeeded(String token) {
        if (token == null || token.isEmpty() || !state.getBoolean("bound", false)
            || !canShowNotifications(context)
            || (token.equals(state.getString("token", "")) && !state.getBoolean("paused_on_server", false))) return;
        Installation install = readInstallation(false);
        if (install == null) return;
        try {
            if (rpc("refresh_mallinoi_push_token", credentialPayload(install).put("p_token", token))) {
                state.edit().putString("token", token).putBoolean("paused_on_server", false).apply();
            }
        } catch (JSONException unexpected) {
            // JSONObject accepts all validated string values.
        }
    }

    private void pauseDelivery() {
        if (canShowNotifications(context)) return;
        Installation install = readInstallation(false);
        if (install == null) return;
        try {
            if (rpc("disable_mallinoi_push_installation", credentialPayload(install))) {
                state.edit().putBoolean("paused_on_server", true)
                    .remove("pair_code").remove("pair_created").remove("pending_token").apply();
            }
        } catch (JSONException unexpected) {
            // JSONObject accepts all validated string values.
        }
    }

    private boolean hasFirebase() {
        return !FirebaseApp.getApps(context).isEmpty();
    }

    private String freshPairCode() {
        long age = System.currentTimeMillis() - state.getLong("pair_created", 0);
        return age >= 0 && age < PAIR_LIFETIME ? state.getString("pair_code", null) : null;
    }

    private static boolean isUuid(String input) {
        try {
            return UUID.fromString(input).toString().equals(input);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private Installation readInstallation(boolean create) {
        synchronized (SitePushRegistration.class) {
            String id = state.getString("installation_id", null);
            String secret = state.getString("installation_secret", null);
            if (id != null && secret != null) return new Installation(id, secret);
            if (!create) return null;
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            id = UUID.randomUUID().toString();
            secret = Base64.encodeToString(random, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            if (!state.edit().putString("installation_id", id).putString("installation_secret", secret).commit()) {
                return null;
            }
            return new Installation(id, secret);
        }
    }

    private static JSONObject credentialPayload(Installation install) throws JSONException {
        return new JSONObject().put("p_installation_id", install.id).put("p_installation_secret", install.secret);
    }

    private static boolean rpc(String method, JSONObject request) {
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) new URL(SiteBackend.REST_URL + "/rpc/" + method).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(2500);
            connection.setReadTimeout(2500);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("apikey", SiteBackend.PUBLISHABLE_KEY);
            connection.setRequestProperty("Authorization", "Bearer " + SiteBackend.PUBLISHABLE_KEY);
            connection.setDoOutput(true);
            byte[] body = request.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(body.length);
            try (var output = connection.getOutputStream()) {
                output.write(body);
            }
            int status = connection.getResponseCode();
            return status >= 200 && status < 300;
        } catch (IOException unreachable) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    static boolean canShowNotifications(Context context) {
        if (Build.VERSION.SDK_INT >= 33
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(
            CHANNEL_ID, context.getString(R.string.site_notification_channel), NotificationManager.IMPORTANCE_DEFAULT
        ));
    }

    private static final class Installation {
        final String id;
        final String secret;

        Installation(String id, String secret) {
            this.id = id;
            this.secret = secret;
        }
    }
}
