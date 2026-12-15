// assets/js/modules/app-calendar.js
import {
  getCurrentUser,
  getDisplayName,
  routePendingSecondFactor,
  saveRedirect,
  signOutUser,
} from './auth-store.js';
import {
  initCalendarWidgetNavigation,
  scheduleCalendarWidgetRefresh,
} from './calendar-native-widgets.js';
import {
  getCachedProfileCatalog,
  loadProfileCatalog,
  profileCharacterUrl,
} from './profile-appearance.js';
import { openCalendarProfile } from './calendar-profile-link.js';
import { initRefreshControls } from './refresh-control.js';
import { renderCalendarAppActions } from './app-calendar-mode.js';
import { initSocialAuthNative } from './social-auth-native.js';
import { supabase } from './supabase-client.js';

const CALENDAR_APP_MODE_KEY = 'mallin:calendar-app-mode';
const DEFAULT_CHARACTER_IMAGE = './images/characters/cucumber.png';

function enableCalendarAppMode() {
  try {
    sessionStorage.setItem(CALENDAR_APP_MODE_KEY, 'calendar');
  } catch (error) {
    console.warn('[app-calendar] sessionStorage unavailable:', error);
  }

  document.documentElement.classList.add('is-calendar-app-mode');
  if (document.body) {
    document.body.dataset.appMode = 'calendar';
  }
}

function bindCalendarLinks() {
  document
    .querySelectorAll('a[href*="calendar-"], a[href*="app-calendar.html"]')
    .forEach((link) => {
      const href = link.getAttribute('href');

      if (href && !href.includes('app=calendar')) {
        const url = new URL(href, window.location.href);
        url.searchParams.set('app', 'calendar');
        link.setAttribute(
          'href',
          `${url.pathname.split('/').pop()}${url.search}${url.hash}`,
        );
      }

      link.addEventListener('click', () => {
        enableCalendarAppMode();
      });
    });
}

function getReturnTo() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function getLoginHref() {
  const url = new URL('./login.html', window.location.href);
  url.searchParams.set('app', 'calendar');
  url.searchParams.set('redirect', './app-calendar.html?app=calendar');

  return `${url.pathname.split('/').pop()}${url.search}${url.hash}`;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => {
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return map[char] || char;
  });
}

function renderLoggedOut(accountEl) {
  accountEl.innerHTML = `
    <p class="app-calendar-account__status">로그인하면 내 캘린더를 이어서 쓸 수 있어.</p>
    <div class="app-calendar-account__actions">
      ${renderCalendarAppActions(`
      <a class="app-calendar-account__btn app-calendar-account__btn--primary" href="${getLoginHref()}" data-app-calendar-login>
        로그인
      </a>
      `, { launcher: true })}
    </div>
  `;

  accountEl.querySelector('[data-app-calendar-login]')?.addEventListener(
    'click',
    () => {
      saveRedirect(getReturnTo());
    },
  );
}

function renderLoggedIn(accountEl, user, onSignOut) {
  const displayName = escapeHtml(getDisplayName(user));

  accountEl.innerHTML = `
    <p class="app-calendar-account__status">
      <strong>${displayName}님</strong>
      <span>로그인 중</span>
    </p>
    <div class="app-calendar-account__actions">
      ${renderCalendarAppActions(`
      <button class="app-calendar-account__btn" type="button" data-app-calendar-logout>
        로그아웃
      </button>
      `, { launcher: true })}
    </div>
  `;

  accountEl.querySelector('[data-app-calendar-logout]')?.addEventListener(
    'click',
    async () => {
      try {
        await signOutUser();
        onSignOut();
      } catch (error) {
        console.error('[app-calendar] sign out failed:', error);
        alert(`로그아웃 실패: ${error.message}`);
      }
    },
  );
}

