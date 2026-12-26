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

function bindListSwipe(listEl, track, { canChangePage, changePage }, signal) {
  let gesture = null;
  let offset = 0;
  let motion = null;
  let suppressClickUntil = 0;

  function reset() {
    gesture = null;
    motion?.cancel();
    motion = null;
    offset = 0;
    track.style.removeProperty('transform');
  }

  function settle(delta) {
    const destination = -delta * listEl.clientWidth;
    const finish = () => {
      reset();
      if (delta) changePage(delta);
    };

    if (offset === destination || typeof track.animate !== 'function'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }

    const animation = track.animate([
      { transform: `translate3d(${offset}px, 0, 0)` },
      { transform: `translate3d(${destination}px, 0, 0)` },
    ], { duration: 230, easing: 'cubic-bezier(.22, .7, .26, 1)', fill: 'forwards' });
    motion = animation;
    animation.finished.then(() => {
      if (motion === animation) finish();
    }, () => {});
  }

  function cancelGesture() {
    if (gesture?.axis === 'horizontal') {
      suppressClickUntil = performance.now() + 500;
      settle(0);
    }
    gesture = null;
  }

  listEl.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) {
      cancelGesture();
      return;
    }
    if (motion) return;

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
      cancelGesture();
      return;
    }
    if (!gesture) return;
    const touch = event.touches[0];
    if (touch.identifier !== gesture.id) return;
    const deltaX = touch.clientX - gesture.startX;

    if (!gesture.axis) {
      const deltaY = Math.abs(touch.clientY - gesture.startY);
      if (!deltaX && !deltaY) return;

      // Cancel the first horizontal move before the browser locks native scrolling.
      gesture.axis = event.cancelable && Math.abs(deltaX) > deltaY ? 'horizontal' : 'vertical';
    }

    if (gesture.axis !== 'horizontal') return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();

    const direction = deltaX < 0 ? 1 : -1;
    const distance = Math.abs(deltaX);
    offset = Math.sign(deltaX) * (canChangePage(direction)
      ? Math.min(distance, listEl.clientWidth)
      : Math.min(distance * 0.25, 44));
    track.style.transform = `translate3d(${offset}px, 0, 0)`;
  }, { passive: false, signal });

  listEl.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0];
    if (!gesture || touch?.identifier !== gesture.id) return;
    const { axis, startX } = gesture;
    gesture = null;
    if (axis !== 'horizontal') return;

    suppressClickUntil = performance.now() + 500;
    const deltaX = touch.clientX - startX;
    const direction = deltaX < 0 ? 1 : -1;
    const threshold = Math.max(40, Math.min(72, listEl.clientWidth * 0.12));
    settle(Math.abs(deltaX) >= threshold && canChangePage(direction) ? direction : 0);
  }, { passive: true, signal });

  listEl.addEventListener('touchcancel', cancelGesture, { passive: true, signal });
  listEl.addEventListener('click', (event) => {
    if (event.detail === 0 || (!motion && performance.now() >= suppressClickUntil)) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  signal.addEventListener('abort', reset, { once: true });
  return reset;
}

export async function initPostDetailList() {
  const listEl = document.getElementById('detailPostList');
  const track = listEl?.querySelector('.post-detail-list__track');
  const rows = track?.querySelector('.post-detail-list__rows');
  const prevRows = track?.querySelector('.post-detail-list__preview--prev');
  const nextRows = track?.querySelector('.post-detail-list__preview--next');
  const prevBtn = document.getElementById('detailPrevBtn');
  const nextBtn = document.getElementById('detailNextBtn');
  const pageInfo = document.getElementById('detailPageInfo');

  if (!rows || !prevRows || !nextRows || !prevBtn || !nextBtn || !pageInfo) return;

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
    rows.innerHTML = `<div class="empty">다른 게시물을 불러오지 못했어.</div>`;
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

  function canChangePage(delta) {
    return page + delta >= 1 && page + delta <= totalPages;
  }

  function render() {
    const visiblePosts = [];
    for (const [pane, delta] of [[prevRows, -1], [rows, 0], [nextRows, 1]]) {
      pane.hidden = !canChangePage(delta);
      if (pane.hidden) {
        pane.replaceChildren();
        continue;
      }
      const start = (page + delta - 1) * perPage;
      const pagePosts = source.slice(start, start + perPage);
      pane.innerHTML = pagePosts.length
        ? pagePosts.map((post) => renderRow(post, currentId)).join('')
        : '<div class="empty">게시물이 없어.</div>';
      visiblePosts.push(...pagePosts);
    }

    pageInfo.textContent = `${page} / ${totalPages}`;
    prevBtn.disabled = !canChangePage(-1);
    nextBtn.disabled = !canChangePage(1);
    void updatePostListCommentCounts(visiblePosts, listEl);
  }

  function changePage(delta) {
    if (!canChangePage(delta)) return;
    page += delta;
    render();
  }

  const resetSwipe = totalPages > 1
    ? bindListSwipe(listEl, track, { canChangePage, changePage }, signal)
    : null;

  prevBtn.addEventListener('click', () => {
    resetSwipe?.();
    changePage(-1);
  }, { signal });
  nextBtn.addEventListener('click', () => {
    resetSwipe?.();
    changePage(1);
  }, { signal });

  render();
}
