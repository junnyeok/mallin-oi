// assets/js/modules/scroll-buttons.js
/* =================================================
  scroll-buttons.js

  - 공통 스크롤 버튼 스타일을 불러온 페이지: TOP / END

  [post.html]
  - TOP: 맨 위
  - 댓글: 좋아요/댓글 영역
  - END: 다른 게시물 영역

  [index / study / work / event / career]
  - PC / 모바일: TOP / END
    - END: 최신 업로드 패널이 있으면 해당 패널
    - 최신 업로드 패널이 없으면 마지막 콘텐츠 또는 페이지 하단

  [posts-all.html]
  - TOP / END(게시물 정렬)

  [write.html]
  - TOP / 본문 / END(등록 버튼)

  [mypage.html]
  - TOP / POST / END

  [store.html / store-item.html]
  - TOP / END

  [mallin-plus.html]
  - TOP / END

  [community-members.html]
  - TOP / END

  [notifications.html]
  - TOP / END

  [calendar-groups.html]
  - TOP / END(그룹 만들기 패널)
================================================= */

let scrollFabCleanup = null;
let siteBottomNavController = null;
const SCROLL_FAB_LOGO_URL = new URL(
  '../../../images/logo-home.png',
  import.meta.url,
).href;

function cleanupScrollFabEvents() {
  if (typeof scrollFabCleanup === 'function') {
    scrollFabCleanup();
    scrollFabCleanup = null;
  }
}

function isMobileViewport() {
  return (
    window.matchMedia?.('(max-width: 700px)').matches ||
    window.matchMedia?.('(hover: none) and (pointer: coarse)').matches
  );
}

function getPageType() {
  const path = window.location.pathname.toLowerCase();

  if (path.includes('post.html')) return 'post';
  if (path.includes('posts-all.html')) return 'posts-all';
  if (path.includes('write.html')) return 'write';
  if (path.includes('mypage.html')) return 'mypage';
  if (path.includes('profile-history.html')) return 'profile-history';
  if (path.includes('profile-setting.html')) return 'profile';
  if (path.includes('inventory.html')) return 'profile';
  if (path.includes('profile.html')) return 'profile';
  if (path.includes('store-item.html')) return 'store-item';
  if (path.includes('store.html')) return 'store';
  if (path.includes('calendar-study.html')) return 'calendar';
  if (path.includes('calendar-work.html')) return 'calendar';
  if (path.includes('calendar-event.html')) return 'calendar';
  if (path.includes('calendar-groups.html')) return 'calendar-groups';
  if (path.includes('suggestion.html')) return 'suggestion';
  if (path.includes('qna.html')) return 'qna';
  if (path.includes('notifications.html')) return 'notifications';
  if (path.includes('community-members.html')) return 'community-members';
  if (path.includes('mallin-plus.html')) return 'mallin-plus';

  const page = String(document.body?.dataset?.page || '')
    .trim()
    .toLowerCase();

  if (page === 'qna') return 'qna';
  if (page === 'post') return 'post';
  if (page === 'write') return 'write';
  if (page === 'mypage') return 'mypage';
  if (page === 'profile-history') return 'profile-history';
  if (
    page === 'profile' ||
    page === 'profile-setting' ||
    page === 'inventory'
  ) {
    return 'profile';
  }
  if (page === 'store-item') return 'store-item';
  if (page === 'store') return 'store';
  if (page === 'mallin-plus') return 'mallin-plus';

  if (
    page === 'calendar-study' ||
    page === 'calendar-work' ||
    page === 'calendar-event'
  ) {
    return 'calendar';
  }

  if (page === 'calendar-groups') return 'calendar-groups';

  if (page === 'suggestion') return 'suggestion';
  if (page === 'notifications') return 'notifications';
  if (page === 'community-members') return 'community-members';
  if (page === 'posts-all' || page === 'postsall' || page === 'all') {
    return 'posts-all';
  }

  if (
    page === 'home' ||
    page === 'index' ||
    page === 'study' ||
    page === 'work' ||
    page === 'event' ||
    page === 'career'
  ) {
    return 'home-like';
  }

  return 'default';
}

