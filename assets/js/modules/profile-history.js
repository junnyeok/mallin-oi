import { supabase } from './supabase-client.js';
import { getCurrentUser, loginHref } from './auth-store.js';
import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { acknowledgeRelatedPage } from './notification-visit.js';
import { formatPickleChange, formatPickleNumber, getSeoulDateKey, loadPickleWallet } from './pickle-wallet.js';

const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const { renderTextWithEmoticons } = await import(
  `./emoticons.js?v=${MODULE_VERSION}`
);

const PAGE_SIZE = 5;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SEOUL_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatDateTime(dateStr) {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  const dateKey = getSeoulDateKey(date);
  return dateKey ? `${dateKey.replaceAll('-', '.')} ${SEOUL_TIME_FORMAT.format(date)}` : '-';
}

function formatDateOnly(dateStr) {
  return dateStr ? getSeoulDateKey(dateStr) : '';
}

function trimCommentPreview(text, max = 100) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return '(내용 없음)';

  const parts = clean.split(/(\[emo:[a-z0-9-]+\])/gi).filter(Boolean);

  let result = '';
  let length = 0;
  let truncated = false;

  for (const part of parts) {
    const isToken = /^\[emo:[a-z0-9-]+\]$/i.test(part);
    const unitLength = isToken ? 2 : part.length;

    if (length + unitLength > max) {
      if (!isToken) {
        const remain = Math.max(0, max - length);
        if (remain > 0) result += part.slice(0, remain);
      }
      truncated = true;
      break;
    }

    result += part;
    length += unitLength;
  }

  return truncated ? `${result}...` : result;
}

