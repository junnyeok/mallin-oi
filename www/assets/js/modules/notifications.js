import { supabase } from './supabase-client.js';
import {
  getCurrentUser,
  resolveSitePath,
  showLoginRequiredPopup,
} from './auth-store.js';

const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const { renderTextWithEmoticons } = await import(
  `./emoticons.js?v=${MODULE_VERSION}`
);

const POPUP_NOTIFICATION_LIMIT = 10;
const NOTIFICATION_READ_TIMEOUT_MS = 12_000;

const NOTIFICATION_TYPE_META = Object.freeze({
  post_reaction_like: { icon: '♥', label: '좋아요' },
  post_reaction_dislike: { icon: '💡', label: '참신해요' },
  post_comment: { icon: '💬', label: '댓글·답글' },
  post_participant_comment: { icon: '↩', label: '댓글·답글' },
  suggestion_new: { icon: '💬', label: '새 건의사항' },
  suggestion_reply: { icon: '↩', label: '건의사항 답변' },
  qna_new: { icon: '❓', label: '새 질문' },
  qna_reply: { icon: '↩', label: 'Q&A 답변' },
  store_new_item: { icon: '🛍', label: '새 상품' },
  admin_announcement: { icon: '📢', label: '안내' },
});

let currentUserId = '';
let notificationChannel = null;
let notificationChannelUserId = '';
let realtimeRefreshTimer;
let refreshRequestId = 0;
let unreadNotificationCount = 0;
let readingAllUserId = '';
let panelOpen = false;

function $(id) {
  return document.getElementById(id);
}

export function escapeNotificationHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatNotificationDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${year}.${month}.${day} ${hour}:${minute}`;
}

export function getNotificationTypeMeta(type = '') {
  return (
    NOTIFICATION_TYPE_META[String(type || '').trim()] || {
      icon: '🔔',
      label: '알림',
    }
  );
}

export function buildNotificationHref(item = {}) {
  if (item.action_url) {
    const url = new URL(item.action_url, window.location.origin);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  if (item.item_id) {
    const base = resolveSitePath('store-item.html');
    const url = new URL(base, window.location.origin);
    url.searchParams.set('id', String(item.item_id));
    return `${url.pathname}${url.search}`;
  }

  const base = resolveSitePath('post.html');
  const url = new URL(base, window.location.origin);

  if (item.post_id) url.searchParams.set('id', String(item.post_id));
  if (item.comment_id) {
    url.searchParams.set('comment', String(item.comment_id));
  }

  return `${url.pathname}${url.search}`;
}

export function getNotificationPresentation(item = {}) {
  const type = getNotificationTypeMeta(item.notification_type);

  return {
    id: String(item.id ?? '').trim(),
    actorNickname: String(item.actor_nickname || '').trim(),
    createdAt: String(item.created_at || '').trim(),
    dateText: formatNotificationDateTime(item.created_at),
    href: buildNotificationHref(item),
    icon: type.icon,
    isRead: item.is_read === true,
    label: type.label,
    messageHtml: renderTextWithEmoticons(item.message || '', {
      imageClass: 'inline-emoticon inline-emoticon--compact',
    }),
    title: String(item.title || '새 알림'),
  };
}

export async function fetchNotificationItems({
  userId,
  offset = 0,
  limit = POPUP_NOTIFICATION_LIMIT,
  includeLookahead = false,
  includeCount = false,
  unreadOnly = false,
} = {}) {
  const recipientUserId = String(userId || '').trim();
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Number(limit) || POPUP_NOTIFICATION_LIMIT);

  if (!recipientUserId) {
    return { count: includeCount ? 0 : null, hasMore: false, items: [] };
  }

  const requestedCount = safeLimit + (includeLookahead ? 1 : 0);
  const { data, error } = await supabase.rpc(
    'get_my_notifications_current',
    {
      p_limit: requestedCount,
      p_offset: safeOffset,
      p_unread_only: unreadOnly === true,
    },
  );

  if (error) throw error;

  const payload = data && typeof data === 'object' ? data : {};
  const rows = Array.isArray(payload.items) ? payload.items : [];

  return {
    count: includeCount ? Number(payload.count || 0) : null,
    hasMore: includeLookahead && rows.length > safeLimit,
    items: rows.slice(0, safeLimit),
  };
}

export async function fetchUnreadNotificationCount(userId) {
  const recipientUserId = String(userId || '').trim();
  if (!recipientUserId) return 0;

  const { count, error } = await supabase
    .from('user_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('recipient_user_id', recipientUserId)
    .eq('is_read', false);

  if (error) throw error;
  return Number(count || 0);
}

export function closeNotificationPanel() {
  const button = $('notificationBtn');
  const panel = $('notificationPanel');
  if (!button || !panel) return;

  panel.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  panelOpen = false;
}

function syncUnreadBadge() {
  const count = readingAllUserId === currentUserId ? 0 : unreadNotificationCount;
  const badge = $('notificationBadge');
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? '99+' : String(count);
  }

  const button = $('notificationReadAllBtn');
  if (button) button.disabled = Boolean(readingAllUserId) || count === 0;
}

function setBadge(count = 0) {
  unreadNotificationCount = Math.max(0, Number(count || 0));
  syncUnreadBadge();
}

function renderUnreadDescription(count) {
  const description = $('notificationPanelDesc');
  if (description) {
    description.textContent = count
      ? `읽지 않은 알림 ${count}개`
      : '새 알림이 없어.';
  }
}

export function adjustNotificationBadge(delta = 0) {
  setBadge(unreadNotificationCount + Number(delta || 0));
}

function renderEmpty(text) {
  const list = $('notificationList');
  if (!list) return;

  list.innerHTML = `<div class="notification-empty">${escapeNotificationHtml(
    text,
  )}</div>`;
}

function cleanupSubscription() {
  clearTimeout(realtimeRefreshTimer);
  if (notificationChannel) {
    supabase.removeChannel(notificationChannel);
  }

  notificationChannel = null;
  notificationChannelUserId = '';
}

function ensureSubscription(userId) {
  if (!userId) {
    cleanupSubscription();
    return;
  }

  if (notificationChannel && notificationChannelUserId === userId) {
    return;
  }

  cleanupSubscription();
  notificationChannelUserId = userId;

  notificationChannel = supabase
    .channel(`user-notifications-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_notifications',
        filter: `recipient_user_id=eq.${userId}`,
      },
      () => {
        if (notificationChannelUserId !== userId) return;
        // One bulk update can emit a realtime event for every unread row.
        clearTimeout(realtimeRefreshTimer);
        realtimeRefreshTimer = setTimeout(() => {
          refreshNotifications().catch((error) => {
            console.error('[notifications] realtime refresh failed:', error);
          });
        }, 200);
      },
    )
    .subscribe();
}