function isNativeCapacitorApp() {
  const capacitor = window.Capacitor;
  if (!capacitor) return false;

  if (typeof capacitor.isNativePlatform === 'function') {
    return capacitor.isNativePlatform() === true;
  }

  if (typeof capacitor.getPlatform === 'function') {
    return capacitor.getPlatform() !== 'web';
  }

  return capacitor.platform === 'ios' || capacitor.platform === 'android';
}

function shouldSkipScrollButtons(pageType) {
  const nativeApp = isNativeCapacitorApp();
  if (pageType === 'default') {
    return nativeApp || document.body.dataset.appMode === 'calendar';
  }

  return nativeApp && (pageType === 'calendar' || pageType === 'calendar-groups');
}

function isCalendarNavigation(pageType) {
  const page = document.body?.dataset?.page || '';
  const calendarPreview = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) &&
    new URLSearchParams(window.location.search).get('app') === 'calendar';
  return pageType === 'calendar' || pageType === 'calendar-groups' ||
    page.startsWith('app-calendar') ||
    document.body?.dataset?.appMode === 'calendar' ||
    document.documentElement.classList.contains('is-calendar-app-mode') ||
    isNativeCapacitorApp() || window.CalendarAppearance?.available || calendarPreview;
}

const SITE_NAV_ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5z"/>',
  top: '<path d="M12 20V5m-6 6 6-6 6 6"/>',
  posts: '<rect x="4.5" y="3.5" width="15" height="17" rx="2.5"/><path d="M8 8h8M8 12h8m-8 4h5"/>',
  write: '<path d="M12 5v14M5 12h14"/>',
  chat: '<path d="M20.5 11.5c0 4.4-3.8 7.5-8.5 7.5H9l-4.5 2 1.2-4.1A7 7 0 0 1 3.5 11.5C3.5 7.1 7.3 4 12 4s8.5 3.1 8.5 7.5Z"/><path d="M8 11.5h.1m3.85 0h.1m3.85 0h.1"/>',
  profile: '<circle cx="12" cy="7.4" r="3.4"/><path d="M4.5 20v-1.5a7.5 7.5 0 0 1 15 0V20z"/>',
};

function siteNavIcon(name) {
  return `<svg class="site-bottom-nav__icon${name === 'top' ? ' site-bottom-nav__icon--top' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SITE_NAV_ICONS[name]}</svg>`;
}

function siteNavHref(page) {
  return new URL(`../../../${page}.html`, import.meta.url).href;
}

function isMainHome() {
  const page = document.body?.dataset?.page;
  return page === 'home' || page === 'index';
}

function getSiteScrollY() {
  return window.scrollY || document.scrollingElement?.scrollTop || 0;
}

function getSiteNavActiveItem() {
  const page = document.body?.dataset?.page || '';
  if (isMainHome()) return 'home';
  if (['post', 'posts-all', 'post-reaction-members'].includes(page)) return 'posts';
  if (page === 'write') return 'write';
  if (page === 'profile' && new URLSearchParams(window.location.search).has('user')) return '';
  if (['profile', 'profile-setting', 'profile-history', 'inventory', 'mypage', 'prev-mypage'].includes(page)) return 'profile';
  return '';
}

function destroySiteBottomNav() {
  if (!siteBottomNavController) return;
  siteBottomNavController.destroy();
  siteBottomNavController = null;
}

