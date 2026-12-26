import { loadPostSummaries, sortByDateDesc, formatMMDD } from './posts-repo.js';
import { updatePostListCommentCounts } from './post-list-counts.js';
import { renderPostListStats } from './post-stats.js';
import { getDisplayViews } from './post-views.js';

function getViews(post) {
  return getDisplayViews(post);
}

function getReactionCount(post) {
  return Number(post?.totalReactionsCount || 0);
}

function getAuthorNickname(post) {
  return String(post?.authorNickname || '익명').trim() || '익명';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderRow(post, currentId) {
  const isCurrent = Number(post?.id) === Number(currentId);

  return `
    <a
      class="post-row post-detail-row ${isCurrent ? 'is-current' : ''}"
      href="${post.url}"
      data-id="${post.id}"
      data-views="${getViews(post)}"
      ${isCurrent ? 'aria-current="page"' : ''}
    >
      <span class="post-detail-row__left">
        <span class="post-row__title post-detail-row__title">
          ${escapeHtml(post.isPrivate ? `🔒 ${post.title}` : post.title)}
          ${isCurrent ? '<span class="post-detail-row__badge">📍현재글</span>' : ''}
        </span>
      </span>

      <span class="post-row__meta post-detail-row__meta">
        ${formatMMDD(post.date)} · ${escapeHtml(getAuthorNickname(post))} · ${renderPostListStats(post, { views: getViews(post), reactions: getReactionCount(post) })}
      </span>
    </a>
  `;
}

function bindListSwipe(listEl, changePage, signal) {
  let gesture = null;
  let suppressClickUntil = 0;

  listEl.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) {
      gesture = null;
      return;
    }

    const touch = event.touches[0];
    gesture = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      axis: null,
    };
    suppressClickUntil = 0;
  }, { passive: true, signal });

  listEl.addEventListener('touchmove', (event) => {
    if (event.touches.length !== 1) {
      gesture = null;
      return;
    }
    if (!gesture) return;
    const touch = event.touches[0];
    if (touch.identifier !== gesture.id) return;

    if (!gesture.axis) {
      const deltaX = Math.abs(touch.clientX - gesture.startX);
      const deltaY = Math.abs(touch.clientY - gesture.startY);
      if (!deltaX && !deltaY) return;

      // Cancel the first horizontal move before the browser locks native scrolling.
      gesture.axis = event.cancelable && deltaX > deltaY ? 'horizontal' : 'vertical';
    }

    if (gesture.axis !== 'horizontal') return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  }, { passive: false, signal });

  listEl.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0];
    if (!gesture || touch?.identifier !== gesture.id) return;
    const { axis, startX } = gesture;
    gesture = null;
    if (axis !== 'horizontal') return;

    suppressClickUntil = performance.now() + 500;
    const deltaX = touch.clientX - startX;
    const threshold = Math.max(40, Math.min(72, listEl.clientWidth * 0.12));
    if (Math.abs(deltaX) >= threshold) changePage(deltaX < 0 ? 1 : -1);
  }, { passive: true, signal });

  listEl.addEventListener('touchcancel', () => { gesture = null; }, { passive: true, signal });
  listEl.addEventListener('click', (event) => {
    if (event.detail === 0 || performance.now() >= suppressClickUntil) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
}

export async function initPostDetailList() {
  const listEl = document.getElementById('detailPostList');
  const prevBtn = document.getElementById('detailPrevBtn');
  const nextBtn = document.getElementById('detailNextBtn');
  const pageInfo = document.getElementById('detailPageInfo');

  if (!listEl || !prevBtn || !nextBtn || !pageInfo) return;

  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('mallin:before-pjax-swap', () => listeners.abort(), { once: true, signal });

  const sp = new URLSearchParams(window.location.search);
  const currentId = Number(sp.get('id') || 0);

  let posts = [];
  try {
    posts = await loadPostSummaries(listEl.closest('main'));
  } catch (e) {
    if (signal.aborted || !listEl.isConnected) return;
    listeners.abort();
    console.error('[post-detail-list] load failed:', e);
    listEl.innerHTML = `<div class="empty">다른 게시물을 불러오지 못했어.</div>`;
    return;
  }
  if (signal.aborted || !listEl.isConnected) {
    listeners.abort();
    return;
  }

  const source = sortByDateDesc(posts);
  const perPage = 5;
  const totalPages = Math.max(1, Math.ceil(source.length / perPage));
  const currentIndex = source.findIndex((p) => Number(p.id) === currentId);
  let page = Math.floor(Math.max(0, currentIndex) / perPage) + 1;

  function render() {
    const start = (page - 1) * perPage;
    const pagePosts = source.slice(start, start + perPage);

    listEl.innerHTML =
      pagePosts.length === 0
        ? `<div class="empty">게시물이 없어.</div>`
        : pagePosts.map((post) => renderRow(post, currentId)).join('');

    pageInfo.textContent = `${page} / ${totalPages}`;
    prevBtn.disabled = page <= 1;
    nextBtn.disabled = page >= totalPages;
    void updatePostListCommentCounts(pagePosts, listEl);
  }

  function changePage(delta) {
    const nextPage = page + delta;
    if (nextPage < 1 || nextPage > totalPages) return;
    page = nextPage;
    render();
  }

  prevBtn.addEventListener('click', () => changePage(-1), { signal });
  nextBtn.addEventListener('click', () => changePage(1), { signal });
  if (totalPages > 1) bindListSwipe(listEl, changePage, signal);

  render();
}