function getNativeAssetFallback(path) {
  const assetPath = path.replace(/^\.?\//, '');
  if (
    window.Capacitor?.isNativePlatform?.() &&
    /^images\/(characters|skins|profile-background|profile-frame)\//.test(assetPath)
  ) {
    return new URL(assetPath, 'https://mallin-oi.com/').href;
  }
  return '';
}

function setCharacterImage(image, url) {
  const sources = new Set([
    url,
    url && new URL(url).pathname,
    DEFAULT_CHARACTER_IMAGE,
    './images/logo-home.png',
  ].filter(Boolean));

  const candidates = sources.values();
  const loadNext = () => {
    const { value } = candidates.next();
    if (value) image.src = value;
  };
  image.onerror = loadNext;
  loadNext();
}

function createProfileArtwork(layer) {
  let pendingImage;
  let currentKey = '';

  return (published, bundled) => {
    const item = published || bundled;
    const key = item ? JSON.stringify(item) : '';
    if (key === currentKey && (!item || pendingImage || !layer.hidden)) return;
    currentKey = key;

    if (pendingImage) {
      pendingImage.onload = null;
      pendingImage.onerror = null;
      pendingImage = null;
    }
    // Keep the current artwork visible while a revision of the same file loads.
    if (!item || item.itemId !== layer.dataset.itemId) {
      layer.hidden = true;
      layer.style.removeProperty('--calendar-profile-art');
      layer.style.removeProperty('--calendar-frame-insets');
      delete layer.dataset.itemId;
      delete layer.dataset.card;
    }
    if (!item) return;

    const sources = new Set();
    for (const entry of [published, bundled]) {
      if (!entry) continue;
      for (const path of [entry.cardImagePath, entry.pcImagePath, entry.mobileImagePath]) {
        if (!path) continue;
        sources.add(path);
        if (entry === bundled) {
          const fallback = getNativeAssetFallback(path);
          if (fallback) sources.add(fallback);
        }
      }
    }
    const candidates = sources.values();
    const artwork = new Image();
    pendingImage = artwork;
    let source;
    artwork.onload = () => {
      pendingImage = null;
      layer.style.setProperty('--calendar-profile-art', `url(${JSON.stringify(artwork.src)})`);
      layer.dataset.itemId = item.itemId;
      layer.dataset.card = String(source === published?.cardImagePath || source === bundled?.cardImagePath);
      layer.style.setProperty('--calendar-frame-insets', item.cardInsets || '-5%');
      layer.hidden = false;
    };
    const loadNext = () => {
      source = candidates.next().value;
      if (source) artwork.src = source;
      else {
        currentKey = '';
        pendingImage = null;
      }
    };
    artwork.onerror = loadNext;
    loadNext();
  };
}

function initAppCalendarProfile() {
  const logo = document.getElementById('appCalendarLogo');
  const button = document.getElementById('appCalendarProfile');
  const wrap = button?.querySelector('.character-effect-wrap');
  const image = wrap?.querySelector('.character-effect-character');
  const background = button?.querySelector('.app-calendar-launcher__profile-art--background');
  const frame = button?.querySelector('.app-calendar-launcher__profile-art--frame');
  if (!logo || !image || !background || !frame) return () => {};

  const showBackground = createProfileArtwork(background);
  const showFrame = createProfileArtwork(frame);
  let userId = '';
  let profileRequest = 0;
  let imagePath = '';
  let effectKey = '';
  let store;
  let replaceEffect;

  function showCharacter(url) {
    if (url === imagePath) return;
    imagePath = url;
    setCharacterImage(image, url);
  }

  function renderProfile(data, catalog) {
    const imageUrl = profileCharacterUrl(data?.equipped_character_image_url, catalog);
    showCharacter(imageUrl);
    if (!store) return;
    const effectId = data?.equipped_character_effect_item_id;
    const backgroundId = data?.equipped_profile_background_item_id;
    const frameId = data?.equipped_profile_frame_item_id;
    const effect = catalog?.effects.find(item => item.itemId === effectId)
      || store.getCharacterEffectRenderMeta(effectId, 'profile');
    const key = effect ? JSON.stringify(effect) : '';
    if (key !== effectKey) {
      replaceEffect(wrap, effect);
      effectKey = key;
    }
    showBackground(catalog?.backgrounds.find(item => item.itemId === backgroundId),
      store.getProfileBackgroundByItemId(backgroundId));
    showFrame(catalog?.frames.find(item => item.itemId === frameId),
      store.getProfileFrameByItemId(frameId));
  }

  async function refreshProfile() {
    if (!userId) return;
    const request = ++profileRequest;
    const refreshed = loadProfileCatalog();
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('equipped_character_image_url, equipped_character_effect_item_id, equipped_profile_background_item_id, equipped_profile_frame_item_id')
        .eq('id', userId)
        .maybeSingle();
      if (request !== profileRequest) return;
      if (error) throw error;

      if (!store && (data?.equipped_character_effect_item_id ||
          data?.equipped_profile_background_item_id || data?.equipped_profile_frame_item_id)) {
        const [{ replaceCharacterEffect }, storeData] = await Promise.all([
          import('./character-effects.js'),
          import('./store-data.js'),
        ]);
        if (request !== profileRequest) return;
        store = storeData;
        replaceEffect = replaceCharacterEffect;
      }

      const cached = getCachedProfileCatalog();
      renderProfile(data, cached);
      const latest = await refreshed;
      if (request === profileRequest && latest && latest !== cached) renderProfile(data, latest);
    } catch (error) {
      if (request === profileRequest) console.warn('[app-calendar] profile appearance unavailable:', error);
    }
  }

  button.addEventListener('click', () => openCalendarProfile(button));

  return (user) => {
    const nextUserId = user?.id || '';
    if (userId !== nextUserId) {
      userId = nextUserId;
      profileRequest += 1;
      image.onerror = null;
      image.removeAttribute('src');
      replaceEffect?.(wrap, null);
      imagePath = '';
      effectKey = '';
      showBackground(null, null);
      showFrame(null, null);
    }

    logo.hidden = Boolean(userId);
    button.hidden = !userId;
    if (userId) {
      if (!imagePath) setCharacterImage(image, '');
      void refreshProfile();
    }
  };
}