function initSiteBottomNav(scrollBehavior) {
  if (siteBottomNavController) {
    siteBottomNavController.update();
    return;
  }

  const spacer = document.createElement('div');
  spacer.className = 'site-bottom-nav-spacer';
  spacer.setAttribute('aria-hidden', 'true');

  const nav = document.createElement('nav');
  nav.className = 'site-bottom-nav';
  nav.setAttribute('aria-label', '주요 메뉴');
  nav.innerHTML = `
    <div class="site-bottom-nav__items">
      <a class="site-bottom-nav__item" data-site-nav="home" href="${siteNavHref('index')}">
        <span class="site-bottom-nav__icon-wrap">${siteNavIcon('home')}${siteNavIcon('top')}</span>
        <span>홈</span>
      </a>
      <a class="site-bottom-nav__item" data-site-nav="posts" href="${siteNavHref('posts-all')}">
        <span class="site-bottom-nav__icon-wrap">${siteNavIcon('posts')}</span>
        <span>전체 글</span>
      </a>
      <a class="site-bottom-nav__item site-bottom-nav__item--write" data-site-nav="write" href="${siteNavHref('write')}">
        <span class="site-bottom-nav__icon-wrap">${siteNavIcon('write')}</span>
        <span>글쓰기</span>
      </a>
      <button type="button" class="site-bottom-nav__item" data-site-nav="chat">
        <span class="site-bottom-nav__icon-wrap">${siteNavIcon('chat')}</span>
        <span>채팅</span>
      </button>
      <a class="site-bottom-nav__item" data-site-nav="profile" data-profile-btn href="${siteNavHref('profile')}">
        <span class="site-bottom-nav__icon-wrap">${siteNavIcon('profile')}</span>
        <span>내 프로필</span>
      </a>
    </div>
    <div class="site-bottom-nav__notice" role="status"></div>
  `;
  document.body.append(spacer, nav);

  const home = nav.querySelector('[data-site-nav="home"]');
  const chat = nav.querySelector('[data-site-nav="chat"]');
  const notice = nav.querySelector('.site-bottom-nav__notice');
  let noticeTimer = null;

  function updateHome() {
    const toTop = getSiteScrollY() > 2;
    home.classList.toggle('is-scroll-top', toTop);
    home.setAttribute('aria-label', toTop ? '맨 위로 이동' : '홈으로 이동');
    home.title = toTop ? '맨 위로 이동' : '홈으로 이동';
  }

  home.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (getSiteScrollY() > 2) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: scrollBehavior });
    } else if (isMainHome()) {
      event.preventDefault();
    }
    // Returning home from the top uses the normal link and shared PJAX router.
  });

  function clearNotice() {
    window.clearTimeout(noticeTimer);
    notice.textContent = '';
  }

  chat.addEventListener('click', () => {
    clearNotice();
    notice.textContent = '채팅 기능을 준비하고 있어.';
    noticeTimer = window.setTimeout(clearNotice, 2400);
  });

  let lastWidth = window.innerWidth;
  let unoccludedHeight = window.innerHeight;
  function updateKeyboard() {
    const viewport = window.visualViewport;
    const height = viewport?.height ?? window.innerHeight;
    const editing = document.activeElement?.matches?.(
      'textarea, [contenteditable="true"], input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"])',
    );
    if (Math.abs(window.innerWidth - lastWidth) > 40) {
      lastWidth = window.innerWidth;
      unoccludedHeight = window.innerHeight;
    } else if (!editing) {
      unoccludedHeight = Math.max(unoccludedHeight, window.innerHeight, height);
    }
    nav.classList.toggle('is-keyboard-open', Boolean(editing && isMobileViewport() &&
      Math.max(window.innerHeight, unoccludedHeight) - height > 120));
  }

  function update() {
    document.body.classList.add('has-site-bottom-nav');
    const activeItem = getSiteNavActiveItem();
    const exactPages = { home: ['home', 'index'], posts: ['posts-all'], write: ['write'], profile: ['profile'] };
    nav.querySelectorAll('[data-site-nav]').forEach((item) => {
      const active = item.dataset.siteNav === activeItem;
      item.classList.toggle('is-active', active);
      if (active) {
        item.setAttribute('aria-current', exactPages[activeItem]?.includes(document.body.dataset.page) ? 'page' : 'location');
      } else {
        item.removeAttribute('aria-current');
      }
    });
    clearNotice();
    updateHome();
    updateKeyboard();
  }

  window.addEventListener('scroll', updateHome, { passive: true });
  window.addEventListener('resize', updateKeyboard, { passive: true });
  window.visualViewport?.addEventListener('resize', updateKeyboard, { passive: true });
  document.addEventListener('focusin', updateKeyboard);
  document.addEventListener('focusout', updateKeyboard);
  siteBottomNavController = {
    update,
    destroy() {
      clearNotice();
      window.removeEventListener('scroll', updateHome);
      window.removeEventListener('resize', updateKeyboard);
      window.visualViewport?.removeEventListener('resize', updateKeyboard);
      document.removeEventListener('focusin', updateKeyboard);
      document.removeEventListener('focusout', updateKeyboard);
      document.body.classList.remove('has-site-bottom-nav');
      spacer.remove();
      nav.remove();
    },
  };
  update();
}

