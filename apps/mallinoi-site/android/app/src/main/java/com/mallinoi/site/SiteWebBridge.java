package com.mallinoi.site;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** Origin-restricted commands for the first-party site running inside the Android WebView. */
final class SiteWebBridge {
    private static final String ORIGIN = "https://mallin-oi.com";
    private static final String NATIVE_OBJECT = "MallinoiAndroidSite";
    private static final String AUTH_CALLBACK_PATH = "/account/social-callback.html";
    private static final String AUTH_RETURN_URI = "mallinoi://auth/callback";
    private static final String WEB_AUTH_RETURN_URI = ORIGIN + AUTH_CALLBACK_PATH;
    private static final String AUTHENTICATOR_PACKAGE = "com.google.android.apps.authenticator2";
    private static final String AUTHENTICATOR_STORE = "https://play.google.com/store/apps/details?id=" + AUTHENTICATOR_PACKAGE;
    private static final String PUSH_INTENT_FRAGMENT = "Intent;scheme=mallinoisite;package=com.mallinoi.site;end";
    private static final long AUTH_LIMIT_MS = 5 * 60_000;
    private static final Pattern UUID_PATTERN = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private final SiteWebActivity activity;
    private final WebView webView;
    private final SitePushRegistration pushRegistration;
    private final SharedPreferences authState;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable abandonedBrowser = this::cancelFallback;
    private ActivityResultLauncher<Intent> authLauncher;
    private ScriptHandler documentScript;
    private PendingReply pendingReply;
    private String browserPackage;
    private boolean usesAuthTab;
    private boolean fallbackPaused;
    private boolean notificationsAllowed;
    private boolean destroyed;

    SiteWebBridge(SiteWebActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        pushRegistration = new SitePushRegistration(activity);
        notificationsAllowed = SitePushRegistration.canShowNotifications(activity);
        authState = activity.getSharedPreferences("mallinoi_site_web_auth", Context.MODE_PRIVATE);
    }

    void install() {
        authLauncher = AuthTabIntent.registerActivityResultLauncher(activity, this::onAuthResult);
        browserPackage = CustomTabsClient.getPackageName(activity, null);
        usesAuthTab = browserPackage != null && CustomTabsClient.isAuthTabSupported(activity, browserPackage);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;

        Set<String> origins = Collections.singleton(ORIGIN);
        WebViewCompat.addWebMessageListener(webView, NATIVE_OBJECT, origins,
            (view, message, sourceOrigin, isMainFrame, reply) -> {
                if (isMainFrame && trustedOrigin(sourceOrigin) && !destroyed
                    && message.getType() == WebMessageCompat.TYPE_STRING) {
                    String text = message.getData();
                    if (text != null && text.length() <= 32_768) onMessage(text, reply);
                }
            });
        String returnUri = usesAuthTab ? AUTH_RETURN_URI : WEB_AUTH_RETURN_URI;
        documentScript = WebViewCompat.addDocumentStartJavaScript(webView, String.format(Locale.ROOT, """
            (() => {
              if (window !== window.top || location.origin !== 'https://mallin-oi.com') return;
              const transport = window.MallinoiAndroidSite;
              if (!transport || typeof transport.postMessage !== 'function') return;
              let next = 0;
              const pending = new Map();
              transport.onmessage = event => {
                let reply;
                try { reply = JSON.parse(event.data); } catch (_) { return; }
                const request = pending.get(reply.id);
                if (!request) return;
                pending.delete(reply.id);
                clearTimeout(request.timer);
                if (reply.error) request.reject(new Error(reply.error));
                else request.resolve(reply.value);
              };
              const bridge = Object.freeze({ platform: 'android', socialReturnUri: %s,
                postMessage(message) {
                  return new Promise((resolve, reject) => {
                    const id = ++next;
                    const timer = setTimeout(() => {
                      pending.delete(id);
                      reject(new Error('UNAVAILABLE'));
                    }, message?.action === 'authenticate' ? 305000 : 15000);
                    pending.set(id, { resolve, reject, timer });
                    try { transport.postMessage(JSON.stringify({ id, message })); }
                    catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
                  });
                }
              });
              window.webkit = window.webkit || {};
              window.webkit.messageHandlers = window.webkit.messageHandlers || {};
              window.webkit.messageHandlers.mallinoiSite = bridge;
              window.__MALLINOI_SITE_NATIVE_SHARE__ = true;
            })();
            """, JSONObject.quote(returnUri)), origins);
    }

