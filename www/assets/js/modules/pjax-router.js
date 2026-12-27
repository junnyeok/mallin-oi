// assets/js/modules/pjax-router.js

const DEFAULT_MAIN_SELECTOR = 'main';
const LOADING_CLASS = 'is-pjax-loading';
// These initializers can redirect after a request even when their old page is gone.
const HISTORY_RELOAD_DURING_INIT = new Set(['write', 'calendar-groups']);

function isModifiedEvent(event) {
  return (
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || false
  );
}

function isSpecialProtocol(href = '') {
  return /^(mailto:|tel:|javascript:|data:|blob:)/i.test(String(href || ''));
}

function isHtmlLikePath(pathname = '') {
  if (!pathname) return false;
  return (
    pathname === '/' || pathname.endsWith('/') || pathname.endsWith('.html')
  );
}

function isPjaxAllowedUrl(url) {
  if (!(url instanceof URL)) return false;
  if (url.origin !== window.location.origin) return false;
  if (!isHtmlLikePath(url.pathname)) return false;

  const pathname = url.pathname.toLowerCase();

  // account 쪽은 기본 제외
  // 단, signup 페이지만 예외적으로 허용해서
  // BGM 끊김 없이 이동되게 함
  if (pathname.includes('/account/')) {
    return pathname.endsWith('/account/signup.html');
  }

  return true;
}

function normalizeSameOriginUrl(rawValue, baseUrl) {
  const value = String(rawValue || '').trim();
  if (!value) return value;
  if (value.startsWith('#')) return value;
  if (isSpecialProtocol(value)) return value;

  const resolved = new URL(value, baseUrl);

  if (resolved.origin === window.location.origin) {
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  }

  return resolved.toString();
}

function rewriteFragmentUrls(root, pageUrl) {
  if (!root) return;

  const selector =
    '[href], [src], [poster], form[action], source[src], audio[src], video[src], img[src], a[href], link[href]';

  root.querySelectorAll(selector).forEach((node) => {
    ['href', 'src', 'poster', 'action'].forEach((attr) => {
      if (!node.hasAttribute(attr)) return;
      const raw = node.getAttribute(attr);
      if (!raw) return;
      const nextValue = normalizeSameOriginUrl(raw, pageUrl);
      node.setAttribute(attr, nextValue);
    });
  });
}

function parseHtml(htmlText) {
  const parser = new DOMParser();
  return parser.parseFromString(htmlText, 'text/html');
}

async function fetchNextDocument(url) {
  const response = await fetch(url.toString(), {
    method: 'GET',
    cache: 'no-cache',
    headers: {
      'X-Requested-With': 'PJAX',
    },
  });

  if (!response.ok) {
    throw new Error(`PJAX fetch failed: ${response.status}`);
  }

  const html = await response.text();
  return parseHtml(html);
}

function syncDocumentHead(nextDoc) {
  document.title = nextDoc.title || document.title;
  const selector = 'meta[name="theme-color"]';
  const currentTheme = document.head.querySelector(selector);
  const nextTheme = nextDoc.head.querySelector(selector);
  if (nextTheme && currentTheme) currentTheme.content = nextTheme.content;
  else if (nextTheme) document.head.append(nextTheme.cloneNode(true));
  else currentTheme?.remove();
}

function syncBodyState(nextBody) {
  if (!nextBody || !document.body) return;

  document.body.className = nextBody.className || '';

  [...document.body.attributes].forEach((attr) => {
    if (attr.name.startsWith('data-')) {
      document.body.removeAttribute(attr.name);
    }
  });

  [...nextBody.attributes].forEach((attr) => {
    if (attr.name === 'class' || attr.name === 'style') return;
    if (attr.name.startsWith('data-')) {
      document.body.setAttribute(attr.name, attr.value);
    }
  });
}

function markCurrentStylesheetsManaged() {
  document
    .querySelectorAll('head link[rel="stylesheet"]')
    .forEach((link) => link.setAttribute('data-pjax-managed', 'true'));
}

function createStylesheetClone(link, href) {
  const clone = document.createElement('link');

  [...link.attributes].forEach((attr) => {
    if (attr.name === 'href') return;
    clone.setAttribute(attr.name, attr.value);
  });

  clone.removeAttribute('data-pjax-managed');
  clone.setAttribute('href', href);

  return clone;
}

function getComparableHref(value) {
  try {
    const url = new URL(value, window.location.origin);
    return `${url.pathname}${url.search}`;
  } catch (error) {
    return String(value || '');
  }
}