function findLatestPanel() {
  const latestList = document.getElementById('latestList');
  if (!latestList) return null;
  return latestList.closest('.panel') || latestList;
}

function findLastMainContent() {
  const mainEl =
    document.querySelector('.site-main') || document.querySelector('main');
  if (!mainEl) return null;

  const candidates = Array.from(
    mainEl.querySelectorAll('.panel, section, article'),
  ).filter((el) => {
    if (!el) return false;
    if (el.closest('[data-include]')) return false;
    return true;
  });

  return candidates[candidates.length - 1] || mainEl;
}

function getHomeLikeTargets() {
  const latestPanel =
    document.getElementById('latestUploadSection') || findLatestPanel();

  return {
    bottomScrollEl: latestPanel || findLastMainContent(),
    hasLatestPanel: Boolean(latestPanel),
  };
}

function getPostTargets() {
  const reactionSection = document.querySelector('#postReactionsSection');
  const commentSection = document.querySelector('#postCommentsSection');
  const pagerSection = document.querySelector('.post-pager');

  const commentScrollEl = reactionSection || pagerSection || commentSection;
  const commentStateEl = reactionSection || commentSection || commentScrollEl;

  const bottomScrollEl =
    document.querySelector('#postOtherPostsSection') || null;

  return {
    commentSection,
    commentScrollEl,
    commentStateEl,
    bottomScrollEl,
  };
}

function getPostsAllTargets() {
  const bottomScrollEl =
    document.querySelector('.posts-all__featured-tabs') ||
    document.querySelector('.posts-all__list') ||
    null;

  return {
    bottomScrollEl,
  };
}

function getWriteTargets() {
  const bodyField = document.getElementById('body');
  const bodyRow = bodyField?.closest('.write-row') || bodyField || null;

  const submitBtn = document.getElementById('writeSubmitBtn');
  const submitArea =
    submitBtn?.closest('.write-actions') ||
    submitBtn?.closest('.write-form__bottom') ||
    submitBtn?.closest('.write-row') ||
    submitBtn?.parentElement ||
    submitBtn ||
    null;

  return {
    commentSection: bodyRow,
    commentScrollEl: bodyRow,
    commentStateEl: bodyRow,
    bottomScrollEl: submitArea,
  };
}

function getMypageTargets() {
  return {
    commentSection: null,
    commentScrollEl: null,
    commentStateEl: null,
  };
}

function getProfileTargets() {
  return {
    commentSection: null,
    commentScrollEl: null,
    commentStateEl: null,
  };
}

function getSuggestionTargets() {
  const bottomScrollEl =
    document.getElementById('suggestionList') ||
    document.getElementById('suggestionSection') ||
    null;

  return {
    bottomScrollEl,
  };
}

function getQnaTargets() {
  const bottomScrollEl =
    document.getElementById('suggestionList') ||
    document.getElementById('qnaSection') ||
    null;

  return {
    bottomScrollEl,
  };
}

function getCalendarGroupsTargets() {
  const bottomScrollEl =
    document.getElementById('calendarGroupCreatePanel')?.closest('.panel') ||
    document.getElementById('calendarGroupForm')?.closest('.panel') ||
    findLastMainContent();

  return {
    bottomScrollEl,
  };
}

