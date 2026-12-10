package com.mallinoi.site;

import android.app.Activity;
import android.os.Bundle;

public final class SiteAppUpdateActionActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        SiteAppUpdate update = ((SiteApplication) getApplication()).appUpdate();
        int version = getIntent().getIntExtra(SiteAppUpdate.OFFERED_VERSION, 0);
        String action = getIntent().getAction();
        if (update.isNotificationFor(version)) {
            if (SiteAppUpdate.DEFER_UPDATE.equals(action)) {
                update.postpone(version);
            } else if (SiteAppUpdate.OPEN_UPDATE.equals(action)) {
                update.openPlayStore(this, version);
            }
        }
        finish();
    }
}
