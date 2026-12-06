const POPUP_ID = 'siteAppDownloadPopup';
const DAY_MS = 24 * 60 * 60 * 1000;
const DISMISSED_UNTIL_KEY = 'mallinoi:site-app-download:until';
const SESSION_DISMISS_KEY = 'mallinoi:site-app-download:dismissed';
const ANDROID_APP_SESSION_KEY = 'mallinoi:site-app:android';
const APP_STORE_URL = 'https://apps.apple.com/kr/app/id6836208752';
const GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.mallinoi.site';

function readStorage(storage, key) {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage, key, value) {
  try {
    window[storage].setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function isAppSession() {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const hasAndroidLaunch = params.get('_app_launch') === 'android';
  const madeByAndroidApp = hasAndroidLaunch ||
    /^android-app:\/\/com\.mallinoi\.site(?:[/?#]|$)/i.test(document.referrer);

  if (madeByAndroidApp) writeStorage('sessionStorage', ANDROID_APP_SESSION_KEY, '1');
  if (hasAndroidLaunch) {
    params.delete('_app_launch');
    window.history.replaceState(window.history.state, '', url);
  }

  return madeByAndroidApp ||
    readStorage('sessionStorage', ANDROID_APP_SESSION_KEY) === '1' ||
    window.Capacitor?.isNativePlatform?.() === true ||
    typeof window.webkit?.messageHandlers?.mallinoiSite?.postMessage === 'function' ||
    params.get('app') === 'calendar' ||
    navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches;
}

function getPlatform() {
  const { userAgent, userAgentData, platform, maxTouchPoints } = navigator;
  if (/Android/i.test(userAgentData?.platform || '') || /Android/i.test(userAgent)) return 'android';
  if (/iPad|iPhone|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

function wasDismissed() {
  return readStorage('sessionStorage', SESSION_DISMISS_KEY) === '1' ||
    ['localStorage', 'sessionStorage'].some((storage) => {
      const until = Number(readStorage(storage, DISMISSED_UNTIL_KEY));
      return Number.isFinite(until) && until > Date.now();
    });
}

function rememberDismissal(hideForDay) {
  if (!hideForDay) {
    writeStorage('sessionStorage', SESSION_DISMISS_KEY, '1');
    return;
  }

  const until = String(Date.now() + DAY_MS);
  if (!writeStorage('localStorage', DISMISSED_UNTIL_KEY, until)) {
    writeStorage('sessionStorage', DISMISSED_UNTIL_KEY, until);
  }
}

function loadPopupStyle() {
  const url = new URL('../../css/components/site-app-download-popup.css', import.meta.url);
  url.search = new URL(import.meta.url).search;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url.href;

  return new Promise((resolve) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', resolve, { once: true });
    document.head.append(link);
  });
}

export async function initSiteAppDownloadPopup() {
  if (isAppSession() || wasDismissed() || document.getElementById(POPUP_ID)) return;

  const dialog = document.createElement('dialog');
  if (typeof dialog.showModal !== 'function') return;

  const main = document.querySelector('main');
  await loadPopupStyle();
  if (!main?.isConnected || wasDismissed() || document.getElementById(POPUP_ID)) return;

  const platform = getPlatform();
  const showAppStore = platform !== 'android';
  const showGooglePlay = platform !== 'ios';

  dialog.id = POPUP_ID;
  dialog.className = 'site-app-download';
  dialog.setAttribute('aria-labelledby', 'siteAppDownloadTitle');
  dialog.setAttribute('aria-describedby', 'siteAppDownloadDescription');
  dialog.innerHTML = `
    <img class="site-app-download__icon" src="${new URL('../../../images/mallin-plus/mallinoi-site-icon.png', import.meta.url)}" alt="" width="56" height="56">
    <h2 id="siteAppDownloadTitle">말린오이닷컴을 앱으로 이용해봐</h2>
    <p id="siteAppDownloadDescription">앱을 설치하면 휴대폰에서 새 알림을 받고 관련 게시글로 바로 갈 수 있어.</p>
    <div class="site-app-download__stores">
      ${showAppStore ? `<a href="${APP_STORE_URL}">App Store에서 받기</a>` : ''}
      ${showGooglePlay ? `<a href="${GOOGLE_PLAY_URL}">Google Play에서 확인</a>` : ''}
    </div>
    ${showGooglePlay ? '<p class="site-app-download__note">Android 앱은 Google Play 공개 후 설치할 수 있어.</p>' : ''}
    <label class="site-app-download__option"><input type="checkbox">하루 동안 보지 않기</label>
    <button class="site-app-download__close" type="button" autofocus>웹에서 계속</button>
  `;

  const checkbox = dialog.querySelector('input');
  function dismiss() {
    rememberDismissal(checkbox.checked);
    dialog.close();
  }

  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  dialog.querySelector('button').addEventListener('click', dismiss);
  dialog.querySelectorAll('a').forEach((link) => {
    if (platform === 'desktop') {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    link.addEventListener('click', dismiss);
  });

  document.body.append(dialog);
  dialog.showModal();
}