function createFabButton(type, text, icon, ariaLabel) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'scroll-fab__btn';
  btn.setAttribute('data-scroll-fab', type);
  btn.setAttribute('aria-label', ariaLabel);

  const iconEl = document.createElement('span');
  iconEl.className = 'scroll-fab__icon';
  iconEl.setAttribute('aria-hidden', 'true');

  if (type === 'top' || type === 'bottom') {
    const logo = document.createElement('img');
    logo.className = 'scroll-fab__logo';
    if (type === 'bottom') logo.classList.add('scroll-fab__logo--end');
    logo.src = SCROLL_FAB_LOGO_URL;
    logo.alt = '';
    iconEl.appendChild(logo);
  } else {
    iconEl.textContent = icon;
  }

  const textEl = document.createElement('span');
  textEl.className = 'scroll-fab__text';
  textEl.textContent = text;

  btn.append(iconEl, textEl);
  return btn;
}

function getAbsoluteTop(el, extraOffset = 16) {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  return Math.max(0, window.pageYOffset + rect.top - extraOffset);
}

function updateSectionButtonState(btn, stateEl, activeOffset) {
  if (!btn) return;

  btn.disabled = false;
  btn.removeAttribute('disabled');
  btn.removeAttribute('aria-disabled');
  btn.classList.remove('is-disabled');
}