async function updateUnreadNotifications(userId, ids) {
  const controller = new AbortController();
  const request = supabase
    .from('user_notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_user_id', userId)
    .eq('is_read', false)
    .abortSignal(controller.signal);

  const timer = setTimeout(() => controller.abort(), NOTIFICATION_READ_TIMEOUT_MS);
  try {
    return await (ids ? request.in('id', ids) : request);
  } finally {
    clearTimeout(timer);
  }
}

export async function markNotificationsRead(ids = [], userId = currentUserId) {
  const recipientUserId = String(userId || '').trim();
  const safeIds = [...new Set(ids.map((id) => String(id || '').trim()))].filter(
    Boolean,
  );

  if (!recipientUserId || !safeIds.length) return true;

  const { error } = await updateUnreadNotifications(recipientUserId, safeIds);

  if (error) {
    console.error('[notifications] mark read failed:', error);
    return false;
  }

  window.dispatchEvent(
    new CustomEvent('mallin:notifications-read', {
      detail: { ids: safeIds },
    }),
  );

  return true;
}

async function markAllNotificationsRead() {
  const userId = currentUserId;
  if (!userId || readingAllUserId || !unreadNotificationCount) return;

  readingAllUserId = userId;
  syncUnreadBadge();
  renderUnreadDescription(0);
  const unreadItems = $('notificationList')?.querySelectorAll('.notification-item.is-unread');
  unreadItems?.forEach((item) => item.classList.remove('is-unread'));

  try {
    const { error } = await updateUnreadNotifications(userId);
    if (error) throw error;
    if (currentUserId !== userId) return;

    setBadge(0);
  } catch (error) {
    console.error('[notifications] mark all read failed:', error);
    if (currentUserId === userId) {
      unreadItems?.forEach((item) => item.classList.add('is-unread'));
      const description = $('notificationPanelDesc');
      if (description) description.textContent = '전체 읽기를 완료하지 못했어. 다시 시도해줘.';
    }
    return;
  } finally {
    readingAllUserId = '';
    syncUnreadBadge();
  }

  window.dispatchEvent(new CustomEvent('mallin:notifications-read', {
    detail: { all: true, userId },
  }));
  refreshNotifications().catch((error) => {
    console.error('[notifications] refresh after mark all read failed:', error);
  });
}

function openPanel() {
  const button = $('notificationBtn');
  const panel = $('notificationPanel');
  if (!button || !panel) return;

  panel.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  panelOpen = true;
}

function renderLoggedOut() {
  currentUserId = '';
  cleanupSubscription();
  setBadge(0);

  const description = $('notificationPanelDesc');
  if (description) {
    description.textContent = '로그인하면 댓글·답글 알림을 확인할 수 있어.';
  }

  renderEmpty('아직 확인할 알림이 없어.');
}

function renderNotifications(items = []) {
  const list = $('notificationList');
  if (!list) return;

  if (!items.length) {
    renderEmpty('아직 알림이 없어.');
    return;
  }

  list.innerHTML = items
    .map((item) => {
      const presentation = getNotificationPresentation(item);
      const unreadClass = presentation.isRead ? '' : ' is-unread';

      return `
        <a
          class="notification-item${unreadClass}"
          data-notification-id="${escapeNotificationHtml(presentation.id)}"
          href="${escapeNotificationHtml(presentation.href)}"
        >
          <div class="notification-item__top">
            <strong class="notification-item__title">${escapeNotificationHtml(
              presentation.title,
            )}</strong>
            <span class="notification-item__date">${escapeNotificationHtml(
              presentation.dateText,
            )}</span>
          </div>
          <p class="notification-item__message">${presentation.messageHtml}</p>
        </a>
      `;
    })
    .join('');
}

