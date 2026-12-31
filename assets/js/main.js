function withModuleVersion(path) {
  const version = String(window.__SITE_VERSION__ || 'dev').trim();
  return `${path}?v=${encodeURIComponent(version)}`;
}

function getPageName() {
  return String(document.body?.dataset?.page || '').trim().toLowerCase();
}

function getPostsAllBaseUrl() {
  return window.location.pathname.includes('/account/')
    ? '../posts-all.html'
    : './posts-all.html';
}

async function runSafe(label, task, fallback) {
  try {
    return await task();
  } catch (error) {
    console.error(`[main] ${label} failed:`, error);
    fallback?.();
  }
}

const pendingModuleImports = new Map();

function loadModule(path) {
  const url = withModuleVersion(path);
  // In WebKit, a second import can expose exports before top-level await finishes.
  if (!pendingModuleImports.has(url)) {
    const request = import(url).finally(() => pendingModuleImports.delete(url));
    pendingModuleImports.set(url, request);
  }
  return pendingModuleImports.get(url);
}

function initFeature(path, method, ...args) {
  return runSafe(method, async () => (await loadModule(path))[method](...args));
}

function applyVersionToStaticLinks(withAssetVersion, includeStylesheets = true) {
  document
    .querySelectorAll(
      'link[rel="stylesheet"], link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]',
    )
    .forEach((link) => {
      if (!includeStylesheets && link.rel === 'stylesheet') return;
      const href = link.getAttribute('href');
      if (!href) return;
      const versioned = withAssetVersion(href);
      if (versioned !== href) link.href = versioned;
    });
}

function renderHomeFallback(selector, message) {
  const root = document.querySelector(selector);
  if (root) root.innerHTML = `<div class="empty">${message}</div>`;
}

function reportHomeLaunchStep(root, step) {
  if (root?.isConnected && document.documentElement.dataset?.homeLaunch) {
    document.dispatchEvent(new CustomEvent('mallin:home-launch-step', { detail: step }));
  }
}

function initHomeStore(root) {
  return runSafe('initStore', async () => {
    const { initStore } = await loadModule('./modules/store.js');
    if (root?.isConnected) await initStore();
  }, () => {
    if (root?.isConnected) {
      renderHomeFallback('#storeFeaturedGrid', '상점 품목을 불러오지 못했어. 잠시 후 다시 시도해줘.');
    }
  });
}

// Start downloading the destination code while session recovery is running.
function preloadPageModules(page) {
  const paths = {
    home: ['./modules/posts-ui.js'],
    profile: ['./modules/profile.js'],
    'profile-setting': ['./modules/profile.js'],
    inventory: ['./modules/profile.js'],
    post: ['./modules/post-detail.js', './modules/post-comments.js'],
    'post-reaction-members': ['./modules/post-reaction-members.js'],
    'posts-all': ['./modules/posts-all.js'],
    store: ['./modules/store.js'],
    'store-item': ['./modules/store.js'],
    chat: ['./modules/chat.js'],
    'community-members': ['./modules/community-members.js'],
  };
  for (const path of paths[page] || []) {
    // Page initialization reports errors when the visitor actually needs a module.
    void loadModule(path).catch(() => {});
  }
}

function renderProfileLoadFailure() {
  const status = document.getElementById('profileLoadStatus');
  if (!status) return;
  status.textContent = '프로필을 불러오지 못했어. 잠시 후 새로고침해줘.';
  status.hidden = false;
}

function renderInventoryLoadFailure() {
  const status = document.getElementById('inventoryLoadStatus');
  if (!status) return;
  status.textContent = '인벤토리를 불러오지 못했어. 잠시 후 새로고침해줘.';
  status.hidden = false;
  const card = document.querySelector('.inventory-card');
  if (card) card.hidden = true;
}

function initSocialAuthControls() {
  if (['login', 'signup', 'prev-mypage', 'mypage'].includes(getPageName())) {
    return initFeature('./modules/social-auth.js', 'initSocialAuthUI');
  }
}

