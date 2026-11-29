package com.mallinoi.site;

import android.app.Activity;
import android.os.Bundle;

public final class SitePushPairingActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Return to the existing browser tab without reopening the launch page.
        new SitePushRegistration(this).completePairing(getIntent(), this::finish);
    }
}
