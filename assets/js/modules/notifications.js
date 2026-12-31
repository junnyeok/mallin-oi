import { supabase } from './supabase-client.js';
import {
  getCurrentUser,
  resolveSitePath,
} from './auth-store.js';

const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const { renderTextWithEmoticons } = await import(
  `./emoticons.js?v=${MODULE_VERSION}`
);

const DEFAULT_NOTIFICATION_LIMIT = 10;
const NOTIFICATION_READ_TIMEOUT_MS = 12_000;
const CHAT_NOTIFICATION_TYPE = 'chat_message';

const NOTIFICATION_TYPE_META = Object.freeze({
  post_reaction_like: { icon: 'like', label: '좋아요' },
  post_reaction_dislike: { icon: 'idea', label: '참신해요' },
  post_comment: { icon: 'comment', label: '댓글·답글' },
  post_participant_comment: { icon: 'reply', label: '댓글·답글' },
  suggestion_new: { icon: 'comment', label: '새 건의사항' },
  suggestion_reply: { icon: 'reply', label: '건의사항 답변' },
  qna_new: { icon: 'question', label: '새 질문' },
  qna_reply: { icon: 'reply', label: 'Q&A 답변' },
  store_new_item: { icon: 'product', label: '새 상품' },
  admin_announcement: { icon: 'announcement', label: '안내' },
});

const notificationIconDirectory = new URL('../../images/notification-icons/', import.meta.url);
const notificationHeadingDirectory = new URL('../../../images/heading-icons/', import.meta.url);

function getNotificationIconUrl(icon) {
  if (icon === 'bell') return new URL('bell.webp', notificationHeadingDirectory).href;
  if (icon === 'question') return new URL('qna.webp', notificationHeadingDirectory).href;
  return new URL(`${icon}.svg`, notificationIconDirectory).href;
}

let currentUserId = '';
let notificationChannel = null;
let notificationChannelUserId = '';
let realtimeRefreshTimer;
let refreshRequestId = 0;
let unreadNotificationCount = 0;
let readingAllUserId = '';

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
  const key = String(type || '').trim();
  return Object.hasOwn(NOTIFICATION_TYPE_META, key)
    ? NOTIFICATION_TYPE_META[key]
    : { icon: 'bell', label: '알림' };
}

function normalizeNotificationPostId(value) {
  const id = String(value ?? '').trim();
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) ? id : '';
}

function getReactionNotificationPostId(item) {
  const postId = normalizeNotificationPostId(item.post_id);
  if (postId || !item.action_url) return postId;

  const origin = window.location.origin;
  try {
    const url = new URL(item.action_url, origin);
    const postPaths = ['post.html', 'post-reaction-members.html'];
    if (url.origin !== origin || !postPaths.some(
      (path) => url.pathname === resolveSitePath(path) || url.pathname === `/${path}`,
    )) return '';
    return normalizeNotificationPostId(url.searchParams.get('id'));
  } catch {
    return '';
  }
}

export function buildNotificationHref(item = {}) {
  const reaction = /^post_reaction_(like|dislike)$/.exec(item.notification_type)?.[1];
  if (reaction) {
    const id = getReactionNotificationPostId(item);
    if (!id) return resolveSitePath('notifications.html');
    const query = new URLSearchParams({ id, type: reaction });
    return `${resolveSitePath('post-reaction-members.html')}?${query}`;
  }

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
    iconUrl: getNotificationIconUrl(type.icon),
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
  limit = DEFAULT_NOTIFICATION_LIMIT,
  includeLookahead = false,
  includeCount = false,
  unreadOnly = false,
} = {}) {
  const recipientUserId = String(userId || '').trim();
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Number(limit) || DEFAULT_NOTIFICATION_LIMIT);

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
  const rows = Array.isArray(payload.items)
    ? payload.items.filter((item) => item.notification_type !== CHAT_NOTIFICATION_TYPE)
    : [];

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
    .eq('is_read', false)
    .neq('notification_type', CHAT_NOTIFICATION_TYPE);

  if (error) throw error;
  return Number(count || 0);
}

function syncUnreadBadge() {
  const count = readingAllUserId && readingAllUserId === currentUserId ? 0 : unreadNotificationCount;
  const badge = $('notificationBadge');
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? '99+' : String(count);
  }

  const button = $('notificationBtn');
  if (button) button.setAttribute('aria-label', count ? `알림, 읽지 않은 알림 ${count}개` : '알림');
}