async function initPageModules({ homeStoreStarted = false, isNavigationCurrent = () => true } = {}) {
  const root = document.querySelector('main');
  const page = getPageName();
  const isCurrentPage = () => root?.isConnected !== false && isNavigationCurrent();
  const init = (path, method, fallback, ...args) => runSafe(method, async () => {
    const module = await loadModule(path);
    // The visitor may have opened another page while a feature was downloading.
    if (isCurrentPage()) await module[method](...args);
  }, () => { if (isCurrentPage()) fallback?.(); });

  const year = document.querySelector('#year');
  if (year) year.textContent = String(new Date().getFullYear());

  switch (page) {
    case 'home':
    case 'index': {
      const posts = document.querySelector('#latestList, #careerBestList')
        ? init('./modules/posts-ui.js', 'initPostsUI', () => {
          renderHomeFallback('#latestList', '최신 업로드를 불러오지 못했어.');
        })
        : undefined;
      const store = !homeStoreStarted && document.getElementById('storeFeaturedGrid')
        ? initHomeStore(root)
        : undefined;
      await Promise.all([posts, store]);
      break;
    }
    case 'post': {
      // The comments listener must be ready when the post publishes its access state.
      const comments = init('./modules/post-comments.js', 'initPostComments');
      await runSafe('initPostDetail', async () => {
        const { initPostDetail } = await loadModule('./modules/post-detail.js');
        await comments;
        if (isCurrentPage()) await initPostDetail({ isNavigationCurrent });
      }, () => {
        if (!isCurrentPage()) return;
        const title = document.getElementById('postTitle');
        if (title) title.textContent = '게시물을 불러오지 못했어. 잠시 후 새로고침해줘.';
        const status = document.getElementById('postLoadStatus');
        if (status) status.hidden = true;
      });
      if (!isCurrentPage()) return;
      void init('./modules/post-detail-list.js', 'initPostDetailList');
      void init('./modules/post-prev-next.js', 'initPostPrevNext');
      void init('./modules/post-reactions.js', 'initPostReactions');
      break;
    }
    case 'post-reaction-members':
      return init('./modules/post-reaction-members.js', 'initPostReactionMembers', () => {
        const status = document.getElementById('postReactionMembersStatus');
        if (status) status.textContent = '반응한 이용자를 불러오지 못했어. 잠시 후 다시 시도해줘.';
      });
    case 'posts-all':
      return init('./modules/posts-all.js', 'initPostsAll');
    case 'chat':
      return init('./modules/chat.js', 'initChat', () => {
        const app = document.getElementById('chatApp');
        if (app) app.textContent = '채팅을 열지 못했어. 새로고침해줘.';
      });
    case 'saved-articles':
      return init('./modules/saved-articles-page.js', 'initSavedArticlesPage');
    case 'community-members':
      return init('./modules/community-members.js', 'initCommunityMembers');
    case 'write':
      return init('./modules/write.js', 'initWrite');
    case 'login':
      return init('./modules/login.js', 'initLogin', () => {
        const message = document.getElementById('loginMsg');
        if (message) message.textContent = '로그인을 준비하지 못했어. 페이지를 새로고침해줘.';
      });
    case 'signup':
      return init('./modules/signup.js', 'initSignup');
    case 'prev-mypage':
      return init('./modules/prev-mypage.js', 'initPrevMypage');
    case 'mypage':
      return init('./modules/mypage.js', 'initMypage');
    case 'find-password':
    case 'reset-password':
      return init('./modules/account-recovery.js', 'initAccountRecovery');
    case 'profile':
    case 'profile-setting':
    case 'inventory':
      return init(
        './modules/profile.js',
        'initProfile',
        page === 'profile' ? renderProfileLoadFailure : page === 'inventory' ? renderInventoryLoadFailure : undefined,
        { isNavigationCurrent },
      );
    case 'profile-history':
      return init('./modules/profile-history.js', 'initProfileHistory', undefined, { isNavigationCurrent });
    case 'store':
    case 'store-item':
      return init('./modules/store.js', 'initStore');
    case 'suggestion':
      return init('./modules/suggestions-board.js', 'initSuggestionsBoard');
    case 'qna':
      return init('./modules/qna-board.js', 'initQnaBoard');
    case 'notifications':
      return init('./modules/notifications-page.js', 'initNotificationsPage', undefined, { isNavigationCurrent });
    case 'calendar-work':
      return init('./modules/work-calendar.js', 'initWorkCalendar');
    case 'calendar-study':
      return init('./modules/study-calendar.js', 'initStudyCalendar');
    case 'calendar-event':
      return init('./modules/event-calendar.js', 'initEventCalendar');
    case 'calendar-groups':
      return init('./modules/calendar-groups.js', 'initCalendarGroupsPage');
  }
}

