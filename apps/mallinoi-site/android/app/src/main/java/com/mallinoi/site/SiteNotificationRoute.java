package com.mallinoi.site;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

final class SiteNotificationRoute {
    static final String DEFAULT_PATH = "/notifications.html";
    private static final Set<String> PAGES = new HashSet<>(Arrays.asList(
        "/", "/index.html", "/notifications.html", "/post.html", "/suggestion.html", "/qna.html",
        "/store-item.html", "/store.html", "/profile-history.html", "/profile.html", "/mypage.html"
    ));

    private SiteNotificationRoute() {}

    static String trustedPath(String value) {
        if (value == null || value.length() > 1024 || !value.startsWith("/") || value.startsWith("//")) {
            return DEFAULT_PATH;
        }

        try {
            URI uri = new URI(value);
            if (!uri.isAbsolute() && uri.getRawAuthority() == null && PAGES.contains(uri.getRawPath())) {
                return value;
            }
        } catch (URISyntaxException invalid) {
            // Malformed links should still land in the app's notification list.
        }
        return DEFAULT_PATH;
    }
}
