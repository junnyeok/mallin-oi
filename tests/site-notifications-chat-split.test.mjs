import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { getRelatedNotificationFilter } from '../assets/js/modules/notification-visit.js';

const moduleUrl = new URL('../assets/js/modules/notifications.js', import.meta.url);
const source = (await readFile(moduleUrl, 'utf8'))
  .split('const DEFAULT_NOTIFICATION_LIMIT =')[1];
const script = `const DEFAULT_NOTIFICATION_LIMIT =${source}`
  .replaceAll('import.meta.url', JSON.stringify(moduleUrl.href))
  .replace(/^export /gm, '');

function setup(extraRecords = []) {
  const records = [
    { id: '1', recipient_user_id: 'member', notification_type: 'chat_message', is_read: false },
    { id: '2', recipient_user_id: 'member', notification_type: 'post_reaction_like', is_read: false },
    { id: '3', recipient_user_id: 'other', notification_type: 'post_comment', is_read: false },
    ...extraRecords,
  ];
  let onChange;
  let countReads = 0;
  const window = new EventTarget();
  window.location = new URL('https://mallin-oi.com/notifications.html');
  const badge = { hidden: true, textContent: '' };
  const elements = {
    notificationMenu: { dataset: {} },
    notificationBtn: { setAttribute() {} },
    notificationBadge: badge,
  };
  const supabase = {
    from(table) {
      assert.equal(table, 'user_notifications');
      let update;
      const filters = [];
      return {
        select() { return this; },
        update(values) { update = values; return this; },
        eq(key, value) { filters.push((row) => row[key] === value); return this; },
        neq(key, value) { filters.push((row) => row[key] !== value); return this; },
        in(key, values) { filters.push((row) => values.includes(row[key])); return this; },
        abortSignal() { return this; },
        then(resolve) {
          const matches = records.filter((row) => filters.every((filter) => filter(row)));
          if (update) {
            for (const row of matches) Object.assign(row, update);
          } else {
            countReads += 1;
          }
          resolve({ count: matches.length, data: matches, error: null });
        },
      };
    },
    channel() {
      return {
        on(_event, _filter, callback) { onChange = callback; return this; },
        subscribe() { return this; },
      };
    },
  };
  const timers = new Set();
  const module = runInNewContext(script + `
    ({ buildNotificationHref, fetchUnreadNotificationCount, initNotifications, markNotificationsRead,
       markAllNotificationsRead, markRelatedNotificationsRead })
  `, {
    AbortController, CustomEvent, Event, URL, URLSearchParams, console, supabase, window,
    resolveSitePath: (path) => '/' + path,
    document: { getElementById: (id) => elements[id] },
    getCurrentUser: async () => ({ id: 'member' }),
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
  });
  return {
    ...module, badge, records, timers, window,
    countReads: () => countReads,
    notificationEvent: (payload) => onChange(payload),
  };
}

test('the general bell counts and marks only general notifications', async () => {
  const { records, badge, initNotifications, markNotificationsRead, markAllNotificationsRead } = setup();
  await initNotifications();
  assert.equal(badge.textContent, '1');
  await markNotificationsRead(['1']);
  assert.equal(records[0].is_read, false);
  await markAllNotificationsRead();
  assert.deepEqual(records.map((record) => record.is_read), [false, true, false]);
  assert.equal(badge.hidden, true);
});

test('chat inserts update the chat channel without refreshing the general bell', async () => {
  const { badge, records, initNotifications, countReads, notificationEvent, timers, window } = setup();
  await initNotifications();
  let chatEvents = 0;
  window.addEventListener('mallin:chat-notified', () => { chatEvents += 1; });
  notificationEvent({ eventType: 'INSERT', new: records[0] });
  notificationEvent({ eventType: 'UPDATE', new: { ...records[0], is_read: true } });
  assert.equal(chatEvents, 1);
  assert.equal(timers.size, 0);
  assert.equal(countReads(), 1);
  assert.equal(badge.textContent, '1');

  notificationEvent({ eventType: 'INSERT', new: records[1] });
  assert.equal(timers.size, 1);
});

