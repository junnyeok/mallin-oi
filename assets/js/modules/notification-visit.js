const REACTION_TYPES = ['post_reaction_like', 'post_reaction_dislike'];
const POST_TYPES = ['post_comment', 'post_participant_comment', ...REACTION_TYPES];
const ANNOUNCEMENT_PAGES = new Set(['/store.html', '/profile-history.html', '/chat.html?storage=1']);
const ROW_ID = /^[1-9]\d{0,18}$/;

export function getRelatedNotificationFilter({ page, id, reaction, threadIds, actionUrl } = {}) {
  switch (page) {
    case 'store-item':
      if (typeof id !== 'string' || !id.trim()) return null;
      return { types: ['store_new_item'], column: 'item_id', values: [id] };
    case 'post':
    case 'post-reaction-members': {
      if (!ROW_ID.test(String(id))) return null;
      const types = page === 'post' ? POST_TYPES : {
        all: REACTION_TYPES,
        like: ['post_reaction_like'],
        dislike: ['post_reaction_dislike'],
      }[reaction];
      return Array.isArray(types) ? { types, column: 'post_id', values: [String(id)] } : null;
    }
    case 'suggestion':
    case 'qna': {
      const values = [...new Set((threadIds || []).map(String))]
        .filter(value => ROW_ID.test(value))
        .map(value => `/${page}.html?thread=${value}`);
      return values.length ? { types: [`${page}_new`, `${page}_reply`], column: 'action_url', values } : null;
    }
    case 'announcement':
      return ANNOUNCEMENT_PAGES.has(actionUrl)
        ? { types: ['admin_announcement'], column: 'action_url', values: [actionUrl] }
        : null;
    default:
      return null;
  }
}

export function acknowledgeRelatedPage(target, root, isCurrent = () => true) {
  const filter = getRelatedNotificationFilter(target);
  if (!filter || !root?.isConnected || !isCurrent()) return;
  const href = window.location.href;
  const version = encodeURIComponent(String(window.__SITE_VERSION__ || 'dev').trim());
  void import(`./notifications.js?v=${version}`)
    .then(({ markRelatedNotificationsRead }) => markRelatedNotificationsRead(
      filter, () => root.isConnected && window.location.href === href && isCurrent(),
    ))
    .catch(error => console.error('[notifications] related page read failed:', error));
}
