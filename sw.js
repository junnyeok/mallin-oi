// sw.js

const SITE_VERSION = '20261231-08';

const STATIC_CACHE = `mallin-static-${SITE_VERSION}`;
const HTML_CACHE = `mallin-html-${SITE_VERSION}`;

const OFFLINE_URL = './offline.html';

const APP_SHELL_FILES = [
  './',
  './index.html',
  './posts-all.html',
  './mallin-plus.html',
  './privacy.html',
  './prev-mypage.html',
  './mypage.html',
  './notifications.html',
  './offline.html',
  './saved-articles.html',

  './site.webmanifest',
  './assets/version.json',
  './assets/app-version.json',

  './assets/css/00-reset.css',
  './assets/css/01-tokens.css',
  './assets/css/02-base.css',
  './assets/css/02-base.css?v=20261231-08',
  './assets/css/03-layout.css',
  './assets/css/utilities.css',

  './assets/css/components/forms.css',
  './assets/css/components/cursor-buddy.css',
  './assets/css/components/nav.css',
  './assets/css/components/nav.css?v=20261230-07',
  './assets/css/components/footer.css',
  './assets/css/components/search-btn.css',
  './assets/css/components/scroll-buttons.css',
  './assets/css/components/write-btn.css',
  './assets/css/components/write-btn.css?v=20261230-07',
  './assets/css/components/auth-links.css',
  './assets/css/components/update-banner.css',
  './assets/css/components/app-update-popup.css',
  './assets/css/components/refresh-control.css',
  './assets/css/components/saved-articles.css',
  './assets/css/components/list-pagination.css',
  './assets/css/components/list-pagination.css?v=20261231-03',

  './assets/css/main/home-landing.css',
  './assets/css/main/main.css',
  './assets/css/main/section-landing.css',
  './assets/css/main/mypage-main.css',
  './assets/css/main/notifications-main.css?v=20261231-08',
  './assets/css/main/privacy-main.css',
  './assets/css/main/store-main.css?v=20261231-08',

  './assets/js/boot.js',
  './assets/js/boot.js?v=20261230-05',
  './assets/js/boot.js?v=20261230-11',
  './assets/js/boot.js?v=20261230-13',
  './assets/js/main.js',
  './assets/js/modules/site-loading.js?v=20261231-08',
  './assets/js/modules/app-update-popup.js',
  './assets/js/modules/mypage.js',
  './assets/js/modules/floating-panel-motion.js',
  './assets/js/modules/notifications.js',
  './assets/js/modules/notifications-page.js',
  './assets/js/modules/post-push-open.js',
  './assets/js/modules/refresh-control.js',
  './assets/js/modules/saved-articles.js',
  './assets/js/modules/saved-articles-page.js',
  './assets/js/modules/list-pagination.js',
  './assets/js/modules/list-swipe.js',
  './assets/js/modules/profile-appearance.js',

  './images/favicon.ico',
  './images/favicon-16x16.png',
  './images/favicon-32x32.png',
  './images/apple-touch-icon.png',
  './images/android-chrome-192x192.png',
  './images/android-chrome-512x512.png',
  './images/home-village-welcome.webp?v=20261230-15',
  './images/logo-home.png',
  './images/logo-word.png',
  './images/logo-study.png',
  './images/logo-work.png',
  './images/logo-event.png',
];

function isSupabaseRequest(url) {
  return (
    url.hostname.includes('supabase.co') ||
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/storage/v1/') ||
    url.pathname.includes('/realtime/v1/')
  );
}

function isHtmlRequest(request) {
  const accept = request.headers.get('accept') || '';
  return request.mode === 'navigate' || accept.includes('text/html');
}

function isStaticAsset(url) {
  return (
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/images/') ||
    url.pathname.endsWith('/site.webmanifest')
  );
}

function isJavaScriptAsset(request, url) {
  return request.destination === 'script' || url.pathname.endsWith('.js');
}

function isRangeRequest(request) {
  return request.headers.has('range');
}

function isCacheableResponse(response) {
  return Boolean(response?.ok && response.status !== 206);
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);

    if (isCacheableResponse(response)) {
      const cache = await caches.open(HTML_CACHE);
      try {
        await cache.put(request, response.clone());
      } catch (error) {
        console.warn('[sw] html cache update failed:', error);
      }
    }

    return response;
  } catch (error) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;

    const offline = await caches.match(OFFLINE_URL, { ignoreSearch: true });
    if (offline) return offline;

    throw error;
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);

  const fetchPromise = fetch(request)
    .then(async (response) => {
      if (isCacheableResponse(response)) {
        try {
          await cache.put(request, response.clone());
        } catch (error) {
          console.warn('[sw] static cache update failed:', error);
        }
      }

      return response;
    })
    .catch(() => null);

  if (cached) return cached;

  const response = await fetchPromise;
  if (response) return response;

  const cachedWithoutVersion = await cache.match(request, { ignoreSearch: true });
  if (cachedWithoutVersion) return cachedWithoutVersion;

  return caches.match(OFFLINE_URL, { ignoreSearch: true });
}

async function networkFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);

  try {
    const response = await fetch(request, { cache: 'no-store' });

    if (isCacheableResponse(response)) {
      try {
        await cache.put(request, response.clone());
      } catch (error) {
        console.warn('[sw] static cache update failed:', error);
      }
    }

    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;

    const cachedWithoutVersion = await cache.match(request, {
      ignoreSearch: true,
    });
    if (cachedWithoutVersion) return cachedWithoutVersion;

    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL_FILES))
      .then(() => self.skipWaiting())
      .catch((error) => {
        console.warn('[sw] install cache failed:', error);
      }),
  );
});

self.addEventListener('activate', (event) => {
  const allowCaches = new Set([STATIC_CACHE, HTML_CACHE]);

  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((cacheName) => !allowCaches.has(cacheName))
            .map((cacheName) => caches.delete(cacheName)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (isSupabaseRequest(url)) {
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  // Redirect retired website pages before consulting older offline caches.
  if (request.mode === 'navigate') {
    const calendarPage = /\/(?:calendar-(?:study|work|event|groups)|app-calendar(?:-settings)?)\.html$/i.test(url.pathname);
    const categoryPage = /\/(?:study|work|event|career)\.html$/i.test(url.pathname);
    if (calendarPage || categoryPage) {
      const destination = calendarPage ? './mallin-plus.html#calendar' : './posts-all.html';
      event.respondWith(Promise.resolve(Response.redirect(new URL(destination, url).href)));
      return;
    }
  }

  if (url.pathname.endsWith('/assets/version.json')) {
    // Boot may use its cached manifest offline. A live update must come from the network.
    event.respondWith(url.searchParams.has('check')
      ? fetch(request, { cache: 'no-store' })
      : networkFirstStatic(request));
    return;
  }

  // The apps retain the last validated profile catalog. Do not cache every timestamp here.
  if (url.pathname.endsWith('/assets/profile-appearance-catalog.json')) return;

  // Authentication availability must follow the current deployment, including rollback.
  if (url.pathname.endsWith('/assets/social-auth-config.json')) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  if (isRangeRequest(request)) {
    event.respondWith(fetch(request));
    return;
  }

  if (isHtmlRequest(request)) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      isJavaScriptAsset(request, url)
        ? networkFirstStatic(request)
        : staleWhileRevalidate(request),
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