export async function refreshNotifications({ keepPanelOpen = false } = {}) {
  const panel = $('notificationPanel');
  if (!panel) return;

  const requestId = ++refreshRequestId;
  const user = await getCurrentUser();
  if (requestId !== refreshRequestId) return;

  if (!user) {
    renderLoggedOut();
    if (!keepPanelOpen) closeNotificationPanel();
    return;
  }

  const userId = String(user.id || '').trim();
  if (currentUserId !== userId) {
    currentUserId = userId;
    setBadge(0);
    renderEmpty('알림을 불러오는 중이야.');
  }
  ensureSubscription(currentUserId);

  await Promise.all([
    fetchUnreadNotificationCount(userId).then((count) => {
      if (requestId !== refreshRequestId) return;
      setBadge(count);
      if (readingAllUserId !== userId) renderUnreadDescription(count);
    }, (error) => {
      console.error('[notifications] unread count failed:', error);
    }),
    fetchNotificationItems({ userId, limit: POPUP_NOTIFICATION_LIMIT }).then(
      ({ items }) => {
        if (requestId === refreshRequestId && readingAllUserId !== userId) {
          renderNotifications(items);
        }
      },
      (error) => {
        console.error('[notifications] list fetch failed:', error);
        const list = $('notificationList');
        if (requestId === refreshRequestId && !list?.querySelector('.notification-item')) {
          renderEmpty('알림을 불러오지 못했어.');
        }
      },
    ),
  ]);
  if (requestId !== refreshRequestId) return;

  if (keepPanelOpen && panelOpen) {
    panel.hidden = false;
    panelOpen = true;
    const button = $('notificationBtn');
    if (button) button.setAttribute('aria-expanded', 'true');
  }
}

export async function initNotifications() {
  const menu = $('notificationMenu');
  const button = $('notificationBtn');
  const panel = $('notificationPanel');
  const readAllButton = $('notificationReadAllBtn');
  const refreshButton = $('notificationRefreshBtn');

  if (!menu || !button || !panel) return;

  if (menu.dataset.notificationsBound === 'true') {
    await refreshNotifications({ keepPanelOpen: panelOpen });
    return;
  }

  menu.dataset.notificationsBound = 'true';

  readAllButton?.addEventListener('click', markAllNotificationsRead);

  button.addEventListener('click', async () => {
    const user = await getCurrentUser();

    if (!user) {
      showLoginRequiredPopup({
        title: '로그인이 필요해',
        message: '알림은 로그인 후 확인할 수 있어.',
      });
      return;
    }

    if (panel.hidden) {
      openPanel();
      refreshNotifications().catch((error) => {
        console.error('[notifications] refresh on open failed:', error);
      });
      return;
    }

    closeNotificationPanel();
  });

  refreshButton?.addEventListener('click', async () => {
    if (refreshButton.disabled) return;

    refreshButton.disabled = true;
    try {
      await refreshNotifications();
    } finally {
      refreshButton.disabled = false;
    }
  });

  panel.addEventListener('click', async (event) => {
    const navigationLink = event.target.closest(
      '.notification-item[href], [data-notifications-page-link][href]',
    );
    if (!navigationLink) return;

    closeNotificationPanel();
    if (!navigationLink.classList.contains('is-unread')) return;

    const userId = currentUserId;
    const href = navigationLink.getAttribute('href');
    const currentHref = window.location.href;
    const followsInSameTab =
      event.button === 0 && !event.defaultPrevented &&
      !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (followsInSameTab) event.preventDefault();

    try {
      const id = navigationLink.dataset.notificationId;
      if (await markNotificationsRead([id], userId)) {
        navigationLink.classList.remove('is-unread');
        refreshNotifications().catch((error) => {
          console.error('[notifications] refresh after mark read failed:', error);
        });
      }
    } catch (error) {
      console.error('[notifications] mark read failed:', error);
    }

    if (!followsInSameTab || !href || window.location.href !== currentHref) return;
    if (typeof window.__mallinNavigate === 'function') {
      window.__mallinNavigate(href, { preserveHash: true });
    } else {
      window.location.assign(href);
    }
  });

  document.addEventListener('click', (event) => {
    if (!panelOpen) return;
    if (menu.contains(event.target)) return;
    closeNotificationPanel();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeNotificationPanel();
    }
  });

  window.addEventListener('focus', () => {
    refreshNotifications({ keepPanelOpen: panelOpen }).catch((error) => {
      console.error('[notifications] focus refresh failed:', error);
    });
  });

  window.addEventListener('auth-changed', () => {
    refreshNotifications({ keepPanelOpen: false }).catch((error) => {
      console.error('[notifications] auth refresh failed:', error);
    });
  });

  await refreshNotifications({ keepPanelOpen: false });
}
