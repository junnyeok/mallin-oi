// assets/js/modules/layout-includes.js

function normalizeBase(base) {
  const value = String(base || './').trim();
  if (!value) return './';
  return value.endsWith('/') ? value : `${value}/`;
}

function detectBasePath() {
  const forced = document.body?.dataset?.base;
  if (forced) return normalizeBase(forced);

  const path = window.location.pathname || '';
  const isSubDir =
    path.includes('/account/') ||
    path.includes('/menu/') ||
    path.includes('/account') ||
    path.includes('/menu');

  return isSubDir ? '../' : './';
}

function getLayoutPage() {
  return String(document.body?.dataset?.page || '').trim().toLowerCase();
}

async function fetchPartial(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Failed to fetch: ${url} (${res.status})`);
  }
  return res.text();
}

async function injectPartial(whereEl, fileName, base) {
  if (!whereEl) return;

  const url = new URL(
    `${base}partials/${fileName}`,
    window.location.href,
  ).toString();

  try {
    const html = await fetchPartial(url);
    whereEl.innerHTML = html.replaceAll('__BASE__', base);
  } catch (error) {
    console.error(`[layout-includes] ${fileName} inject error:`, error);
    whereEl.innerHTML = '';
  }
}

/* ================= 로고 ================= */

function getLogoSrcByPage(page, base) {
  const map = {
    home: `${base}images/logo-home.png`,
    index: `${base}images/logo-home.png`,
    'calendar-study': `${base}images/logo-study.png`,
    'calendar-work': `${base}images/logo-work.png`,
    'calendar-event': `${base}images/logo-event.png`,
    login: `${base}images/logo-home.png`,
    signup: `${base}images/logo-home.png`,
    profile: `${base}images/logo-home.png`,
    mypage: `${base}images/logo-home.png`,
    write: `${base}images/logo-home.png`,
    post: `${base}images/logo-home.png`,
    'posts-all': `${base}images/logo-home.png`,
    'prev-mypage': `${base}images/logo-home.png`,
    'find-password': `${base}images/logo-home.png`,
    'reset-password': `${base}images/logo-home.png`,
    'profile-history': `${base}images/logo-home.png`,
    store: `${base}images/logo-home.png`,
    'store-item': `${base}images/logo-home.png`,
  };

  return map[page] || `${base}images/logo-home.png`;
}

function applyPageLogos(base) {
  const src = getLogoSrcByPage(getLayoutPage(), base);

  const headerLogo = document.getElementById('siteLogoImg');
  if (headerLogo && headerLogo.getAttribute('src') !== src) headerLogo.src = src;

  const footerLogo = document.getElementById('footerLogoImg');
  if (footerLogo && footerLogo.getAttribute('src') !== src) footerLogo.src = src;
}

function applyLayoutBase(base) {
  const setHref = (selector, href) => {
    document.querySelectorAll(selector).forEach((el) => {
      el.setAttribute('href', href);
    });
  };

  // header
  setHref('.site-header .logo', `${base}index.html`);
  setHref('.site-header .write-btn--all', `${base}posts-all.html`);
  setHref('.site-header .write-btn[href*="write.html"]', `${base}write.html`);
  setHref('.site-header [data-profile-btn]', `${base}login.html`);
  setHref('.site-header [data-auth-link]', `${base}login.html`);
  setHref('.site-header [data-mypage-link]', `${base}prev-mypage.html`);
  setHref('.site-header [data-notifications-page-link]', `${base}notifications.html`);
  setHref('.site-header .bgm-panel__quick-link', `${base}inventory.html#bgm-inventory`);
  setHref('.site-header a.site-stats__item[href*="view=members"]', `${base}community-members.html?view=members`);
  setHref('.site-header a.site-stats__item[href*="view=today"]', `${base}community-members.html?view=today`);

  const wordmark = document.getElementById('siteLogoWord');
  const wordmarkSrc = `${base}images/logo-word.png`;
  if (wordmark && wordmark.getAttribute('src') !== wordmarkSrc) wordmark.src = wordmarkSrc;

  // footer
  setHref('.site-footer .footer-brand__logo', `${base}index.html`);
  setHref('.site-footer .footer-link[href*="index.html"]', `${base}index.html`);
  setHref('.site-footer .footer-link[href*="posts-all.html"]', `${base}posts-all.html`);
  setHref('.site-footer .footer-link[href*="store.html"]', `${base}store.html`);
  setHref('.site-footer .footer-link[href*="mallin-plus.html"]', `${base}mallin-plus.html`);
}

function applyYear() {
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());
}