async function syncManagedStylesheets(nextDoc, nextUrl, isCurrent, versionStylesheet) {
  const currentManaged = [
    ...document.querySelectorAll(
      'head link[rel="stylesheet"][data-pjax-managed="true"]',
    ),
  ];

  const incomingLinks = [
    ...nextDoc.querySelectorAll('head link[rel="stylesheet"]'),
  ];

  const currentMap = new Map(
    currentManaged.map((node) => [getComparableHref(node.href), node]),
  );

  const nextItems = incomingLinks.map((link) => {
    const path = normalizeSameOriginUrl(
      link.getAttribute('href') || '',
      nextUrl,
    );
    const href = versionStylesheet ? versionStylesheet(path) : path;
    return {
      key: getComparableHref(href),
      href,
      source: link,
    };
  });

  const nextKeySet = new Set(nextItems.map((item) => item.key));

  // Keep the previous screen fully styled. Inactive links load in parallel
  // without changing its layout or being reused by a competing Back action.
  const pending = [];
  for (const [index, item] of nextItems.entries()) {
    if (currentMap.has(item.key)) continue;
    // Keep base styles ahead of any already-current page overrides.
    const nextShared = nextItems.slice(index + 1).find(next => currentMap.has(next.key));
    item.before = currentMap.get(nextShared?.key) || null;
    pending.push(item);
  }
  let deadline;
  let ready = false;
  try {
    const downloads = pending.map(item => new Promise((resolve, reject) => {
      const node = item.node = createStylesheetClone(item.source, item.href);
      node.media = 'not all';
      node.onload = resolve;
      node.onerror = () => reject(new Error(`Stylesheet failed: ${item.href}`));
      document.head.insertBefore(node, item.before);
    }));
    if (downloads.length) {
      await Promise.race([
        Promise.all(downloads),
        new Promise((_, reject) => {
          deadline = window.setTimeout(() => reject(new Error('Stylesheet timeout')), 8000);
        }),
      ]);
    }
    ready = isCurrent();
  } finally {
    if (deadline) window.clearTimeout(deadline);
    for (const { node } of pending) {
      if (!node) continue;
      node.onload = node.onerror = null;
      if (!ready) node.remove();
    }
  }
  if (!ready) return;

  // Apply all replacements together, in time for the same paint as the new main.
  for (const { node, source } of pending) {
    node.media = source.getAttribute('media') || '';
    node.setAttribute('data-pjax-managed', 'true');
  }
  for (const node of currentManaged) {
    if (!nextKeySet.has(getComparableHref(node.href))) node.remove();
  }
}

function getCurrentMain(selector = DEFAULT_MAIN_SELECTOR) {
  return document.querySelector(selector);
}

function getNextMain(nextDoc, selector = DEFAULT_MAIN_SELECTOR) {
  // Old calendar links need a document navigation so the app-only redirect runs in <head>.
  if (/^(?:calendar-|app-calendar)/.test(nextDoc.body?.dataset.page)) return null;
  return nextDoc.querySelector(selector);
}

function shouldHandleAnchor(anchor, event) {
  if (!anchor) return false;
  if (anchor.hasAttribute('download')) return false;
  if (anchor.getAttribute('target') === '_blank') return false;
  if (anchor.hasAttribute('data-no-pjax')) return false;
  if (isModifiedEvent(event)) return false;

  const href = anchor.getAttribute('href') || '';
  if (!href || href.startsWith('#')) return false;
  if (isSpecialProtocol(href)) return false;

  const url = new URL(href, window.location.href);

  if (!isPjaxAllowedUrl(url)) return false;

  const current = new URL(window.location.href);

  if (
    url.pathname === current.pathname &&
    url.search === current.search &&
    url.hash !== current.hash
  ) {
    return false;
  }

  return true;
}

let loadingTimer;
let loadingScreen;

function clearLoadingScreen() {
  window.clearTimeout(loadingTimer);
  loadingScreen?.remove();
  loadingScreen = null;
}