test('reaction alerts open the matching member filter without changing comment destinations', () => {
  const { buildNotificationHref } = setup();
  assert.equal(buildNotificationHref({ notification_type: 'post_reaction_like', post_id: 525 }),
    '/post-reaction-members.html?id=525&type=like');
  assert.equal(buildNotificationHref({
    notification_type: 'post_reaction_dislike', action_url: '/post.html?id=525',
  }), '/post-reaction-members.html?id=525&type=dislike');
  assert.equal(buildNotificationHref({
    notification_type: 'post_reaction_like', action_url: 'https://another.example/post.html?id=525',
  }), '/notifications.html');
  assert.equal(buildNotificationHref({ notification_type: 'post_comment', post_id: 525, comment_id: 28 }),
    '/post.html?id=525&comment=28');
});

test('opening Slow Brew directly clears just its unread alert and reconciles the bell', async () => {
  const release = { recipient_user_id: 'member', notification_type: 'store_new_item', is_read: false };
  const target = { ...release, id: '4', item_id: 'bgm-avocado-02' };
  const secondItem = { ...release, id: '5', item_id: 'bgm-eggplant-02' };
  const otherUser = { ...target, id: '6', recipient_user_id: 'other' };
  const { badge, window, initNotifications, markRelatedNotificationsRead } = setup([target, secondItem, otherUser]);
  const events = [];
  window.addEventListener('mallin:notifications-read', event => events.push(event.detail));
  await initNotifications();
  assert.equal(badge.textContent, '3');

  const filter = getRelatedNotificationFilter({ page: 'store-item', id: target.item_id });
  await markRelatedNotificationsRead(filter, () => false);
  assert.equal(target.is_read, false);
  await markRelatedNotificationsRead(filter, () => true);
  await markRelatedNotificationsRead(filter, () => true);
  assert.equal(target.is_read, true);
  assert.ok(target.read_at);
  assert.equal(secondItem.is_read, false);
  assert.equal(otherUser.is_read, false);
  assert.equal(badge.textContent, '2');
  assert.equal(events.length, 1);
  assert.equal(events[0].userId, 'member');
  assert.equal(events[0].ids.join(), '4');
});

test('related targets preserve post, reaction, board and announcement scope', () => {
  const filter = getRelatedNotificationFilter;
  assert.deepEqual(filter({ page: 'post-reaction-members', id: '525', reaction: 'like' }), {
    types: ['post_reaction_like'], column: 'post_id', values: ['525'],
  });
  assert.deepEqual(filter({ page: 'post', id: 525 }), {
    types: ['post_comment', 'post_participant_comment', 'post_reaction_like', 'post_reaction_dislike'],
    column: 'post_id', values: ['525'],
  });
  assert.deepEqual(filter({ page: 'qna', threadIds: [12, '12', 13, 'x'] }), {
    types: ['qna_new', 'qna_reply'], column: 'action_url', values: ['/qna.html?thread=12', '/qna.html?thread=13'],
  });
  assert.deepEqual(filter({ page: 'suggestion', threadIds: [12] }), {
    types: ['suggestion_new', 'suggestion_reply'], column: 'action_url', values: ['/suggestion.html?thread=12'],
  });
  assert.deepEqual(filter({ page: 'announcement', actionUrl: '/profile-history.html' }), {
    types: ['admin_announcement'], column: 'action_url', values: ['/profile-history.html'],
  });
  assert.equal(filter({ page: 'announcement', actionUrl: '/chat.html' }), null);
  assert.equal(filter({ page: 'chat', id: 'room' }), null);
  assert.deepEqual(filter({ page: 'store-item', id: 'bgm-cucumbergirl&grilledegg-01' })?.values,
    ['bgm-cucumbergirl&grilledegg-01']);
});