function initPublicPageControls(options) {
  void initFeature('./modules/scroll-buttons.js', 'initScrollButtons');
  return getPageName() === 'login' ? initPageModules(options) : null;
}

async function initWebsiteFeatures(layoutReady, authStore) {
  // Ordinary documents already loaded these links from HTML. Only an update needs fresh URLs.
  const refreshAssets = new URLSearchParams(window.location.search).has('_updated');
  const versionReady = runSafe('site updates', async () => {
    const version = await loadModule('./modules/site-version.js');
    // The website router switches styles only after their updated copies load.
    if (refreshAssets) applyVersionToStaticLinks(version.withAssetVersion, false);
    version.initSiteAutoUpdates();
    return version;
  });

  void initFeature('./modules/cursor-buddy.js', 'initCursorBuddy', {
    selector: '#cukeBuddy',
    offsetX: 8,
    offsetY: 8,
    maxRotate: 50,
  });

  const navigationReady = runSafe('page navigation', async () => {
    const { initPjaxRouter } = await loadModule('./modules/pjax-router.js');
    const version = refreshAssets ? await versionReady : null;
    initPjaxRouter({
      mainSelector: 'main',
      versionStylesheet: version?.withAssetVersion,
      onAfterSwap: async ({ main, isCurrent, softRefresh }) => {
        const isNavigationCurrent = () => main.isConnected && isCurrent();
        void initSocialAuthControls();
        const options = { isNavigationCurrent };
        const loginReady = initPublicPageControls(options);
        const layout = await layoutReady;
        if (!isNavigationCurrent()) return;
        await layout?.refreshLayoutState();
        if (!isNavigationCurrent()) return;
        void runSafe('header authentication', authStore.updateAuthUI);
        if (softRefresh) {
          void initFeature('./modules/site-stats.js', 'refreshSiteStats');
          void initFeature('./modules/notifications.js', 'refreshNotifications');
        }
        const pageReady = loginReady ?? initPageModules(options);
        void initFeature('./modules/refresh-control.js', 'initRefreshControls');
        void initFeature('./modules/service-menu.js', 'initServiceMenu');
        await pageReady;
        if (isNavigationCurrent()) {
          void initFeature('./modules/mobile-stability.js', 'initMobileStability');
        }
      },
    });
  });

  await layoutReady;
  if (!getPageName().startsWith('calendar-')) {
    void initFeature('./modules/site-app-download-popup.js', 'initSiteAppDownloadPopup');
  }
  void runSafe('header authentication', authStore.updateAuthUI);
  void initFeature('./modules/service-menu.js', 'initServiceMenu');
  void initFeature('./modules/search-nav.js', 'initSearchNav', {
    baseUrl: getPostsAllBaseUrl(),
    defaultTab: 'all',
  });

  void initFeature('./modules/notifications.js', 'initNotifications');
  void initFeature('./modules/chat-badge.js', 'initChatBadge');
  void initFeature('./modules/site-stats.js', 'initSiteStats');
  // Keep audio and the two popups in order without holding up page content.
  await navigationReady;
  await initFeature('./modules/bgm-player.js', 'initBgmPlayer');
  await initFeature('./modules/career-award-popup.js', 'initCareerAwardPopup');
  await initFeature('./modules/daily-attendance-popup.js', 'initDailyAttendancePopup');
}