function normalizeKeyword(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function includesKeyword(values, keyword) {
  if (!keyword) return true;

  return values.some((value) =>
    String(value || '')
      .toLowerCase()
      .includes(keyword),
  );
}

function getQueryTab() {
  const sp = new URLSearchParams(window.location.search);
  const tab = String(sp.get('tab') || 'all')
    .trim()
    .toLowerCase();

  return ['all', 'pickle', 'post', 'comment'].includes(tab) ? tab : 'all';
}

function getPickleReasonLabel(entry) {
  const label = String(entry?.reason_label || '').trim();
  if (label) return label;

  if (entry?.reason_code === 'weekly_attendance_bonus') {
    return '주간 출석 보너스';
  }

  return '피클 내역';
}

function getPickleDescription(entry) {
  const description = String(entry?.description || '').trim();
  if (description) return description;

  if (entry?.reason_code === 'weekly_attendance_bonus') {
    return '월요일부터 일요일까지 7일 출석을 완료해서 보너스를 받았어.';
  }

  return '피클 내역이야.';
}

function renderPickleRow(entry, selectedIds) {
  const amount = Number(entry?.amount || 0);
  const amountText = formatPickleChange(amount);
  const amountClass = amount < 0 ? 'history-row__amount--spent' : 'history-row__amount--earned';
  const reasonLabel = getPickleReasonLabel(entry);
  const description = getPickleDescription(entry);

  return `
    <div class="history-row history-row--pickle${selectedIds ? ' history-row--selectable history-row--ledger-selectable' : ''}">
      ${renderSelectCheckbox(entry.id, selectedIds, reasonLabel)}
      <div class="history-row__ledger">
        <div class="history-row__main">
          <div class="history-row__title">${escapeHtml(reasonLabel)}</div>
          <div class="history-row__body">${escapeHtml(description)}</div>
          <div class="history-row__meta">${formatDateTime(entry?.created_at)}</div>
        </div>
        <div class="history-row__side">
          <span class="history-row__amount ${amountClass}">${escapeHtml(amountText)} <span>피클</span></span>
        </div>
      </div>
    </div>
  `;
}

function renderSelectCheckbox(id, selectedIds, label) {
  if (!selectedIds) return '';
  const checked = selectedIds.has(String(id)) ? 'checked' : '';

  return `
    <label class="history-row__check" data-list-swipe-ignore>
      <input
        type="checkbox"
        aria-label="${escapeHtml(label)} 선택"
        data-history-select-item="${escapeHtml(id)}"
        ${checked}
      />
    </label>
  `;
}

function renderPostRow(post, selectedIds) {
  return `
    <div class="history-row history-row--selectable">
      ${renderSelectCheckbox(post.id, selectedIds, post.title || '게시글')}
      <a class="history-row__link" href="${post.url}">
        <div class="history-row__main">
          <div class="history-row__title">${escapeHtml(post.title)}</div>
        </div>
        <span class="history-row__meta">
          <span>${formatDateTime(post.createdAt || post.date)}</span>
        </span>
      </a>
    </div>
  `;
}

function renderCommentRow(comment, postMap, selectedIds) {
  const post = postMap.get(Number(comment.post_id));
  const postTitle = post?.title || `게시물 #${comment.post_id}`;
  const postUrl = `./post.html?id=${encodeURIComponent(comment.post_id)}`;
  const isPrivatePost = !!post?.is_private;
  const isReply =
    Number(comment.parent_comment_id || comment.reply_to_comment_id || 0) > 0;

  const preview = isPrivatePost
    ? '비밀 게시글의 댓글은 프로필에서 내용이 표시되지 않아.'
    : trimCommentPreview(comment.body);

  return `
    <div class="history-row history-row--selectable">
      ${renderSelectCheckbox(comment.id, selectedIds, `${postTitle} ${isReply ? '답글' : '댓글'}`)}
      <a class="history-row__link" href="${postUrl}">
        <div class="history-row__main">
          <div class="history-row__title">
            ${escapeHtml(postTitle)}
            <span class="history-row__kind">${isReply ? '답글' : '댓글'}</span>
          </div>
          <div class="history-row__body">
            ${renderTextWithEmoticons(preview, {
              imageClass: 'inline-emoticon inline-emoticon--compact',
            })}
          </div>
        </div>
        <span class="history-row__meta">
          <span>${formatDateTime(comment.created_at)}</span>
        </span>
      </a>
    </div>
  `;
}

async function loadPickleActivity() {
  const { data, error } = await supabase
    .rpc('get_pickle_activity_history')
    .select(
      'id, amount, reason_code, reason_label, description, source_post_id, source_comment_id, awarded_on, created_at',
    )
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (error) throw error;
  return data || [];
}

async function loadMyPostsByAuthorId(authorId) {
  if (!authorId) return [];

  const { data, error } = await supabase
    .from('posts')
    .select(
      'id, title, body, tags, pinned, views, media_items, author_id, author_nickname, created_at, updated_at, is_private',
    )
    .eq('author_id', authorId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (error) throw error;

  return (data || []).map((row) => ({
    id: row.id,
    title: String(row?.title || ''),
    body: String(row?.body || ''),
    date: formatDateOnly(row?.created_at),
    createdAt: row?.created_at,
    updatedAt: row?.updated_at,
    tags: Array.isArray(row?.tags) ? row.tags : [],
    authorId: row?.author_id || '',
    authorNickname: String(row?.author_nickname || '익명'),
    isPrivate: !!row?.is_private,
    url: `./post.html?id=${encodeURIComponent(row.id)}`,
  }));
}

async function loadCommentsWithPostsByAuthorId(userId) {
  const { data: comments, error } = await supabase
    .from('post_comments')
    .select(
      'id, post_id, parent_comment_id, reply_to_comment_id, reply_to_nickname, body, created_at',
    )
    .eq('author_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (error) throw error;

  const postIds = Array.from(
    new Set(
      (comments || []).map((item) => Number(item.post_id)).filter(Boolean),
    ),
  );

  let postRows = [];

  if (postIds.length) {
    const { data, error: postError } = await supabase
      .from('posts_public_list')
      .select('id, title, is_private')
      .in('id', postIds);

    if (postError) throw postError;
    postRows = data || [];
  }

  return {
    comments: comments || [],
    postMap: new Map(postRows.map((post) => [Number(post.id), post])),
  };
}

function applyTab(tab) {
  const tabs = document.querySelectorAll('[data-history-tab]');
  const panels = document.querySelectorAll('[data-history-panel]');

  tabs.forEach((btn) => {
    const isActive = btn.dataset.historyTab === tab;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });

  panels.forEach((panel) => {
    const panelTab = panel.dataset.historyPanel;
    const isVisible = tab === 'all' || panelTab === tab;
    panel.classList.toggle('is-hidden', !isVisible);
  });

  const keywordInput = $('historyKeyword');
  if (keywordInput) {
    keywordInput.placeholder = {
      all: '피클 내역, 글, 댓글 검색',
      pickle: '적립·사용 사유 검색',
      post: '게시글 제목, 내용 검색',
      comment: '댓글 내용, 게시글 제목 검색',
    }[tab];
  }
}

function getSelectedDateValue(dateInput) {
  return String(dateInput?.value || '').trim();
}

function filterByDate(items, getDateValue, selectedDate) {
  if (!selectedDate) return items;

  return items.filter(
    (item) => formatDateOnly(getDateValue(item)) === selectedDate,
  );
}

function filterPostsByKeyword(posts, keyword) {
  if (!keyword) return posts;

  return posts.filter((post) =>
    includesKeyword([post.title, post.body], keyword),
  );
}

function filterCommentsByKeyword(comments, postMap, keyword) {
  if (!keyword) return comments;

  return comments.filter((comment) => {
    const post = postMap.get(Number(comment.post_id));
    return includesKeyword([comment.body, post?.title], keyword);
  });
}

function paginateItems(items, page, pageSize = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize;

  return {
    totalPages,
    currentPage,
    pagedItems: items.slice(start, end),
  };
}

function getOrCreatePager(listEl) {
  if (!listEl) return null;

  const listBlock = listEl.closest('.list-swipe') || listEl;
  let pagerEl = listBlock.nextElementSibling;

  if (pagerEl && pagerEl.classList.contains('list-pagination')) {
    return pagerEl;
  }

  pagerEl = document.createElement('nav');
  pagerEl.className = 'list-pagination';
  const title = listBlock.parentElement.querySelector('.history-section__title')?.textContent;
  pagerEl.setAttribute('aria-label', title ? `${title} 페이지 이동` : '페이지 이동');
  listBlock.insertAdjacentElement('afterend', pagerEl);
  return pagerEl;
}

function renderEmpty(listEl, pagerEl, emptyText) {
  if (listEl) {
    listEl.innerHTML = `<div class="history-empty">${emptyText}</div>`;
    syncListSwipe(listEl, { page: 1, totalPages: 0 });
  }

  if (pagerEl) {
    pagerEl.innerHTML = '';
    pagerEl.hidden = true;
  }
}

function renderSection({
  listEl,
  items,
  renderItem,
  emptyText,
  type,
  pageState,
  onPageChange,
}) {
  if (!listEl) return;

  const pagerEl = getOrCreatePager(listEl);

  if (!items.length) {
    renderEmpty(listEl, pagerEl, emptyText);
    pageState[type] = 1;
    return;
  }

  const { totalPages, currentPage, pagedItems } = paginateItems(
    items,
    pageState[type] || 1,
  );

  pageState[type] = currentPage;
  listEl.innerHTML = pagedItems.map(renderItem).join('');

  function changePage(nextPage) {
    pageState[type] = nextPage;
    onPageChange();
  }

  renderListPagination(pagerEl, { page: currentPage, totalPages, onPageChange: changePage });
  syncListSwipe(listEl, {
    page: currentPage,
    totalPages,
    onPageChange: changePage,
    renderPreview(nextPage, pane) {
      const { pagedItems: previewItems } = paginateItems(items, nextPage);
      pane.innerHTML = previewItems.map(renderItem).join('');
    },
  });
}

export async function initProfileHistory({ isNavigationCurrent = () => true } = {}) {
  if (document.body?.dataset?.page !== 'profile-history') return;
  const pageRoot = document.querySelector('main');
  const isCurrent = () => pageRoot?.isConnected && isNavigationCurrent();

  const currentUser = await getCurrentUser();
  if (!isCurrent()) return;

  if (!currentUser) {
    window.location.href = loginHref();
    return;
  }

  const dateInput = $('historyDate');
  const keywordInput = $('historyKeyword');
  const searchBtn = $('historySearchBtn');
  const resetBtn = $('historyResetBtn');
  const resultEl = $('historySearchResult');

  const pickleListEl = $('historyPickleList');
  const postListEl = $('historyPostList');
  const commentListEl = $('historyCommentList');
  const selectionControls = Object.entries({
    pickle: pickleListEl,
    post: postListEl,
    comment: commentListEl,
  }).map(([type, list]) => ({
    type,
    list,
    toggle: pageRoot.querySelector(`[data-history-select="${type}"]`),
    actions: pageRoot.querySelector(`[data-history-selection="${type}"]`),
    count: pageRoot.querySelector(`[data-history-selection-count="${type}"]`),
    remove: pageRoot.querySelector(`[data-history-delete="${type}"]`),
  }));

  let activeTab = getQueryTab();
  const rows = { pickle: [], post: [], comment: [] };
  let commentPostMap = new Map();

  let selectionType = null;
  let historyReady = false;
  let isDeleting = false;
  const selectedIds = new Set();

  const pageState = {
    pickle: 1,
    post: 1,
    comment: 1,
  };

  function resetAllPages() {
    pageState.pickle = 1;
    pageState.post = 1;
    pageState.comment = 1;
  }

  function updateSelectionUi() {
    for (const { type, list, toggle, actions, count, remove } of selectionControls) {
      const selecting = selectionType === type;
      const selectionCount = selecting ? selectedIds.size : 0;
      toggle.textContent = selecting ? '선택 취소' : '선택';
      toggle.setAttribute('aria-expanded', String(selecting));
      toggle.disabled = !historyReady || isDeleting;
      actions.hidden = !selecting;
      count.textContent = `${selectionCount}개 선택됨`;
      remove.disabled = isDeleting || selectionCount === 0;
      list.querySelectorAll('[data-history-select-item]').forEach((input) => {
        input.disabled = isDeleting;
      });
    }
  }

  function getFilteredData() {
    const selectedDate = getSelectedDateValue(dateInput);
    const keyword = normalizeKeyword(keywordInput?.value);

    const filteredPickles = filterByDate(
      rows.pickle,
      (item) => item.created_at,
      selectedDate,
    ).filter((item) => includesKeyword([getPickleReasonLabel(item), getPickleDescription(item), item.amount], keyword));

    const filteredPosts = filterPostsByKeyword(
      filterByDate(
        rows.post,
        (item) => item.createdAt || item.date,
        selectedDate,
      ),
      keyword,
    );

    const filteredComments = filterCommentsByKeyword(
      filterByDate(rows.comment, (item) => item.created_at, selectedDate),
      commentPostMap,
      keyword,
    );

    return {
      selectedDate,
      keyword,
      filteredPickles,
      filteredPosts,
      filteredComments,
    };
  }

  function renderResultText(selectedDate, keyword) {
    if (!resultEl) return;

    if (selectedDate && keyword) {
      resultEl.textContent = `${selectedDate} 날짜와 “${keyword}” 검색어가 모두 포함된 결과를 보여주고 있어.`;
      return;
    }

    if (selectedDate) {
      resultEl.textContent = `${selectedDate} 기준으로 검색한 결과를 보여주고 있어.`;
      return;
    }

    if (keyword) {
      resultEl.textContent = `“${keyword}” 검색어가 포함된 내역을 보여주고 있어.`;
      return;
    }

    resultEl.textContent = '전체 내역을 보여주고 있어.';
  }

  function renderAll() {
    if (!isCurrent()) return;
    const {
      selectedDate,
      keyword,
      filteredPickles,
      filteredPosts,
      filteredComments,
    } = getFilteredData();
    const selectionFor = (type) => selectionType === type ? selectedIds : null;

    renderSection({
      listEl: pickleListEl,
      items: filteredPickles,
      renderItem: (pickle) => renderPickleRow(pickle, selectionFor('pickle')),
      emptyText: '해당 조건의 피클 내역이 없어.',
      type: 'pickle',
      pageState,
      onPageChange: renderAll,
    });

    renderSection({
      listEl: postListEl,
      items: filteredPosts,
      renderItem: (post) => renderPostRow(post, selectionFor('post')),
      emptyText: '해당 조건의 글이 없어.',
      type: 'post',
      pageState,
      onPageChange: renderAll,
    });

    renderSection({
      listEl: commentListEl,
      items: filteredComments,
      renderItem: (comment) =>
        renderCommentRow(comment, commentPostMap, selectionFor('comment')),
      emptyText: '해당 조건의 댓글/답글이 없어.',
      type: 'comment',
      pageState,
      onPageChange: renderAll,
    });

    renderResultText(selectedDate, keyword);
    applyTab(activeTab);
    updateSelectionUi();
  }

  function renderWallet({ balance = null, today = null } = {}) {
    if (!isCurrent()) return;
    $('historyPickleBalance').textContent = formatPickleNumber(balance);
    $('historyPickleEarned').textContent = formatPickleChange(today?.earned);
    $('historyPickleSpent').textContent = formatPickleChange(today ? -today.spent : null);
    $('historyAttendanceStatus').textContent = today ? (today.attendanceDone ? '오늘 완료' : '오늘 미완료') : '확인할 수 없어';
    $('historyPostRewardStatus').textContent = today ? `오늘 ${today.postCount} / 3회` : '확인할 수 없어';
  }

  const walletReady = loadPickleWallet(supabase, currentUser.id).then(renderWallet).catch((error) => {
    console.warn('[profile-history] pickle wallet unavailable:', error);
    renderWallet();
  });
  applyTab(activeTab);
  updateSelectionUi();

  async function reloadHistory() {
    const [pickles, posts, commentBundle] = await Promise.all([
      loadPickleActivity(),
      loadMyPostsByAuthorId(currentUser.id),
      loadCommentsWithPostsByAuthorId(currentUser.id),
    ]);

    rows.pickle = pickles;
    rows.post = posts;
    rows.comment = commentBundle.comments;
    commentPostMap = commentBundle.postMap;
  }

  async function deleteSelectedItems({ type, toggle }) {
    if (isDeleting || selectionType !== type || !selectedIds.size) return;

    const prompt = {
      pickle: '선택한 피클 내역을 목록에서 지울까? 보유 피클과 적립·사용 합계는 그대로야.',
      post: '선택한 게시글을 삭제할까? 삭제 후 되돌릴 수 없어.',
      comment: '선택한 댓글·답글을 삭제할까? 삭제 후 되돌릴 수 없어.',
    }[type];
    if (!window.confirm(prompt)) return;

    const ids = new Set(selectedIds);
    isDeleting = true;
    updateSelectionUi();
    let deleted = false;
    let message;
    try {
      const { error } = type === 'pickle'
        ? await supabase.rpc('hide_pickle_activity_entries', { p_ledger_ids: [...ids] })
        : await supabase.from(type === 'post' ? 'posts' : 'post_comments')
          .delete()
          .eq('author_id', currentUser.id)
          .in('id', [...ids]);
      if (error) throw error;

      deleted = true;
      selectedIds.clear();
      selectionType = null;
      rows[type] = rows[type].filter((item) => !ids.has(String(item.id)));
      if (type === 'post') {
        rows.comment = rows.comment.filter((item) => !ids.has(String(item.post_id)));
      }

      if (!isCurrent()) return;
      await reloadHistory();
      message = '선택한 항목을 삭제했어.';
    } catch (error) {
      console.error('[profile-history] history update failed:', error);
      message = deleted
        ? '선택한 항목을 삭제했어. 최신 목록은 페이지를 새로고침해서 확인해줘.'
        : '삭제 중 오류가 발생했어. 잠시 후 다시 시도해줘.';
    } finally {
      isDeleting = false;
    }

    if (!isCurrent()) return;
    renderAll();
    if (deleted && (activeTab === 'all' || activeTab === type)) toggle.focus({ preventScroll: true });
    window.alert(message);
  }

  try {
    await Promise.all([walletReady, reloadHistory()]);
    if (!isCurrent()) return;
    historyReady = true;
    renderAll();
    acknowledgeRelatedPage({ page: 'announcement', actionUrl: '/profile-history.html' }, pageRoot, isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    console.error('[profile-history] load failed:', error);

    if (resultEl) {
      resultEl.textContent = '내역을 불러오는 중 오류가 발생했어.';
    }

    renderEmpty(
      pickleListEl,
      getOrCreatePager(pickleListEl),
      '피클 내역을 불러오지 못했어.',
    );

    renderEmpty(
      postListEl,
      getOrCreatePager(postListEl),
      '글 내역을 불러오지 못했어.',
    );

    renderEmpty(
      commentListEl,
      getOrCreatePager(commentListEl),
      '댓글/답글 내역을 불러오지 못했어.',
    );

    return;
  }

  function applySearch() {
    selectedIds.clear();
    resetAllPages();
    renderAll();
  }

  searchBtn?.addEventListener('click', applySearch);

  keywordInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;

    event.preventDefault();
    applySearch();
  });

  resetBtn?.addEventListener('click', () => {
    if (dateInput) dateInput.value = '';
    if (keywordInput) keywordInput.value = '';

    applySearch();
  });

  dateInput?.addEventListener('change', applySearch);

  for (const controls of selectionControls) {
    const { type, toggle, remove, list } = controls;
    toggle.addEventListener('click', () => {
      if (isDeleting) return;
      selectionType = selectionType === type ? null : type;
      selectedIds.clear();
      renderAll();
    });
    remove.addEventListener('click', () => deleteSelectedItems(controls));
    list.addEventListener('change', ({ target }) => {
      const id = target.dataset.historySelectItem;
      if (!id || isDeleting || selectionType !== type) return;
      if (target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      updateSelectionUi();
    });
  }

  document.querySelectorAll('[data-history-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.historyTab || 'all';

      selectionType = null;
      applySearch();
    });
  });
}
