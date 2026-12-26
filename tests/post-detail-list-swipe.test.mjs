import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = (await readFile(new URL('../assets/js/modules/post-detail-list.js', import.meta.url), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '');

async function fixture({ currentId = 8, count = 12 } = {}) {
  const window = new EventTarget();
  window.location = { search: `?id=${currentId}` };
  const createPane = () => ({ hidden: false, innerHTML: '', replaceChildren() { this.innerHTML = ''; } });
  const rows = createPane();
  const previews = { prev: createPane(), next: createPane() };
  const track = {
    style: { removeProperty(key) { delete this[key]; } },
    motions: [],
    querySelector: selector => ({
      '.post-detail-list__rows': rows,
      '.post-detail-list__preview--prev': previews.prev,
      '.post-detail-list__preview--next': previews.next,
    })[selector],
    animate(frames) {
      let finish;
      let cancel;
      const finished = new Promise((resolve, reject) => { finish = resolve; cancel = reject; });
      const motion = { frames, finished, finish, cancel };
      this.motions.push(motion);
      return motion;
    },
  };
  const list = Object.assign(new EventTarget(), {
    clientWidth: 340, isConnected: true, closest: () => null,
    querySelector: selector => selector === '.post-detail-list__track' ? track : null,
  });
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
  async function finishMotion() {
    track.motions.at(-1)?.finish();
  }
  return { window, info, prev, next, touch, tap, track, rows, previews, finishMotion };
}

test('horizontal swipe prevents vertical drift and shares first/last page bounds with the buttons', async () => {
  const { info, prev, next, touch, tap, track, rows, previews, finishMotion } = await fixture();
  assert.equal(info.textContent, '2 / 3');
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 180, 105).defaultPrevented, true);
  assert.equal(track.style.transform, 'translate3d(-20px, 0, 0)');
  assert.equal(touch('touchmove', 105, 217).defaultPrevented, true);
  assert.equal(track.style.transform, 'translate3d(-95px, 0, 0)');
  assert.match(rows.innerHTML, /게시물 6/);
  assert.match(previews.next.innerHTML, /게시물 11/);
  touch('touchend', 105, 217);
  assert.equal(info.textContent, '2 / 3');
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(-340px, 0, 0)');
  await finishMotion();
  assert.equal(track.style.transform, undefined);
  assert.equal(info.textContent, '3 / 3');
  assert.match(rows.innerHTML, /게시물 11/);
  assert.equal(previews.next.hidden, true);
  assert.equal(next.disabled, true);
  assert.equal(tap().defaultPrevented, true);
  assert.equal(tap(0).defaultPrevented, false);

  touch('touchstart', 225, 100);
  touch('touchmove', 105, 100);
  assert.equal(track.style.transform, 'translate3d(-30px, 0, 0)');
  touch('touchend', 105, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(0px, 0, 0)');
  await finishMotion();
  assert.equal(info.textContent, '3 / 3');

  touch('touchstart', 100, 100);
  touch('touchmove', 225, 100);
  touch('touchend', 225, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(340px, 0, 0)');
  await finishMotion();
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
  const { window, info, touch, tap, track, finishMotion } = await fixture();
  touch('touchstart', 200, 100);
  touch('touchmove', 175, 100);
  touch('touchend', 175, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(0px, 0, 0)');
  await finishMotion();
  assert.equal(info.textContent, '2 / 3');
  assert.equal(tap().defaultPrevented, true);

  touch('touchstart', 200, 100);
  touch('touchmove', 85, 100);
  touch('touchcancel', 85, 100);
  touch('touchend', 85, 100);
  await finishMotion();
  assert.equal(info.textContent, '2 / 3');

  touch('touchstart', 200, 100);
  touch('touchmove', 85, 100);
  touch('touchend', 85, 100);
  window.dispatchEvent(new Event('mallin:before-pjax-swap'));
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 85, 120).defaultPrevented, false);
  touch('touchend', 85, 120);
  await finishMotion();
  assert.equal(track.style.transform, undefined);
  assert.equal(info.textContent, '2 / 3');
});
