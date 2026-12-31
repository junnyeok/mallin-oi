// assets/js/boot.js

import './modules/site-focus-input.js';
import { bindSiteLoadingSurface, showSiteLoadingScreen, waitForSiteImages } from './modules/site-loading.js?v=20261231-08';

const FALLBACK_SITE_VERSION = 'dev';

function isInAccountFolder() {
  return window.location.pathname.includes('/account/');
}

function getVersionJsonPath() {
  return isInAccountFolder()
    ? '../assets/version.json'
    : './assets/version.json';
}

function getMainJsPath() {
  return isInAccountFolder() ? '../assets/js/main.js' : './assets/js/main.js';
}

async function loadSiteVersion() {
  const versionUrl = new URL(getVersionJsonPath(), window.location.href);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3000);

  try {
    const response = await fetch(versionUrl.href, {
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`version.json load failed: ${response.status}`);
    }

    const data = await response.json();
    const siteVersion = String(data?.siteVersion || '').trim();

    if (!siteVersion) {
      throw new Error('siteVersion is empty');
    }

    return siteVersion;
  } catch (error) {
    console.warn('[boot] version load fallback:', error);
    return FALLBACK_SITE_VERSION;
  } finally {
    window.clearTimeout(timeout);
  }
}

(async () => {
  bindSiteLoadingSurface();
  const main = document.querySelector('main');
  const page = document.body?.dataset.page || '';
  const ownCover = main?.querySelector('.site-loading-screen');
  const cover = main && !ownCover && !document.documentElement.dataset.homeLaunch &&
    !/^(?:calendar-|app-calendar)/.test(page)
    ? showSiteLoadingScreen(window.location.href)
    : null;
  try {
    // The session module is needed on every page. Fetch it during the version lookup.
    if (!new URLSearchParams(window.location.search).has('_updated')) {
      const sessionPreload = document.createElement('link');
      sessionPreload.rel = 'modulepreload';
      sessionPreload.href = new URL('./modules/auth-store.js', import.meta.url).href;
      document.head.append(sessionPreload);
    }

    const siteVersion = await loadSiteVersion();
    window.__SITE_VERSION__ = siteVersion;

    const mainUrl = new URL(getMainJsPath(), window.location.href);
    mainUrl.searchParams.set('v', siteVersion);

    const { siteReady } = await import(mainUrl.href);
    await siteReady;
    if (cover) await waitForSiteImages(main);
    cover?.remove();
  } catch (error) {
    console.error('[boot] main load failed:', error);
  }
})();