function showLoadingScreen() {
  const screen = document.createElement('div');
  screen.setAttribute('role', 'status');
  screen.setAttribute('aria-live', 'polite');
  // This cover must also work while common styles are being replaced.
  screen.style.cssText = `
    position:fixed;inset:0;z-index:2147483647;display:flex;justify-content:center;
    align-items:center;gap:6px;background:#f8fce9;color:#476527;
    font:750 17px/1.5 system-ui,sans-serif;letter-spacing:-.035em;touch-action:none;
  `;
  const mascot = document.createElement('img');
  mascot.alt = '';
  mascot.src = '/images/android-chrome-192x192.png';
  mascot.width = 52;
  mascot.height = 52;
  mascot.style.objectFit = 'contain';
  screen.append('불러오는 중이야', mascot);
  document.body.append(screen);
  loadingScreen = screen;
  // Never trap someone behind a cover if the server stops responding.
  loadingTimer = window.setTimeout(clearLoadingScreen, 8000);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    mascot.animate?.([{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }],
      { duration: 580, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out' });
  }
}

function setLoading(isLoading, softRefresh = false) {
  document.documentElement.classList.toggle(LOADING_CLASS, isLoading);
  document.body?.classList.toggle(LOADING_CLASS, isLoading);
  clearLoadingScreen();
  if (isLoading && !softRefresh) {
    loadingTimer = window.setTimeout(showLoadingScreen, 160);
  }
}

let isNavigating = false;
const PJAX_NAVIGATE_GLOBAL_KEY = '__mallinNavigate';
let currentNavToken = 0;

function markSameSiteDocumentNavigation(url) {
  if (new URL(url, window.location.href).origin === window.location.origin) {
    window.dispatchEvent(new Event('mallin:bgm-document-navigation'));
  }
}

export function navigateSitePage(href, options = {}) {
  const navigate = window[PJAX_NAVIGATE_GLOBAL_KEY];
  if (typeof navigate === 'function') {
    return navigate(href, { preserveHash: true, ...options });
  }

  markSameSiteDocumentNavigation(href);
  if (options.replace) {
    window.location.replace(href);
  } else {
    window.location.assign(href);
  }
}

export async function initPjaxRouter({
  mainSelector = DEFAULT_MAIN_SELECTOR,
  versionStylesheet,
  onAfterSwap = async () => {},
} = {}) {
  markCurrentStylesheetsManaged();
  if (versionStylesheet) {
    const token = currentNavToken;
    void syncManagedStylesheets(document, window.location.href,
      () => currentNavToken === token, versionStylesheet)
      .catch(error => console.warn('[pjax] keeping current styles:', error));
  }
  window.addEventListener('pagehide', clearLoadingScreen);
  let initializingPage = '';

  async function navigate(rawUrl, options = {}, fromHistory = false) {
    const {
      replace = false,
      scrollToTop = true,
      preserveHash = false,
      softRefresh = false,
    } = options;

    const nextUrl = new URL(rawUrl, window.location.href);

    const beforeNavigateEvent = new CustomEvent('mallin:before-pjax-navigate', {
      cancelable: true,
      detail: {
        from: window.location.href,
        to: nextUrl.toString(),
        options,
      },
    });

    if (!window.dispatchEvent(beforeNavigateEvent)) return;

    if (!isPjaxAllowedUrl(nextUrl)) {
      if (softRefresh) return false;
      markSameSiteDocumentNavigation(nextUrl);
      window.location.href = nextUrl.toString();
      return;
    }

    // Back and Forward already moved the browser's address to another page.
    if (isNavigating && !fromHistory) return;
    const navToken = ++currentNavToken;
    const isCurrent = () => navToken === currentNavToken;
    if (fromHistory && HISTORY_RELOAD_DURING_INIT.has(initializingPage)) {
      markSameSiteDocumentNavigation(window.location.href);
      window.location.reload();
      return;
    }

    isNavigating = true;
    initializingPage = '';
    setLoading(true, softRefresh);

    try {
      const nextDoc = await fetchNextDocument(nextUrl);
      if (!isCurrent()) return;

      const currentMain = getCurrentMain(mainSelector);
      const nextMain = getNextMain(nextDoc, mainSelector);

      if (!currentMain || !nextMain) {
        if (softRefresh) throw new Error('Refresh content unavailable');
        markSameSiteDocumentNavigation(nextUrl);
        window.location.href = nextUrl.toString();
        return;
      }

      rewriteFragmentUrls(nextMain, nextUrl.toString());
      await syncManagedStylesheets(nextDoc, nextUrl.toString(), isCurrent, versionStylesheet);
      if (!isCurrent()) return;
      syncDocumentHead(nextDoc);
      syncBodyState(nextDoc.body);

      if (replace) {
        window.history.replaceState({ pjax: true }, '', nextUrl.toString());
      } else {
        window.history.pushState({ pjax: true }, '', nextUrl.toString());
      }

      window.dispatchEvent(
        new CustomEvent('mallin:before-pjax-swap', {
          detail: {
            from: window.location.href,
            to: nextUrl.toString(),
          },
        }),
      );

      currentMain.replaceWith(nextMain);
      clearLoadingScreen();

      if (scrollToTop) {
        if (preserveHash && nextUrl.hash) {
          const target = document.querySelector(nextUrl.hash);
          if (target) {
            target.scrollIntoView({ block: 'start' });
          } else {
            window.scrollTo(0, 0);
          }
        } else {
          window.scrollTo(0, 0);
        }
      }

      initializingPage = document.body?.dataset.page || '';
      await onAfterSwap({
        url: nextUrl,
        doc: nextDoc,
        main: nextMain,
        isCurrent,
        softRefresh,
      });
      return true;
    } catch (error) {
      if (!isCurrent()) return;
      console.error('[pjax] navigation failed:', error);
      if (softRefresh) return false;
      markSameSiteDocumentNavigation(nextUrl);
      window.location.href = nextUrl.toString();
    } finally {
      if (isCurrent()) {
        setLoading(false);
        isNavigating = false;
        initializingPage = '';
      }
    }
  }

  window[PJAX_NAVIGATE_GLOBAL_KEY] = navigate;

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const anchor = event.target.closest('a[href]');
    if (!shouldHandleAnchor(anchor, event)) return;

    event.preventDefault();

    const href = anchor.getAttribute('href');
    navigate(href, {
      replace: false,
      scrollToTop: true,
      preserveHash: true,
    });
  });

  window.addEventListener('popstate', async () => {
    const nextUrl = new URL(window.location.href);

    if (!isPjaxAllowedUrl(nextUrl)) {
      currentNavToken += 1;
      markSameSiteDocumentNavigation(window.location.href);
      window.location.reload();
      return;
    }

    await navigate(nextUrl.toString(), {
      replace: true,
      scrollToTop: true,
      preserveHash: true,
    }, true);
  });
}