async function initAppCalendarAccount() {
  const accountEl = document.getElementById('appCalendarAccount');
  if (!accountEl) return;

  const setProfileUser = initAppCalendarProfile();
  let accountRequest = 0;
  let displayedUserId;

  function showAccount(user) {
    const nextUserId = user?.id || '';
    setProfileUser(user);
    if (displayedUserId === nextUserId) return;
    displayedUserId = nextUserId;

    if (user) {
      renderLoggedIn(accountEl, user, () => {
        accountRequest += 1;
        showAccount(null);
      });
    } else {
      renderLoggedOut(accountEl);
    }
  }

  async function refreshAccount() {
    const request = ++accountRequest;
    try {
      const user = await getCurrentUser();
      if (request === accountRequest) showAccount(user);
    } catch (error) {
      if (request !== accountRequest) return;
      console.error('[app-calendar] auth check failed:', error);
      showAccount(null);
    }
  }

  // Capacitor may deliver resume and visibilitychange together.
  let refreshTimer;
  function onReturn() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (document.visibilityState !== 'hidden') void refreshAccount();
    }, 80);
  }
  document.addEventListener('visibilitychange', onReturn);
  document.addEventListener('resume', onReturn);
  window.addEventListener('online', onReturn);
  window.addEventListener('pageshow', event => {
    if (event.persisted) onReturn();
  });

  accountEl.setAttribute('aria-busy', 'true');
  await refreshAccount();
  accountEl.setAttribute('aria-busy', 'false');
}

async function initAppCalendarLauncher() {
  if (await initSocialAuthNative().catch(() => false)) return;
  enableCalendarAppMode();
  const homeRequested = new URLSearchParams(window.location.search).get('home') === '1';
  if (await initCalendarWidgetNavigation({ discardPending: homeRequested })) return;
  if (await routePendingSecondFactor()) return;
  bindCalendarLinks();
  initRefreshControls();
  await initAppCalendarAccount();
  scheduleCalendarWidgetRefresh();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAppCalendarLauncher, {
    once: true,
  });
} else {
  initAppCalendarLauncher();
}
