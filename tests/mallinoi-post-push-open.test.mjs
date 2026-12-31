import assert from 'node:assert/strict';
import test from 'node:test';
import { acknowledgeOpenedComment, openPostPush } from '../assets/js/modules/post-push-open.js';

const batch = '99999999-2222-4333-8444-555555555555';

function setup(url, data, { user = { id: 'reader' }, status = 'authenticated', error = null } = {}) {
  const calls = [];
  const browser = {
    location: new URL(url, 'https://mallin-oi.com'),
    history: {
      state: { pjax: true },
      replaceState(state, _, href) {
        this.state = state;
        browser.location = new URL(href);
      },
    },
    setTimeout,
    clearTimeout,
  };
  browser.location.replace = (href) => calls.push(['navigate', href]);
  const auth = {
    getCurrentUser: async () => user,
    getAuthStatus: () => status,
    saveRedirect: (url) => calls.push(['remember', url]),
    loginHref: () => '/login.html',
  };
  const supabase = {
    rpc: (name, params) => {
      calls.push([name, params]);
      return { abortSignal: async () => ({ data, error }) };
    },
  };
  return { browser, auth, supabase, calls };
}

test('a system comment alert is marked by batch before the exact comment opens', async () => {
  const { browser, auth, supabase, calls } = setup(
    `/post.html?id=525&pushBatch=${batch}`,
    { kind: 'comment', post_id: '525', comment_id: '928' },
  );
  assert.equal(await openPostPush({ auth, supabase }, browser), false);
  assert.deepEqual(calls, [['open_mallinoi_post_push', { p_batch_id: batch }]]);
  assert.equal(browser.location.href, 'https://mallin-oi.com/post.html?id=525&comment=928');
  assert.equal(browser.history.state.pjax, true);
  assert.deepEqual(await acknowledgeOpenedComment({
    supabase, getCurrentUser: auth.getCurrentUser, postId: 525, commentId: 928,
  }, browser), []);
});

for (const kind of ['like', 'dislike']) {
  test(`a system ${kind} alert is marked before opening the filtered member list`, async () => {
    const { browser, auth, supabase, calls } = setup(
      `/post.html?id=525&pushBatch=${batch}`,
      { kind, post_id: '525', comment_id: null },
    );
    assert.equal(await openPostPush({ auth, supabase }, browser), true);
    assert.deepEqual(calls, [
      ['open_mallinoi_post_push', { p_batch_id: batch }],
      ['navigate', `https://mallin-oi.com/post-reaction-members.html?id=525&type=${kind}`],
    ]);
  });
}

test('a signed-out notification returns to the same batch after login', async () => {
  const path = `/post.html?id=525&comment=28&pushBatch=${batch}`;
  const { browser, auth, supabase, calls } = setup(path, null, { user: null, status: 'anonymous' });
  assert.equal(await openPostPush({ auth, supabase }, browser), true);
  assert.deepEqual(calls, [['remember', path], ['navigate', '/login.html']]);
});

test('unmarked or malformed links do not acknowledge a batch', async () => {
  for (const path of [
    '/post.html?id=525',
    '/post.html?id=525&pushBatch=invalid',
    `/post.html?id=525&pushBatch=${batch}&pushBatch=${batch}`,
    `/notifications.html?pushBatch=${batch}`,
  ]) {
    const { browser, auth, supabase, calls } = setup(path);
    assert.equal(await openPostPush({ auth, supabase }, browser), false);
    assert.deepEqual(calls, []);
  }
});

test('an unowned receipt keeps the original comment link but makes no legacy read attempt', async () => {
  const { browser, auth, supabase } = setup(`/post.html?id=525&comment=28&pushBatch=${batch}`, null);
  assert.equal(await openPostPush({ auth, supabase }, browser), false);
  assert.equal(browser.location.search, '?id=525&comment=28');
  assert.deepEqual(await acknowledgeOpenedComment({
    supabase, getCurrentUser: auth.getCurrentUser, postId: 525, commentId: 28,
  }, browser), []);
});

test('a retryable receipt failure leaves the batch URL available to reopen', async () => {
  const path = `/post.html?id=525&pushBatch=${batch}`;
  const { browser, auth, supabase, calls } = setup(path, null, { error: new Error('offline') });
  await assert.rejects(openPostPush({ auth, supabase }, browser), /offline/);
  assert.equal(browser.location.pathname + browser.location.search, path);
  assert.equal(calls.length, 1);
});

test('a legacy comment link updates only unread notifications for that exact visible comment', async () => {
  const { browser, auth } = setup('/post.html?id=525&comment=28');
  const filters = [];
  const supabase = {
    from(table) {
      assert.equal(table, 'user_notifications');
      return {
        update(values) { assert.equal(values.is_read, true); return this; },
        eq(key, value) { filters.push([key, value]); return this; },
        in(key, values) { filters.push([key, values]); return this; },
        select(columns) { assert.equal(columns, 'id'); return { data: [{ id: 9 }] }; },
      };
    },
  };
  assert.deepEqual(await acknowledgeOpenedComment({
    supabase, getCurrentUser: auth.getCurrentUser, postId: 525, commentId: 28,
  }, browser), ['9']);
  assert.deepEqual(filters, [
    ['recipient_user_id', 'reader'],
    ['post_id', 525],
    ['comment_id', 28],
    ['is_read', false],
    ['notification_type', ['post_comment', 'post_participant_comment']],
  ]);
});
