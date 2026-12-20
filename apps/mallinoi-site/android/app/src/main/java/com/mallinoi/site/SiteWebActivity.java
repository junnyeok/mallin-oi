package com.mallinoi.site;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.util.Locale;

/** Displays the Mallinoi Site in this app's own Activity and retains its browser state. */
public final class SiteWebActivity extends ComponentActivity {
    private static final long LOAD_TIMEOUT_MS = 15000;
    private static final String BROWSER_STATE = "web_state";
    private static final String RETRY_DESTINATION = "retry_destination";
    private static final String RENDER_RETRIES = "renderer_retries";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable loadTimeout = this::showWebError;
    private FrameLayout root;
    private FrameLayout content;
    private View loading;
    private View error;
    private ProgressBar progress;
    private WebView webView;
    private SiteWebBridge bridge;
    private SiteFileChooser fileChooser;
    private Uri retryDestination = MainActivity.HOME;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private boolean failed;
    private boolean rendererGone;
    private int rendererRetries;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.site_web);
        root = findViewById(R.id.site_web_root);
        content = findViewById(R.id.site_web_content);
        loading = findViewById(R.id.site_web_loading);
        error = findViewById(R.id.site_web_error);
        progress = findViewById(R.id.site_web_progress);
        setUpSystemBars();
        findViewById(R.id.site_web_retry).setOnClickListener(view -> retry());
        findViewById(R.id.site_web_offline).setOnClickListener(view ->
            startActivity(new Intent(this, OfflineArticlesActivity.class)));
        fileChooser = new SiteFileChooser(this);
        createWebView();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (fullscreenView != null) hideFullscreen();
                else if (webView != null && webView.canGoBack()) webView.goBack();
                else finish();
            }
        });

        if (state != null) {
            rendererRetries = state.getInt(RENDER_RETRIES);
            Uri savedDestination = Uri.parse(state.getString(RETRY_DESTINATION, MainActivity.HOME.toString()));
            if (isTrustedSite(savedDestination)) retryDestination = savedDestination;
            Bundle savedWebView = state.getBundle(BROWSER_STATE);
            if (savedWebView != null) {
                showLoading();
                if (webView.restoreState(savedWebView) != null) return;
            }
            // Recover the last safe GET route when the rendering process was lost.
            navigateTo(retryDestination);
        } else {
            openDestination(getIntent().getData());
        }
    }

    private void setUpSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), root);
        controller.setAppearanceLightStatusBars(true);
        controller.setAppearanceLightNavigationBars(true);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets safe = fullscreenView == null
                ? windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    | WindowInsetsCompat.Type.ime())
                : Insets.NONE;
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(root);
    }

    private void createWebView() {
        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(getColor(R.color.site_paper));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new SitePageClient());
        webView.setWebChromeClient(new SiteChromeClient());
        webView.setDownloadListener(this::download);
        content.addView(webView);
        bridge = new SiteWebBridge(this, webView);
        bridge.install();
    }

    WebView getWebView() {
        return webView;
    }

    static boolean isTrustedSite(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())) return false;
        String authority = uri.getEncodedAuthority();
        return "mallin-oi.com".equalsIgnoreCase(authority) || "mallin-oi.com:443".equalsIgnoreCase(authority);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        rendererRetries = 0;
        openDestination(intent.getData());
    }

    private void openDestination(Uri destination) {
        if (SiteAuthCallbackActivity.isCallback(destination)) {
            if (bridge != null && bridge.handleNavigation(destination)) return;
            if (webView != null && webView.getUrl() != null && isTrustedSite(Uri.parse(webView.getUrl()))) return;
        }
        navigateTo(isTrustedSite(destination) ? destination : MainActivity.HOME);
    }

    void navigateTo(Uri destination) {
        if (!isTrustedSite(destination) || webView == null) return;
        retryDestination = destination;
        failed = false;
        showLoading();
        webView.loadUrl(destination.toString());
    }

    private void retry() {
        rendererRetries = 0;
        if (rendererGone || webView == null) {
            recreate();
        } else {
            navigateTo(retryDestination);
        }
    }

    private void showLoading() {
        loading.setVisibility(View.VISIBLE);
        error.setVisibility(View.GONE);
        progress.setProgress(10);
        main.removeCallbacks(loadTimeout);
        main.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
    }

    private void showWebError() {
        failed = true;
        main.removeCallbacks(loadTimeout);
        loading.setVisibility(View.GONE);
        error.setVisibility(View.VISIBLE);
        if (webView != null) webView.stopLoading();
    }

    private void displayPage(WebView view) {
        if (failed || view != webView) return;
        main.removeCallbacks(loadTimeout);
        loading.setVisibility(View.GONE);
        error.setVisibility(View.GONE);
    }

    @Override protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (bridge != null) bridge.onResume();
    }

    @Override protected void onPause() {
        if (bridge != null) bridge.onPause();
        if (webView != null) webView.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString(RETRY_DESTINATION, retryDestination.toString());
        state.putInt(RENDER_RETRIES, rendererRetries);
        if (webView != null && !rendererGone && !failed) {
            Bundle savedWebView = new Bundle();
            webView.saveState(savedWebView);
            state.putBundle(BROWSER_STATE, savedWebView);
        }
    }

    private void disposeWebView() {
        main.removeCallbacks(loadTimeout);
        if (fileChooser != null) fileChooser.cancel();
        if (fullscreenView != null) hideFullscreen();
        if (bridge != null) {
            bridge.onDestroy();
            bridge = null;
        }
        if (webView != null) {
            content.removeView(webView);
            webView.destroy();
            webView = null;
        }
    }

    @Override protected void onDestroy() {
        disposeWebView();
        super.onDestroy();
    }

    private boolean handleMainNavigation(WebView view, Uri uri, boolean userGesture) {
        Uri current = view.getUrl() == null ? null : Uri.parse(view.getUrl());
        if (isTrustedSite(current) && bridge != null && bridge.handleNavigation(uri)) return true;
        if (isTrustedSite(uri)) return false;
        if (userGesture && isTrustedSite(current)) openExternal(uri);
        return true;
    }

    private void openExternal(Uri uri) {
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (scheme == null) return;
        switch (scheme.toLowerCase(Locale.ROOT)) {
            case "https": case "http": case "mailto": case "tel": case "sms": case "market": case "geo":
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException | SecurityException unavailable) {
                    Toast.makeText(this, R.string.site_no_external_handler, Toast.LENGTH_SHORT).show();
                }
                break;
            default:
                break;
        }
    }

    private void download(String url, String agent, String disposition, String mimeType, long length) {
        Uri uri = Uri.parse(url);
        if (webView == null || webView.getUrl() == null || !isTrustedSite(Uri.parse(webView.getUrl()))
            || !"https".equalsIgnoreCase(uri.getScheme())) {
            Toast.makeText(this, R.string.site_download_error, Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            String filename = URLUtil.guessFileName(url, disposition, mimeType).replaceAll("[/\\\\]", "_");
            DownloadManager.Request request = new DownloadManager.Request(uri).setTitle(filename)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (agent != null) request.addRequestHeader("User-Agent", agent);
            if (mimeType != null && !mimeType.isEmpty()) request.setMimeType(mimeType);
            if (Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
            getSystemService(DownloadManager.class).enqueue(request);
        } catch (RuntimeException unavailable) {
            Toast.makeText(this, R.string.site_download_error, Toast.LENGTH_SHORT).show();
        }
    }

    private final class SitePageClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (request.isForMainFrame()) return handleMainNavigation(view, uri, request.hasGesture());
            String scheme = uri.getScheme();
            return scheme != null && !java.util.Arrays.asList("https", "http", "about", "data", "blob").contains(scheme);
        }

        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            if (!isTrustedSite(Uri.parse(url))) {
                view.stopLoading();
                showWebError();
                return;
            }
            retryDestination = Uri.parse(url);
            failed = false;
            main.removeCallbacks(loadTimeout);
            if (loading.getVisibility() == View.VISIBLE) main.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            displayPage(view);
        }

        @Override public void onPageFinished(WebView view, String url) {
            displayPage(view);
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError failure) {
            if (request.isForMainFrame()) showWebError();
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse result) {
            if (request.isForMainFrame() && result.getStatusCode() >= 400) showWebError();
        }

        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError failure) {
            handler.cancel();
            if (failure.getUrl() != null && (retryDestination.toString().equals(failure.getUrl())
                || failure.getUrl().equals(view.getUrl()))) showWebError();
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (webView != view) return true;
            rendererGone = true;
            disposeWebView();
            if (rendererRetries++ == 0) recreate();
            else showWebError();
            return true;
        }
    }

    private final class SiteChromeClient extends WebChromeClient {
        @Override public void onProgressChanged(WebView view, int value) {
            if (!failed) progress.setProgress(Math.max(10, value));
        }

        @Override public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> callback,
            FileChooserParams params) {
            if (view != webView || view.getUrl() == null || !isTrustedSite(Uri.parse(view.getUrl()))) {
                callback.onReceiveValue(null);
                return true;
            }
            return fileChooser.show(callback, params);
        }

        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreenView != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreenView = view;
            fullscreenCallback = callback;
            view.setBackgroundColor(Color.BLACK);
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            content.setVisibility(View.INVISIBLE);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), root);
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
            ViewCompat.requestApplyInsets(root);
        }

        @Override public void onHideCustomView() {
            hideFullscreen();
        }
    }

    private void hideFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        content.setVisibility(View.VISIBLE);
        WindowCompat.getInsetsController(getWindow(), root).show(WindowInsetsCompat.Type.systemBars());
        ViewCompat.requestApplyInsets(root);
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        if (callback != null) callback.onCustomViewHidden();
    }
}
