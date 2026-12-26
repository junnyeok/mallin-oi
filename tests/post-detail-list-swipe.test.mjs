import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = (await readFile(new URL('../assets/js/modules/post-detail-list.js', import.meta.url), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '');

async function fixture({ currentId = 8, count = 12 } = {}) {
  const window = new EventTarget();
  window.location = { search: `?id=${currentId}` };
  const list = Object.assign(new EventTarget(), { clientWidth: 340, isConnected: true, closest: () => null });
  const prev = new EventTarget();
  const next = new EventTarget();
  const info = {};
  const elements = { detailPostList: list, detailPrevBtn: prev, detailNextBtn: next, detailPageInfo: info };
  const posts = Array.from({ length: count }, (_, index) => ({ id: index + 1, title: `게시물 ${index + 1}` }));
  const init = runInNewContext(`${source}\ninitPostDetailList;`, {
    window, URLSearchParams, AbortController, performance,
    document: { getElementById: (id) => elements[id] },
    loadPostSummaries: async () => posts,
    sortByDateDesc: (rows) => rows,
    formatMMDD: () => '',
    updatePostListCommentCounts: () => {},
    renderPostListStats: () => '',
    getDisplayViews: () => 0,
  });
  await init();

  function touch(type, x, y, { cancelable = true, count: fingers = 1 } = {}) {
    const position = { identifier: 0, clientX: x, clientY: y };
    const event = Object.assign(new Event(type, { cancelable }), {
      touches: Array.from({ length: fingers }, () => position), changedTouches: [position],
    });
    list.dispatchEvent(event);
    return event;
  }
  function tap(detail = 1) {
    const event = Object.assign(new Event('click', { cancelable: true }), { detail });
    list.dispatchEvent(event);
    return event;
  }
  return { window, info, prev, next, touch, tap };
}

test('horizontal swipe prevents vertical drift and shares first/last page bounds with the buttons', async () => {
  const { info, prev, next, touch, tap } = await fixture();
  assert.equal(info.textContent, '2 / 3');
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 180, 105).defaultPrevented, true);
  assert.equal(touch('touchmove', 105, 217).defaultPrevented, true);
  touch('touchend', 105, 217);
  assert.equal(info.textContent, '3 / 3');
  assert.equal(next.disabled, true);
  assert.equal(tap().defaultPrevented, true);
  assert.equal(tap(0).defaultPrevented, false);

  touch('touchstart', 225, 100);
  touch('touchmove', 105, 100);
  touch('touchend', 105, 100);
  assert.equal(info.textContent, '3 / 3');

  touch('touchstart', 100, 100);
  touch('touchmove', 225, 100);
  touch('touchend', 225, 100);
  assert.equal(info.textContent, '2 / 3');
  prev.dispatchEvent(new Event('click'));
  assert.equal(info.textContent, '1 / 3');
  assert.equal(prev.disabled, true);
});

test('vertical scrolling, ordinary row taps and multi-touch remain available', async () => {
  const { info, touch, tap } = await fixture();
  touch('touchstart', 200, 200);
  assert.equal(touch('touchmove', 194, 165).defaultPrevented, false);
  assert.equal(touch('touchmove', 85, 130).defaultPrevented, false);
  touch('touchend', 85, 130);
  assert.equal(info.textContent, '2 / 3');

  touch('touchstart', 200, 100);
  touch('touchend', 200, 100);
  assert.equal(tap().defaultPrevented, false);

  touch('touchstart', 200, 100);
  touch('touchmove', 155, 100, { count: 2 });
  assert.equal(touch('touchmove', 80, 100).defaultPrevented, false);
  touch('touchend', 80, 100);
  assert.equal(info.textContent, '2 / 3');
});

test('incomplete and cancelled swipes do not change pages, and a navigation removes listeners', async () => {
  const { window, info, touch, tap } = await fixture();
  touch('touchstart', 200, 100);
  touch('touchmove', 175, 100);
  touch('touchend', 175, 100);
  assert.equal(info.textContent, '2 / 3');
  assert.equal(tap().defaultPrevented, true);

  touch('touchstart', 200, 100);
  touch('touchmove', 85, 100);
  touch('touchcancel', 85, 100);
  touch('touchend', 85, 100);
  assert.equal(info.textContent, '2 / 3');

  window.dispatchEvent(new Event('mallin:before-pjax-swap'));
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 85, 120).defaultPrevented, false);
  touch('touchend', 85, 120);
  assert.equal(info.textContent, '2 / 3');
});