const GLOBAL_FLOATING_MODAL_CLASS = 'has-global-floating-modal';
const MODAL_STATE_CLASSES = [
  'attendance-popup-open',
  'study-category-modal-open',
  'work-category-modal-open',
  'event-category-modal-open',
  'work-repeat-modal-open',
];
const GLOBAL_FLOATING_MENU_IDS = [
  'notificationMenu',
  'bgmMenu',
  'pickleMenu',
];
const OPEN_MODAL_SELECTORS = [
  '.attendance-popup',
  '.login-required-popup.is-open',
  '.study-category-manager__modal:not([hidden])',
  '.work-category-manager__modal:not([hidden])',
  '.event-category-manager__modal:not([hidden])',
  '.work-repeat__modal:not([hidden])',
  '[role="dialog"][aria-modal="true"]:not([hidden], #serviceMenuPanel)',
].join(',');

let globalFloatingObserver = null;
let globalFloatingRaf = null;
let globalFloatingLifecycleBound = false;

function isVisibleModalElement(el) {
  if (!el || el.hidden || el.closest('[hidden]')) return false;

  const style = window.getComputedStyle?.(el);
  if (!style) return true;

  return style.display !== 'none' && style.visibility !== 'hidden';
}

function hasOpenModalState() {
  const hasModalStateClass = MODAL_STATE_CLASSES.some(
    (className) =>
      document.body?.classList.contains(className) ||
      document.documentElement?.classList.contains(className),
  );
  const hasVisibleModal = Array.from(
    document.querySelectorAll(OPEN_MODAL_SELECTORS),
  ).some(isVisibleModalElement);

  return hasVisibleModal || (hasModalStateClass && hasVisibleModal);
}

function setGlobalFloatingMenusHidden(isHidden) {
  GLOBAL_FLOATING_MENU_IDS.forEach((id) => {
    const menu = document.getElementById(id);
    if (!menu) return;

    if (isHidden) {
      menu.setAttribute('aria-hidden', 'true');
      menu.setAttribute('inert', '');
      menu.inert = true;

      if (menu.contains(document.activeElement)) {
        document.activeElement?.blur?.();
      }
      return;
    }

    if (menu.getAttribute('aria-hidden') === 'true') {
      menu.removeAttribute('aria-hidden');
    }
    menu.removeAttribute('inert');
    menu.inert = false;
  });
}

function updateGlobalFloatingState() {
  globalFloatingRaf = null;

  const isHidden = hasOpenModalState();
  document.body?.classList.toggle(GLOBAL_FLOATING_MODAL_CLASS, isHidden);
  setGlobalFloatingMenusHidden(isHidden);
}

function scheduleGlobalFloatingStateUpdate() {
  if (globalFloatingRaf) return;
  globalFloatingRaf = window.requestAnimationFrame(updateGlobalFloatingState);
}

function clearGlobalFloatingModalState() {
  if (globalFloatingRaf) {
    window.cancelAnimationFrame(globalFloatingRaf);
    globalFloatingRaf = null;
  }

  MODAL_STATE_CLASSES.forEach((className) => {
    document.body?.classList.remove(className);
    document.documentElement?.classList.remove(className);
  });
  document.body?.classList.remove(GLOBAL_FLOATING_MODAL_CLASS);
  setGlobalFloatingMenusHidden(false);
}

function initGlobalFloatingModalState() {
  if (!document.body) return;

  if (!globalFloatingObserver) {
    globalFloatingObserver = new MutationObserver(
      scheduleGlobalFloatingStateUpdate,
    );
    globalFloatingObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    globalFloatingObserver.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['class', 'hidden', 'style'],
    });
  }

  if (!globalFloatingLifecycleBound) {
    globalFloatingLifecycleBound = true;
    window.addEventListener(
      'mallin:before-pjax-swap',
      clearGlobalFloatingModalState,
    );
    window.addEventListener('pagehide', clearGlobalFloatingModalState);
  }

  scheduleGlobalFloatingStateUpdate();
}

export async function refreshLayoutState() {
  const base = detectBasePath();

  if (document.body) {
    document.body.dataset.base = base;
  }

  applyLayoutBase(base);
  applyPageLogos(base);
  applyYear();
  initGlobalFloatingModalState();
}

let layoutInjected = false;

export async function initLayoutIncludes({ onHeaderReady } = {}) {
  const base = detectBasePath();

  if (document.body) {
    document.body.dataset.base = base;
  }

  const headerHost = document.querySelector('[data-include="header"]');
  const footerHost = document.querySelector('[data-include="footer"]');

  if (!headerHost && !footerHost) {
    await refreshLayoutState();
    return;
  }

  if (!layoutInjected) {
    await Promise.all([
      injectPartial(headerHost, 'header.html', base).then(onHeaderReady),
      injectPartial(footerHost, 'footer.html', base),
    ]);
    layoutInjected = true;
  }

  await refreshLayoutState();
}
