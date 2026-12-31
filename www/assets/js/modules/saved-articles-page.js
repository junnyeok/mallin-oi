import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { getSavedArticles as getLegacyArticles, removeArticle as removeLegacyArticle, savedArticlesChanged } from './saved-articles.js';

const PAGE_SIZE = 10;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// The offline HTML and the site router can import this module under different URLs.
const readyKey = Symbol.for('mallinoi.savedArticlesReady');

export function initSavedArticlesPage() {
  const page = document.getElementById('savedArticlesPage');
  if (!page) return;
  page[readyKey] ??= loadSavedArticlesPage(page);
  return page[readyKey];
}

async function loadSavedArticlesPage(page) {
  const heading = page.querySelector('h1');
  const list = page.querySelector('ul');
  const pager = page.querySelector('.list-pagination');
  const empty = page.querySelector('#savedArticlesEmpty');
  const status = page.querySelector('#savedArticlesStatus');
  const login = page.querySelector('#savedArticlesLogin');
  const legacy = page.querySelector('#legacySavedArticles');
  const listeners = new AbortController();
  const active = () => !listeners.signal.aborted && page.isConnected;
  let currentPage = 1;

  window.addEventListener('mallin:before-pjax-swap', () => listeners.abort(), {
    once: true,
    signal: listeners.signal,
  });

  function clearList() {
    list.replaceChildren();
    list.hidden = true;
    empty.hidden = true;
    renderListPagination(pager, { page: currentPage, totalPages: 0 });
    syncListSwipe(list, { page: currentPage, totalPages: 0 });
  }

  function fillPage(target, articles, { showSnapshot, removeArticle }) {
    target.replaceChildren();

    for (const article of articles) {
      const item = element('li', 'saved-articles__item');
      const row = element('div', 'saved-articles__row');
      const link = element(article.url ? 'a' : 'div', 'saved-articles__link');
      if (article.url) link.href = article.url;
      link.append(
        element('span', 'saved-articles__title', article.title),
        element('span', 'saved-articles__date', new Date(article.savedAt).toLocaleDateString('ko-KR')),
      );

      const remove = element('button', 'saved-articles__remove', '저장 취소');
      remove.type = 'button';
      remove.setAttribute('aria-label', article.title + ' 저장 취소');
      if (removeArticle) remove.addEventListener('click', async () => {
        remove.disabled = true;
        try {
          await removeArticle(article.id);
          if (!active()) return;
          status.textContent = '게시글 저장을 취소했어.';
          heading.focus({ preventScroll: true });
        } catch {
          if (active()) status.textContent = '저장을 취소하지 못했어. 다시 시도해줘.';
        } finally {
          remove.disabled = false;
        }
      });

      row.append(link, remove);
      item.append(row);
      if (showSnapshot && article.body) {
        const snapshot = element('details', 'saved-articles__snapshot');
        snapshot.append(element('summary', '', '기기에 저장한 본문'), element('p', '', article.body));
        item.append(snapshot);
      }
      target.append(item);
    }
  }

  function render(articles, removeArticle, { showSnapshot = false } = {}) {
    const totalPages = Math.ceil(articles.length / PAGE_SIZE);
    currentPage = Math.min(currentPage, Math.max(1, totalPages));

    function itemsOnPage(page) {
      const start = (page - 1) * PAGE_SIZE;
      return articles.slice(start, start + PAGE_SIZE);
    }

    function changePage(nextPage) {
      currentPage = nextPage;
      render(articles, removeArticle, { showSnapshot });
    }

    empty.hidden = articles.length > 0;
    list.hidden = articles.length === 0;
    fillPage(list, itemsOnPage(currentPage), { showSnapshot, removeArticle });

    renderListPagination(pager, { page: currentPage, totalPages, onPageChange: changePage });
    syncListSwipe(list, {
      page: currentPage,
      totalPages,
      onPageChange: changePage,
      renderPreview(nextPage, pane) {
        fillPage(pane, itemsOnPage(nextPage), { showSnapshot });
      },
    });
  }

  // The old device-only downloads remain available through the explicit offline route.
  if (new URLSearchParams(location.search).has('offline')) {
    heading.textContent = '이전에 오프라인에 저장한 글';
    document.title = `${heading.textContent} | 말린오이닷컴`;
    const renderLegacy = () => render(getLegacyArticles(), removeLegacyArticle, { showSnapshot: true });
    document.addEventListener(savedArticlesChanged, renderLegacy, { signal: listeners.signal });
    renderLegacy();
    return;
  }

  if (legacy) legacy.hidden = !getLegacyArticles().length;
  status.textContent = '저장한 게시글을 불러오는 중이야.';

  await Promise.all([
    import('./auth-store.js'),
    import('./post-bookmarks.js'),
  ]).then(([auth, bookmarks]) => {
    if (!active()) return;
    let generation = 0;
    let userId = null;

    login?.addEventListener('click', () => void auth.requireLogin(), { signal: listeners.signal });

    async function refresh({ clear = false } = {}) {
      const current = ++generation;
      if (clear) {
        userId = null;
        clearList();
        if (login) login.hidden = true;
        status.textContent = '저장한 게시글을 불러오는 중이야.';
      }
      const isCurrent = () => active() && generation === current;
      try {
        const user = await auth.getCurrentUser();
        if (!isCurrent()) return;
        if (!user) {
          userId = null;
          clearList();
          const anonymous = auth.getAuthStatus() === 'anonymous';
          if (login) login.hidden = !anonymous;
          status.textContent = anonymous
            ? '로그인하면 저장한 게시글을 확인할 수 있어.'
            : '로그인 정보를 확인하지 못했어. 잠시 후 다시 시도해줘.';
          return;
        }
        userId = user.id;
        if (login) login.hidden = true;
        const articles = await bookmarks.loadPostBookmarks(user.id);
        if (!isCurrent()) return;
        render(articles, (id) => bookmarks.removePostBookmark(user.id, id));
        status.textContent = '';
      } catch (error) {
        if (!isCurrent()) return;
        console.warn('[saved-articles] bookmark list failed:', error);
        status.textContent = '저장한 게시글을 불러오지 못했어. 다시 시도해줘.';
      }
    }

    window.addEventListener('auth-changed', () => {
      currentPage = 1;
      void refresh({ clear: true });
    }, { signal: listeners.signal });
    window.addEventListener('online', () => void refresh({ clear: true }), { signal: listeners.signal });
    document.addEventListener(bookmarks.postBookmarksChanged, (event) => {
      if (event.detail?.userId === userId) void refresh();
    }, { signal: listeners.signal });
    return refresh({ clear: true });
  }).catch((error) => {
    if (!active()) return;
    console.warn('[saved-articles] bookmark initialization failed:', error);
    status.textContent = '저장한 게시글을 불러오지 못했어. 인터넷 연결 후 다시 시도해줘.';
  });
}

initSavedArticlesPage();