function setBadge(count = 0) {
  unreadNotificationCount = Math.max(0, Number(count || 0));
  syncUnreadBadge();
}

export function adjustNotificationBadge(delta = 0) {
  setBadge(unreadNotificationCount + Number(delta || 0));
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
      (payload) => {
        if (notificationChannelUserId !== userId) return;
        const item = payload?.eventType === 'DELETE' ? payload.old : payload?.new;
        if (item?.notification_type === CHAT_NOTIFICATION_TYPE) {
          if (payload.eventType === 'INSERT' && item.recipient_user_id === userId && !item.is_read) {
            window.dispatchEvent(new Event('mallin:chat-notified'));
          }
          return;
        }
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

async function updateUnreadNotifications(userId, filter = request => request) {
  const controller = new AbortController();
  const request = supabase
    .from('user_notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_user_id', userId)
    .eq('is_read', false)
    .neq('notification_type', CHAT_NOTIFICATION_TYPE)
    .abortSignal(controller.signal);

  const timer = setTimeout(() => controller.abort(), NOTIFICATION_READ_TIMEOUT_MS);
  try {
    return await filter(request);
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

  const { error } = await updateUnreadNotifications(recipientUserId, request => request.in('id', safeIds));

  if (error) {
    console.error('[notifications] mark read failed:', error);
    return false;
  }

  window.dispatchEvent(
    new CustomEvent('mallin:notifications-read', {
      detail: { ids: safeIds, userId: recipientUserId },
    }),
  );

  return true;
}

export async function markRelatedNotificationsRead({ types, column, values }, isCurrent) {
  if (!isCurrent()) return;
  const userId = (await getCurrentUser())?.id;
  if (!userId || !isCurrent()) return;

  const { data, error } = await updateUnreadNotifications(userId, request =>
    request.in('notification_type', types).in(column, values).select('id'));
  if (error) throw error;

  const ids = (data || []).map(({ id }) => String(id));
  if (!ids.length) return;
  window.dispatchEvent(new CustomEvent('mallin:notifications-read', { detail: { ids, userId } }));
  await refreshNotifications();
}

export async function markAllNotificationsRead(userId = currentUserId) {
  const recipientUserId = String(userId || '').trim();
  if (!recipientUserId || readingAllUserId) return false;

  readingAllUserId = recipientUserId;
  syncUnreadBadge();
  try {
    const { error } = await updateUnreadNotifications(recipientUserId);
    if (error) throw error;
    if (currentUserId === recipientUserId) setBadge(0);

    window.dispatchEvent(
      new CustomEvent('mallin:notifications-read', {
        detail: { all: true, userId: recipientUserId },
      }),
    );
    return true;
  } catch (error) {
    console.error('[notifications] mark all read failed:', error);
    return false;
  } finally {
    readingAllUserId = '';
    syncUnreadBadge();
    refreshNotifications().catch((error) => {
      console.error('[notifications] refresh after mark all read failed:', error);
    });
  }
}

export async function refreshNotifications() {
  if (!$('notificationBtn')) return;

  const requestId = ++refreshRequestId;
  const user = await getCurrentUser();
  if (requestId !== refreshRequestId) return;

  const userId = String(user?.id || '').trim();
  if (!userId) {
    currentUserId = '';
    cleanupSubscription();
    setBadge(0);
    return;
  }

  if (currentUserId !== userId) {
    currentUserId = userId;
    setBadge(0);
  }
  ensureSubscription(currentUserId);

  try {
    const count = await fetchUnreadNotificationCount(userId);
    if (requestId === refreshRequestId) setBadge(count);
  } catch (error) {
    console.error('[notifications] unread count failed:', error);
  }
}

export async function initNotifications() {
  const menu = $('notificationMenu');
  const button = $('notificationBtn');
  if (!menu || !button) return;

  if (menu.dataset.notificationsBound !== 'true') {
    menu.dataset.notificationsBound = 'true';

    for (const event of ['focus', 'auth-changed']) {
      window.addEventListener(event, () => {
        refreshNotifications().catch((error) => {
          console.error('[notifications] badge refresh failed:', error);
        });
      });
    }
  }

  await refreshNotifications();
}