    private void onMessage(String text, JavaScriptReplyProxy proxy) {
        try {
            JSONObject envelope = new JSONObject(text);
            int id = envelope.getInt("id");
            if (id < 1) return;
            JSONObject message = envelope.getJSONObject("message");
            PendingReply reply = new PendingReply(id, proxy);
            Uri current = currentPage();
            if (current == null) {
                reply.fail("UNAVAILABLE");
                return;
            }
            switch (message.optString("action")) {
                case "homeLaunchProgress" -> reply.send(true);
                case "androidPushState" -> androidPushState(message.optBoolean("forceNewPair"), reply);
                case "androidPushDisconnect" -> {
                    pushRegistration.disconnectWebViewBinding();
                    reply.send(true);
                }
                case "openOfflineLibrary" -> reply.send(open(new Intent(activity, OfflineArticlesActivity.class)));
                case "isOfflineArticleSaved" -> checkSaved(current, reply);
                case "saveOfflineArticle" -> saveOfflineArticle(current, reply);
                case "sharePost" -> sharePost(current, message, reply);
                case "openGoogleAuthenticator" -> reply.send(openAuthenticator(current));
                case "authenticate" -> authenticate(current, message, reply);
                default -> reply.fail("UNAVAILABLE");
            }
        } catch (JSONException malformed) {
            // Ignore malformed messages without treating their contents as intents or JavaScript.
        }
    }

    private void androidPushState(boolean forceNewPair, PendingReply reply) {
        pushRegistration.prepareBrowserUri(MainActivity.HOME, forceNewPair, destination -> {
            String fragment = destination.getFragment();
            if (fragment != null && fragment.regionMatches(true, 0, "mallinoi-push%3d", 0, "mallinoi-push%3d".length())) {
                fragment = Uri.decode(fragment);
            }
            if (fragment == null) {
                reply.send(JSONObject.NULL);
                return;
            }
            Uri parameters = Uri.parse(ORIGIN + "/?" + fragment);
            if (!parameters.getQueryParameterNames().equals(new HashSet<>(Arrays.asList("mallinoi-push", "installation")))) {
                reply.send(JSONObject.NULL);
                return;
            }
            List<String> codes = parameters.getQueryParameters("mallinoi-push");
            List<String> installations = parameters.getQueryParameters("installation");
            if (codes.size() != 1 || installations.size() != 1 || !validUuid(codes.get(0)) || !validUuid(installations.get(0))) {
                reply.send(JSONObject.NULL);
                return;
            }
            try {
                reply.send(new JSONObject().put("pairCode", codes.get(0)).put("installationId", installations.get(0)));
            } catch (JSONException unexpected) {
                reply.send(JSONObject.NULL);
            }
        });
    }

    private Uri currentPage() {
        String address = webView.getUrl();
        if (address == null) return null;
        Uri uri = Uri.parse(address);
        return trustedOrigin(uri) ? uri : null;
    }

    private static boolean trustedOrigin(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && "mallin-oi.com".equalsIgnoreCase(uri.getHost())
            && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private static String canonicalPost(Uri current) {
        if (!trustedOrigin(current) || !"/post.html".equals(current.getEncodedPath())) return null;
        List<String> ids = current.getQueryParameters("id");
        if (ids.size() != 1) return null;
        String id = ids.get(0);
        if (!id.matches("[1-9][0-9]{0,18}")) return null;
        try {
            long numeric = Long.parseLong(id);
            return ORIGIN + "/post.html?id=" + numeric;
        } catch (NumberFormatException invalid) {
            return null;
        }
    }

    private void checkSaved(Uri current, PendingReply reply) {
        long id = OfflineArticles.articleId(canonicalPost(current));
        if (id <= 0) {
            reply.fail("UNAVAILABLE");
            return;
        }
        worker.execute(() -> {
            boolean saved;
            try (OfflineArticles articles = new OfflineArticles(activity)) {
                saved = articles.read(id) != null;
            } catch (RuntimeException inaccessible) {
                main.post(() -> reply.fail("UNAVAILABLE"));
                return;
            }
            main.post(() -> reply.send(saved));
        });
    }

    private void saveOfflineArticle(Uri current, PendingReply reply) {
        String canonical = canonicalPost(current);
        if (canonical == null) {
            reply.fail("UNAVAILABLE");
            return;
        }
        // The native downloader verifies that the post is public before saving it.
        reply.send(open(new Intent(activity, SaveOfflineArticleActivity.class).setData(Uri.parse(canonical))));
    }

    private void sharePost(Uri current, JSONObject message, PendingReply reply) {
        String canonical = canonicalPost(current);
        String title = message.optString("title", "");
        if (canonical == null || !canonical.equals(message.optString("url")) || title.length() > 4000) {
            reply.send(false);
            return;
        }
        Intent share = new Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, canonical).putExtra(Intent.EXTRA_SUBJECT, title);
        reply.send(open(Intent.createChooser(share, null)));
    }