export function initScrollButtons(options = {}) {
  cleanupScrollFabEvents();

  const {
    topOffset = 60,
    bottomOffset = 240,
    sectionActiveOffset = 120,
    bottomActiveOffset = 160,
    scrollBehavior = 'smooth',
  } = options;

  const existingWrap = document.querySelector('[data-scroll-fab="wrap"]');
  if (existingWrap) existingWrap.remove();

  // PJAX에서도 다음 페이지가 공통 스타일을 사용할 때만 버튼을 표시한다.
  const stylesheet = document.head.querySelector(
    'link[rel="stylesheet"][href*="/scroll-buttons.css"]',
  );
  if (!stylesheet) {
    destroySiteBottomNav();
    return;
  }

  const pageType = getPageType();
  const prefersReduced =
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior = prefersReduced ? 'auto' : scrollBehavior;

  // Preserve calendar-specific controls. Every ordinary website page shares
  // one bottom navigation bar, which persists while PJAX replaces the main area.
  if (!isCalendarNavigation(pageType)) {
    initSiteBottomNav(behavior);
    return;
  }
  destroySiteBottomNav();
  if (shouldSkipScrollButtons(pageType)) return;

  const wrap = document.createElement('div');
  wrap.className = 'scroll-fab';
  wrap.setAttribute('data-scroll-fab', 'wrap');

  const btnTop = createFabButton('top', 'TOP', '', '상단으로 이동');
  const btnBottom = createFabButton('bottom', 'END', '', '하단으로 이동');

  let btnMajor = null;
  let btnComment = null;

  let majorScrollEl = null;
  let majorStateEl = null;

  let commentSection = null;
  let commentScrollEl = null;
  let commentStateEl = null;

  let bottomScrollEl = null;

  if (pageType === 'post') {
    const postTargets = getPostTargets();
    commentSection = postTargets.commentSection;
    commentScrollEl = postTargets.commentScrollEl;
    commentStateEl = postTargets.commentStateEl;
    bottomScrollEl = postTargets.bottomScrollEl;

    if (commentSection && commentScrollEl) {
      btnComment = createFabButton(
        'comment',
        '댓글',
        '💬',
        '댓글 영역으로 이동',
      );
    }

    if (bottomScrollEl) {
      btnBottom.setAttribute('aria-label', '다른 게시물로 이동');
    }
  }

  if (pageType === 'home-like') {
    const homeTargets = getHomeLikeTargets();
    bottomScrollEl = homeTargets.bottomScrollEl;

    if (homeTargets.hasLatestPanel) {
      btnBottom.setAttribute('aria-label', '최신 업로드로 이동');
    } else if (bottomScrollEl) {
      btnBottom.setAttribute('aria-label', '마지막 콘텐츠로 이동');
    } else {
      btnBottom.setAttribute('aria-label', '하단으로 이동');
    }
  }

  if (pageType === 'posts-all') {
    const postsAllTargets = getPostsAllTargets();
    bottomScrollEl = postsAllTargets.bottomScrollEl;

    if (bottomScrollEl) {
      btnBottom.setAttribute('aria-label', '게시물 목록으로 이동');
    } else {
      btnBottom.setAttribute('aria-label', '하단으로 이동');
    }
  }

  if (pageType === 'write') {
    const writeTargets = getWriteTargets();
    commentSection = writeTargets.commentSection;
    commentScrollEl = writeTargets.commentScrollEl;
    commentStateEl = writeTargets.commentStateEl;
    bottomScrollEl = writeTargets.bottomScrollEl;

    if (commentSection && commentScrollEl) {
      btnComment = createFabButton(
        'comment',
        '본문',
        '💬',
        '본문 입력칸으로 이동',
      );
    }

    if (bottomScrollEl) {
      btnBottom.setAttribute('aria-label', '등록 버튼으로 이동');
    } else {
      btnBottom.setAttribute('aria-label', '하단으로 이동');
    }
  }

  if (pageType === 'mypage') {
    const mypageTargets = getMypageTargets();
    commentSection = mypageTargets.commentSection;
    commentScrollEl = mypageTargets.commentScrollEl;
    commentStateEl = mypageTargets.commentStateEl;

    btnBottom.setAttribute('aria-label', '하단으로 이동');
  }

  if (pageType === 'profile') {
    const profileTargets = getProfileTargets();
    commentSection = profileTargets.commentSection;
    commentScrollEl = profileTargets.commentScrollEl;
    commentStateEl = profileTargets.commentStateEl;

    btnBottom.setAttribute('aria-label', '하단으로 이동');
  }

  if (
    pageType === 'store' ||
    pageType === 'store-item' ||
    pageType === 'mallin-plus'
  ) {
    btnBottom.setAttribute('aria-label', '페이지 하단으로 이동');
  }

  if (pageType === 'calendar') {
    btnBottom.setAttribute('aria-label', '페이지 하단으로 이동');
  }

  if (pageType === 'calendar-groups') {
    const calendarGroupsTargets = getCalendarGroupsTargets();
    bottomScrollEl = calendarGroupsTargets.bottomScrollEl;
    btnBottom.setAttribute(
      'aria-label',
      bottomScrollEl ? '그룹 만들기 영역으로 이동' : '페이지 하단으로 이동',
    );
  }

  if (pageType === 'suggestion') {
    const suggestionTargets = getSuggestionTargets();
    bottomScrollEl = suggestionTargets.bottomScrollEl;

    if (pageType === 'qna') {
      const qnaTargets = getQnaTargets();
      bottomScrollEl = qnaTargets.bottomScrollEl;
    }

    if (bottomScrollEl) {
      btnBottom.setAttribute('aria-label', '건의사항 목록으로 이동');
    } else {
      btnBottom.setAttribute('aria-label', '하단으로 이동');
    }
  }

  if (pageType === 'profile-history') {
    btnBottom.setAttribute('aria-label', '페이지 하단으로 이동');
  }

  wrap.appendChild(btnTop);
  if (btnMajor) wrap.appendChild(btnMajor);
  if (btnComment) wrap.appendChild(btnComment);
  wrap.appendChild(btnBottom);

  document.body.appendChild(wrap);

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior });
  }

  function scrollToMajorTarget() {
    if (!btnMajor || !majorScrollEl) return;

    const targetTop = getAbsoluteTop(majorScrollEl, 16);
    window.scrollTo({
      top: targetTop,
      behavior,
    });
  }

  function scrollToCommentTarget() {
    if (!btnComment || !commentScrollEl) return;

    const targetTop = getAbsoluteTop(commentScrollEl, 16);
    window.scrollTo({
      top: targetTop,
      behavior,
    });
  }

  function scrollToBottomTarget() {
    const pageTypeNow = getPageType();

    if (pageTypeNow === 'post' && bottomScrollEl) {
      const targetTop = getAbsoluteTop(bottomScrollEl, 16);
      window.scrollTo({ top: targetTop, behavior });
      return;
    }

    if (pageTypeNow === 'home-like' && bottomScrollEl) {
      const targetTop = getAbsoluteTop(bottomScrollEl, 16);
      window.scrollTo({ top: targetTop, behavior });
      return;
    }

    if (pageTypeNow === 'suggestion' && bottomScrollEl) {
      const targetTop = getAbsoluteTop(bottomScrollEl, 16);
      window.scrollTo({ top: targetTop, behavior });
      return;
    }

    if (pageTypeNow === 'posts-all' && bottomScrollEl) {
      const targetTop = getAbsoluteTop(bottomScrollEl, 16);
      window.scrollTo({ top: targetTop, behavior });
      return;
    }

    if (pageTypeNow === 'calendar-groups' && bottomScrollEl) {
      const targetTop = getAbsoluteTop(bottomScrollEl, 16);
      window.scrollTo({ top: targetTop, behavior });
      return;
    }

    if (pageTypeNow === 'write' && bottomScrollEl) {
      const submitBtn = document.getElementById('writeSubmitBtn');
      const writeNote = document.getElementById('writeNote');

      const targetEl = submitBtn || bottomScrollEl;
      const targetRect = targetEl.getBoundingClientRect();

      const noteRect = writeNote?.getBoundingClientRect?.() || null;
      const contentBottom = noteRect
        ? Math.max(targetRect.bottom, noteRect.bottom)
        : targetRect.bottom;

      const absoluteBottom = window.pageYOffset + contentBottom;

      const extraBottomSpace = isMobileViewport() ? 96 : 64;

      const targetTop = Math.max(
        0,
        absoluteBottom - window.innerHeight + extraBottomSpace,
      );

      window.scrollTo({
        top: targetTop,
        behavior,
      });
      return;
    }

    const maxY = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight,
    );

    window.scrollTo({
      top: maxY,
      behavior,
    });
  }

  btnTop.addEventListener('click', scrollToTop);
  if (btnMajor) btnMajor.addEventListener('click', scrollToMajorTarget);
  if (btnComment) btnComment.addEventListener('click', scrollToCommentTarget);
  btnBottom.addEventListener('click', scrollToBottomTarget);

  function updateCommentButtonState() {
    if (!btnComment) return;

    btnComment.disabled = false;
    btnComment.removeAttribute('disabled');
    btnComment.removeAttribute('aria-disabled');
    btnComment.classList.remove('is-disabled');
  }

  function updateState() {
    const buttons = [btnTop, btnMajor, btnComment, btnBottom].filter(Boolean);

    buttons.forEach((btn) => {
      btn.disabled = false;
      btn.removeAttribute('disabled');
      btn.removeAttribute('aria-disabled');
      btn.classList.remove('is-disabled');
    });
  }

  let rafId = null;
  function onScroll() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      updateState();
    });
  }

  let resizeTimer = null;
  let lastViewportWidth = window.innerWidth;

  function onResize() {
    if (resizeTimer) clearTimeout(resizeTimer);

    resizeTimer = setTimeout(() => {
      const nextWidth = window.innerWidth;
      const widthChanged = Math.abs(nextWidth - lastViewportWidth) > 40;

      lastViewportWidth = nextWidth;

      // 모바일 Safari/Chrome은 주소창 접힘/펼침만으로 resize가 자주 발생함.
      // 폭 변화가 거의 없으면 버튼 재생성을 하지 않고 상태만 갱신한다.
      if (isMobileViewport() && !widthChanged) {
        updateState();
        return;
      }

      initScrollButtons(options);
    }, 160);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });

  scrollFabCleanup = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    if (resizeTimer) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }

    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
  };

  updateState();
}
