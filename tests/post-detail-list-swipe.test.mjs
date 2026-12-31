import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { renderListPagination } from '../assets/js/modules/list-pagination.js';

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
  const document = {
    createElement(tag) {
      return Object.assign(new EventTarget(), {
        ownerDocument: document,
        tagName: tag.toUpperCase(),
        children: [],
        attributes: new Map(),
        append(...nodes) { this.children.push(...nodes); },
        replaceChildren(...nodes) { this.children = nodes; },
        setAttribute(name, value) { this.attributes.set(name, value); },
        click() {
          if (!this.disabled) this.dispatchEvent(new Event('click'));
        },
      });
    },
    getElementById: (id) => elements[id],
  };
  const pager = document.createElement('nav');
  const elements = { detailPostList: list, detailPostPagination: pager };
  const posts = Array.from({ length: count }, (_, index) => ({ id: index + 1, title: `게시물 ${index + 1}` }));
  const init = runInNewContext(`${source}\ninitPostDetailList;`, {
    window, URLSearchParams, AbortController, performance,
    document, renderListPagination,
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
  const numberButtons = () => pager.children[1].children;
  const activePage = () => Number(numberButtons().find(
    (button) => button.attributes.get('aria-current') === 'page',
  )?.textContent);
  return { window, pager, activePage, numberButtons, touch, tap, track, rows, previews, finishMotion };
}

test('horizontal swipe prevents vertical drift and stays in sync with the page buttons', async () => {
  const { pager, activePage, numberButtons, touch, tap, track, rows, previews, finishMotion } = await fixture();
  assert.equal(activePage(), 2);
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 180, 105).defaultPrevented, true);
  assert.equal(track.style.transform, 'translate3d(-20px, 0, 0)');
  assert.equal(touch('touchmove', 105, 217).defaultPrevented, true);
  assert.equal(track.style.transform, 'translate3d(-95px, 0, 0)');
  assert.match(rows.innerHTML, /게시물 6/);
  assert.match(previews.next.innerHTML, /게시물 11/);
  touch('touchend', 105, 217);
  assert.equal(activePage(), 2);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(-340px, 0, 0)');
  await finishMotion();
  assert.equal(track.style.transform, undefined);
  assert.equal(activePage(), 3);
  assert.match(rows.innerHTML, /게시물 11/);
  assert.equal(previews.next.hidden, true);
  assert.equal(pager.children[2].disabled, true);
  assert.equal(tap().defaultPrevented, true);
  assert.equal(tap(0).defaultPrevented, false);

  touch('touchstart', 225, 100);
  touch('touchmove', 105, 100);
  assert.equal(track.style.transform, 'translate3d(-30px, 0, 0)');
  touch('touchend', 105, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(0px, 0, 0)');
  await finishMotion();
  assert.equal(activePage(), 3);

  touch('touchstart', 100, 100);
  touch('touchmove', 225, 100);
  touch('touchend', 225, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(340px, 0, 0)');
  await finishMotion();
  assert.equal(activePage(), 2);
  numberButtons()[0].click();
  assert.equal(activePage(), 1);
  assert.equal(pager.children[0].disabled, true);
});

test('vertical scrolling, ordinary row taps and multi-touch remain available', async () => {
  const { activePage, touch, tap } = await fixture();
  touch('touchstart', 200, 200);
  assert.equal(touch('touchmove', 194, 165).defaultPrevented, false);
  assert.equal(touch('touchmove', 85, 130).defaultPrevented, false);
  touch('touchend', 85, 130);
  assert.equal(activePage(), 2);

  touch('touchstart', 200, 100);
  touch('touchend', 200, 100);
  assert.equal(tap().defaultPrevented, false);

  touch('touchstart', 200, 100);
  touch('touchmove', 155, 100, { count: 2 });
  assert.equal(touch('touchmove', 80, 100).defaultPrevented, false);
  touch('touchend', 80, 100);
  assert.equal(activePage(), 2);
});

test('incomplete and cancelled swipes do not change pages, and a navigation removes listeners', async () => {
  const { window, activePage, touch, tap, track, finishMotion } = await fixture();
  touch('touchstart', 200, 100);
  touch('touchmove', 175, 100);
  touch('touchend', 175, 100);
  assert.equal(track.motions.at(-1).frames[1].transform, 'translate3d(0px, 0, 0)');
  await finishMotion();
  assert.equal(activePage(), 2);
  assert.equal(tap().defaultPrevented, true);

  touch('touchstart', 200, 100);
  touch('touchmove', 85, 100);
  touch('touchcancel', 85, 100);
  touch('touchend', 85, 100);
  await finishMotion();
  assert.equal(activePage(), 2);

  touch('touchstart', 200, 100);
  touch('touchmove', 85, 100);
  touch('touchend', 85, 100);
  window.dispatchEvent(new Event('mallin:before-pjax-swap'));
  touch('touchstart', 200, 100);
  assert.equal(touch('touchmove', 85, 120).defaultPrevented, false);
  touch('touchend', 85, 120);
  await finishMotion();
  assert.equal(track.style.transform, undefined);
  assert.equal(activePage(), 2);
});

test('other posts show five numbered pages and arrows move between groups', async () => {
  const { pager, activePage, numberButtons, rows } = await fixture({ currentId: 336, count: 385 });
  const visiblePages = () => numberButtons().map((button) => Number(button.textContent));
  assert.equal(activePage(), 68);
  assert.deepEqual(visiblePages(), [66, 67, 68, 69, 70]);
  assert.match(rows.innerHTML, /게시물 336/);

  pager.children[0].click();
  assert.equal(activePage(), 65);
  assert.deepEqual(visiblePages(), [61, 62, 63, 64, 65]);

  pager.children[2].click();
  pager.children[2].click();
  assert.equal(activePage(), 71);
  pager.children[2].click();
  assert.deepEqual(visiblePages(), [76, 77]);
  numberButtons()[1].click();
  assert.equal(activePage(), 77);
  assert.equal(pager.children[2].disabled, true);
});