async function initApp() {
  const calendarType = /^calendar-(study|work|event|groups)$/.exec(getPageName())?.[1];
  if (calendarType) {
    const monthLabel = document.getElementById(`${calendarType}CalendarMonthLabel`);
    if (monthLabel) {
      const date = new Date();
      monthLabel.textContent = `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
    }
    const moduleName = calendarType === 'groups' ? 'calendar-groups' : `${calendarType}-calendar`;
    void runSafe('calendar preload', () => loadModule(`./modules/${moduleName}.js`));
  }
  const pageRoot = document.querySelector('main');
  const page = getPageName();
  const launchingHome = page === 'home' &&
    Boolean(document.documentElement.dataset?.homeLaunch);
  if (launchingHome) {
    void initHomeStore(pageRoot).finally(() => reportHomeLaunchStep(pageRoot, 'store'));
  }
  preloadPageModules(page);
  const modeReady = initFeature('./modules/app-calendar-mode.js', 'initCalendarAppMode');
  const layoutReady = modeReady.then(calendarMode => {
    if (calendarMode) return null;
    return runSafe('layout includes', async () => {
      const layout = await loadModule('./modules/layout-includes.js');
      await layout.initLayoutIncludes({
        onHeaderReady: launchingHome ? () => reportHomeLaunchStep(pageRoot, 'layout') : undefined,
      });
      return layout;
    });
  });
  void layoutReady.then(layout => {
    if (layout) void initFeature('./modules/pickle-status.js', 'initPickleStatus');
  });
  void initSocialAuthControls();
  const refreshAssets = new URLSearchParams(window.location.search).has('_updated');
  let loginReady;
  const [calendarMode, authStore] = await Promise.all([
    modeReady.then(mode => {
      loginReady = initPublicPageControls();
      return mode;
    }),
    refreshAssets ? loadModule('./modules/auth-store.js') : import('./modules/auth-store.js'),
  ]);

  if (window.Capacitor?.isNativePlatform?.()) {
    if (await initFeature('./modules/social-auth-native.js', 'initSocialAuthNative')) return;
    if (await initFeature('./modules/calendar-native-widgets.js', 'initCalendarWidgetNavigation')) return;
  }

  const hasAndroidPushFragment = /^#mallinoi-push(?:=|%3d)/i.test(window.location.hash);
  const pushSetup = runSafe('native push setup', async () => {
    if (window.location.origin !== 'https://mallin-oi.com' ||
        !(window.webkit?.messageHandlers?.mallinoiSite ||
          hasAndroidPushFragment ||
          sessionStorage.getItem('mallin:android-push-pair:v1'))) return;
    const push = await loadModule('./modules/native-push.js');
    push.prepareAndroidPush();
    return push;
  });
  if (hasAndroidPushFragment) await pushSetup;

  const canResumePendingSignIn = () => pageRoot?.isConnected !== false &&
    document.getElementById('loginForm')?.dataset.loginSubmitted !== 'true';
  if (await authStore.routePendingSecondFactor({ canRedirect: canResumePendingSignIn })) return;
  // Website header authentication runs once the shared layout is ready.
  await runSafe('auth session recovery', () => authStore.initAuthUI({ updateHeader: Boolean(calendarMode) }));
  if (!calendarMode && page === 'post' && new URLSearchParams(window.location.search).has('pushBatch')) {
    const redirected = await runSafe('open post notification', async () => {
      const [{ openPostPush }, { supabase }] = await Promise.all([
        loadModule('./modules/post-push-open.js'),
        import('./modules/supabase-client.js'),
      ]);
      // Complete the read before the first bell count or destination renders.
      return openPostPush({ supabase, auth: authStore });
    });
    if (redirected) return;
  }
  if (!calendarMode) {
    void runSafe('native push', async () => {
      const push = await pushSetup;
      if (!push?.nativePushIsRelevant()) return;
      const { supabase } = await import('./modules/supabase-client.js');
      push.initNativePush({ supabase, getCurrentSession: authStore.getCurrentSession });
    });
  }

  const pageReady = loginReady ?? initPageModules({ homeStoreStarted: launchingHome });
  if (launchingHome) void pageReady.finally(() => reportHomeLaunchStep(pageRoot, 'posts'));
  void initFeature('./modules/mobile-stability.js', 'initMobileStability');
  void initFeature('./modules/refresh-control.js', 'initRefreshControls');
  void initFeature('./modules/app-update-popup.js', 'initAppUpdatePopup');

  if (!calendarMode) {
    void runSafe('website features', () => initWebsiteFeatures(layoutReady, authStore));
  } else if (refreshAssets) {
    void runSafe('refresh assets', async () => {
      const { withAssetVersion } = await loadModule('./modules/site-version.js');
      applyVersionToStaticLinks(withAssetVersion);
    });
  }

  await Promise.all([pageReady, layoutReady]);
}

const start = () => runSafe('startup', initApp);
export const siteReady = document.readyState === 'loading'
  ? new Promise((resolve) => {
    document.addEventListener('DOMContentLoaded', () => resolve(start()), { once: true });
  })
  : start();
