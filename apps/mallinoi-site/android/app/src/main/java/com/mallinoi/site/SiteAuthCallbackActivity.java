package com.mallinoi.site;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import java.util.UUID;

/** Forwards only the external social-sign-in callback to the app's private browser. */
public final class SiteAuthCallbackActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri uri = getIntent().getData();
        if (Intent.ACTION_VIEW.equals(getIntent().getAction()) && isCallback(uri)) {
            startActivity(new Intent(this, SiteWebActivity.class).setData(uri)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        }
        finish();
    }

    static boolean isCallback(Uri uri) {
        if (uri == null || !"mallinoisite".equals(uri.getScheme()) || !"auth-callback".equals(uri.getEncodedAuthority())
            || (uri.getPath() != null && !uri.getPath().isEmpty()) || uri.getFragment() != null
            || !uri.getQueryParameterNames().equals(java.util.Collections.singleton("request"))) return false;
        var requests = uri.getQueryParameters("request");
        if (requests.size() != 1) return false;
        try {
            return UUID.fromString(requests.get(0)).toString().equals(requests.get(0));
        } catch (IllegalArgumentException badRequest) {
            return false;
        }
    }
}