    private boolean open(Intent intent) {
        try {
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }

    private boolean openAuthenticator(Uri current) {
        if (current == null || !("/mypage.html".equals(current.getEncodedPath())
            || "/account/mfa.html".equals(current.getEncodedPath()))) return false;
        Intent launch = activity.getPackageManager().getLaunchIntentForPackage(AUTHENTICATOR_PACKAGE);
        return (launch != null && open(launch))
            || open(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + AUTHENTICATOR_PACKAGE)))
            || open(new Intent(Intent.ACTION_VIEW, Uri.parse(AUTHENTICATOR_STORE)));
    }

    boolean handleNavigation(Uri uri) {
        if (uri == null) return false;
        if ("mallinoisite".equals(uri.getScheme()) && "auth-callback".equals(uri.getHost())) {
            if ("auth-callback".equals(uri.getAuthority()) && emptyPath(uri)
                && uri.getFragment() == null && uri.getQueryParameterNames().equals(Collections.singleton("request"))) {
                List<String> requests = uri.getQueryParameters("request");
                if (requests.size() == 1 && validPendingRequest(requests.get(0), false)) {
                    completeAuthentication(requests.get(0));
                    return true;
                }
            }
            return false;
        }
        if ("intent".equals(uri.getScheme()) && "push-pair".equals(uri.getAuthority())) {
            if (emptyPath(uri) && PUSH_INTENT_FRAGMENT.equals(uri.getFragment())
                && uri.getQueryParameterNames().equals(new HashSet<>(Arrays.asList("code", "proof")))) {
                List<String> codes = uri.getQueryParameters("code");
                List<String> proofs = uri.getQueryParameters("proof");
                if (codes.size() == 1 && proofs.size() == 1 && validUuid(codes.get(0)) && validUuid(proofs.get(0))) {
                    Uri pairing = new Uri.Builder().scheme("mallinoisite").authority("push-pair")
                        .appendQueryParameter("code", codes.get(0)).appendQueryParameter("proof", proofs.get(0)).build();
                    open(new Intent(Intent.ACTION_VIEW, pairing, activity, SitePushPairingActivity.class));
                }
            }
            return true;
        }
        if ("intent".equals(uri.getScheme()) && "totp".equals(uri.getAuthority())) {
            // Only the first-party MFA screen may open this fixed provider. Never parse arbitrary intent extras.
            String fragment = uri.getFragment();
            String expected = "Intent;scheme=otpauth;package=" + AUTHENTICATOR_PACKAGE
                + ";S.browser_fallback_url=" + AUTHENTICATOR_STORE + ";end";
            if (expected.equals(fragment) && "/".equals(uri.getEncodedPath()) && uri.getQuery() == null) {
                openAuthenticator(currentPage());
            }
            return true;
        }
        return false;
    }

    private static boolean emptyPath(Uri uri) {
        return uri.getEncodedPath() == null || uri.getEncodedPath().isEmpty();
    }

    private static boolean validUuid(String request) {
        return request != null && UUID_PATTERN.matcher(request).matches();
    }

    private static boolean validProviderUri(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || uri.getUserInfo() != null
            || (uri.getPort() != -1 && uri.getPort() != 443) || uri.getFragment() != null) return false;
        String provider;
        if ("accounts.google.com".equals(uri.getHost()) && "/o/oauth2/v2/auth".equals(uri.getEncodedPath())) {
            provider = "google";
        } else if ("kauth.kakao.com".equals(uri.getHost()) && "/oauth/authorize".equals(uri.getEncodedPath())) {
            provider = "kakao";
        } else if ("appleid.apple.com".equals(uri.getHost()) && "/auth/authorize".equals(uri.getEncodedPath())) {
            provider = "apple";
        } else {
            return false;
        }
        List<String> redirects = uri.getQueryParameters("redirect_uri");
        return redirects.size() == 1 && ("https://tfztkeihdqkfzwpilyky.supabase.co/functions/v1/social-auth/callback/"
            + provider).equals(redirects.get(0));
    }

    private void authenticate(Uri current, JSONObject message, PendingReply reply) {
        String path = current.getEncodedPath();
        // Login or account verification is the only first-party screen that starts a native social session.
        if (!("/login.html".equals(path) || "/account/verify.html".equals(path))) {
            reply.fail("PROVIDER_FAILED");
            return;
        }
        String request = message.optString("request");
        Uri provider = Uri.parse(message.optString("url"));
        if (!validUuid(request) || !validProviderUri(provider) || pendingReply != null) {
            reply.fail("PROVIDER_FAILED");
            return;
        }
        if (!authState.edit().putString("request", request).putLong("expires", System.currentTimeMillis() + AUTH_LIMIT_MS)
            .putBoolean("auth_tab", usesAuthTab).commit()) {
            reply.fail("PROVIDER_FAILED");
            return;
        }
        pendingReply = reply;
        fallbackPaused = false;
        try {
            if (usesAuthTab) {
                AuthTabIntent tab = new AuthTabIntent.Builder().build();
                tab.intent.setPackage(browserPackage);
                tab.launch(authLauncher, provider, "mallinoi");
            } else {
                // Older browsers complete on the ordinary HTTPS callback; the page offers the explicit app return link.
                CustomTabsIntent tab = new CustomTabsIntent.Builder().build();
                if (browserPackage != null) tab.intent.setPackage(browserPackage);
                tab.launchUrl(activity, provider);
            }
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            failAuthentication();
        }
    }

    private boolean validPendingRequest(String request, boolean authTab) {
        return validUuid(request) && request.equals(authState.getString("request", ""))
            && authState.getBoolean("auth_tab", false) == authTab && authState.getLong("expires", 0) > System.currentTimeMillis();
    }

    private static String callbackRequest(Uri uri) {
        if (uri == null || !"mallinoi".equals(uri.getScheme()) || !"auth".equals(uri.getAuthority())
            || !"/callback".equals(uri.getEncodedPath()) || uri.getQuery() != null || uri.getEncodedFragment() == null) return null;
        Uri fragment = Uri.parse("https://mallin-oi.com/?" + uri.getEncodedFragment());
        if (!fragment.getQueryParameterNames().equals(Collections.singleton("request"))) return null;
        List<String> values = fragment.getQueryParameters("request");
        return values.size() == 1 && validUuid(values.get(0)) ? values.get(0) : null;
    }

    private void onAuthResult(AuthTabIntent.AuthResult result) {
        String request = callbackRequest(result.resultUri);
        if (result.resultCode == AuthTabIntent.RESULT_OK && validPendingRequest(request, true)) completeAuthentication(request);
        else failAuthentication();
    }

    private void completeAuthentication(String request) {
        PendingReply reply = pendingReply;
        clearAuthentication();
        if (reply != null) {
            reply.send(request);
        } else {
            // The Activity may have been recreated while the browser was open. The initiating verifier remains in local storage.
            activity.navigateTo(Uri.parse(WEB_AUTH_RETURN_URI + "#request=" + request));
        }
    }

    private void failAuthentication() {
        PendingReply reply = pendingReply;
        clearAuthentication();
        if (reply != null) reply.fail("PROVIDER_FAILED");
    }

    private void clearAuthentication() {
        main.removeCallbacks(abandonedBrowser);
        authState.edit().remove("request").remove("expires").remove("auth_tab").apply();
        pendingReply = null;
        fallbackPaused = false;
    }

    private void announceBackgroundState(boolean backgrounded) {
        if (currentPage() == null) return;
        String event = backgrounded ? "mallin:app-backgrounded" : "mallin:app-foregrounded";
        webView.evaluateJavascript(
            "window.__MALLINOI_SITE_BACKGROUND__ = " + backgrounded
                + "; window.dispatchEvent(new Event('" + event + "'));", null);
    }

    void onPause() {
        announceBackgroundState(true);
        if (pendingReply != null && !usesAuthTab) fallbackPaused = true;
    }

    void onResume() {
        announceBackgroundState(false);
        if (fallbackPaused) main.postDelayed(abandonedBrowser, 500);
        pushRegistration.syncPermission();
        boolean allowed = SitePushRegistration.canShowNotifications(activity);
        if (notificationsAllowed != allowed) {
            notificationsAllowed = allowed;
            if (currentPage() != null) webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('mallin:push-state-changed', {detail: {enabled: "
                    + allowed + "}}));", null);
        }
        if (currentPage() != null) webView.evaluateJavascript(
            "document.dispatchEvent(new Event('mallin:saved-articles-changed'));", null);
    }

    private void cancelFallback() {
        if (fallbackPaused) failAuthentication();
    }

    void onDestroy() {
        destroyed = true;
        main.removeCallbacks(abandonedBrowser);
        worker.shutdownNow();
        if (documentScript != null) {
            try {
                documentScript.remove();
                WebViewCompat.removeWebMessageListener(webView, NATIVE_OBJECT);
            } catch (IllegalStateException rendererGone) {
                // The script bridge was already lost with the renderer.
            }
        }
    }

    private final class PendingReply {
        private final int id;
        private final JavaScriptReplyProxy proxy;
        private boolean completed;

        PendingReply(int id, JavaScriptReplyProxy proxy) {
            this.id = id;
            this.proxy = proxy;
        }

        void send(Object value) { complete(value, null); }
        void fail(String error) { complete(JSONObject.NULL, error); }

        private void complete(Object value, String error) {
            if (completed || destroyed) return;
            completed = true;
            try {
                JSONObject response = new JSONObject().put("id", id).put("value", value);
                if (error != null) response.put("error", error);
                proxy.postMessage(response.toString());
            } catch (JSONException | IllegalStateException unavailable) {
                // A navigation may have destroyed the originating page while the operation was running.
            }
        }
    }
}
