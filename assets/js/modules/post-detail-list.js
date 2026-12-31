import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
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

export async function initPostDetailList() {
  const rows = document.getElementById('detailPostList');
  const pager = document.getElementById('detailPostPagination');

  if (!rows || !pager) return;

  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('mallin:before-pjax-swap', () => listeners.abort(), { once: true, signal });

  const sp = new URLSearchParams(window.location.search);
  const currentId = Number(sp.get('id') || 0);

  let posts = [];
  try {
    posts = await loadPostSummaries(rows.closest('main'));
  } catch (e) {
    if (signal.aborted || !rows.isConnected) return;
    listeners.abort();
    console.error('[post-detail-list] load failed:', e);
    rows.innerHTML = `<div class="empty">다른 게시물을 불러오지 못했어.</div>`;
    return;
  }
  if (signal.aborted || !rows.isConnected) {
    listeners.abort();
    return;
  }

  const source = sortByDateDesc(posts);
  const perPage = 5;
  const totalPages = Math.max(1, Math.ceil(source.length / perPage));
  const currentIndex = source.findIndex((p) => Number(p.id) === currentId);
  let page = Math.floor(Math.max(0, currentIndex) / perPage) + 1;

  function postsForPage(number) {
    const start = (number - 1) * perPage;
    return source.slice(start, start + perPage);
  }

  function changePage(nextPage) {
    if (signal.aborted || nextPage === page) return;
    page = nextPage;
    render();
  }

  function render() {
    const visiblePosts = postsForPage(page);
    rows.innerHTML = visiblePosts.length
      ? visiblePosts.map((post) => renderRow(post, currentId)).join('')
      : '<div class="empty">게시물이 없어.</div>';

    renderListPagination(pager, { page, totalPages, onPageChange: changePage });
    syncListSwipe(rows, {
      page,
      totalPages,
      onPageChange: changePage,
      renderPreview(nextPage, preview) {
        const previewPosts = postsForPage(nextPage);
        preview.innerHTML = previewPosts.map((post) => renderRow(post, currentId)).join('');
        void updatePostListCommentCounts(previewPosts, preview);
      },
    });
    void updatePostListCommentCounts(visiblePosts, rows);
  }

  render();
}
