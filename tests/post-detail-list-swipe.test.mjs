import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { renderListPagination } from '../assets/js/modules/list-pagination.js';
import { syncListSwipe } from '../assets/js/modules/list-swipe.js';

const source = (await readFile(new URL('../assets/js/modules/post-detail-list.js', import.meta.url), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '');

async function fixture({ currentId = 8, count = 12 } = {}) {
  const window = new EventTarget();
  window.location = { search: `?id=${currentId}` };
  window.performance = performance;
  window.matchMedia = () => ({ matches: false });
  class Element extends EventTarget {
    constructor(tag) {
      super();
      this.ownerDocument = document;
      this.tagName = tag.toUpperCase();
      this.hidden = false;
      this.children = [];
      this.attributes = new Map();
      this.classes = new Set();
      this.classList = {
        add: (...classes) => classes.forEach((item) => this.classes.add(item)),
        remove: (...classes) => classes.forEach((item) => this.classes.delete(item)),
      };
      this.style = { removeProperty(key) { delete this[key]; } };
      this.motions = [];
      this.clientWidth = 340;
      this.isConnected = true;
      this.innerHTML = '';
    }
    append(...nodes) {
      for (const node of nodes) {
        node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
    before(node) {
      node.remove();
      const parent = this.parentElement;
      parent.children.splice(parent.children.indexOf(this), 0, node);
      node.parentElement = parent;
    }
    remove() {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentElement = null;
    }
    replaceChildren(...nodes) {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
      this.innerHTML = '';
      this.append(...nodes);
    }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    cloneNode() { return new Element(this.tagName); }
    hasChildNodes() { return this.children.length > 0 || this.innerHTML.length > 0; }
    querySelectorAll() { return []; }
    closest() { return null; }
    click() {
      if (!this.disabled) this.dispatchEvent(new Event('click'));
    }
    animate(frames) {
      let finish;
      let cancel;
      const finished = new Promise((resolve, reject) => { finish = resolve; cancel = reject; });
      const motion = { frames, finished, finish, cancel };
      this.motions.push(motion);
      return motion;
    }
  }
  const document = {
    defaultView: window,
    createElement: (tag) => new Element(tag),
    getElementById: (id) => elements[id],
  };
  const root = document.createElement('div');
  const rows = document.createElement('div');
  const pager = document.createElement('nav');
  root.append(rows, pager);
  const elements = { detailPostList: rows, detailPostPagination: pager };
  const posts = Array.from({ length: count }, (_, index) => ({ id: index + 1, title: `게시물 ${index + 1}` }));
  const init = runInNewContext(`${source}\ninitPostDetailList;`, {
    window, URLSearchParams, AbortController, performance,
    document, renderListPagination, syncListSwipe,
    loadPostSummaries: async () => posts,
    sortByDateDesc: (rows) => rows,
    formatMMDD: () => '',
    updatePostListCommentCounts: () => {},
    renderPostListStats: () => '',
    getDisplayViews: () => 0,
  });
  await init();
  const viewport = root.children[0];
  const track = viewport.children[0];
  const previews = { prev: track?.children[1], next: track?.children[2] };

  function touch(type, x, y, { cancelable = true, count: fingers = 1 } = {}) {
    const position = { identifier: 0, clientX: x, clientY: y };
    const event = Object.assign(new Event(type, { cancelable }), {
      touches: Array.from({ length: fingers }, () => position), changedTouches: [position],
    });
    viewport.dispatchEvent(event);
    return event;
  }
  function tap(detail = 1) {
    const event = Object.assign(new Event('click', { cancelable: true }), { detail });
    viewport.dispatchEvent(event);
    return event;
  }
  async function finishMotion() {
    track.motions.at(-1)?.finish();
  }
  const numberButtons = () => pager.children[1].children;
  const activePage = () => Number(numberButtons().find(
    (button) => button.attributes.get('aria-current') === 'page',
  )?.textContent);
  return { window, root, viewport, pager, activePage, numberButtons, touch, tap, track, rows, previews, finishMotion };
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

test('single-page lists keep their original scroll surface', async () => {
  const { root, pager, rows } = await fixture({ currentId: 1, count: 5 });
  assert.equal(root.children[0], rows);
  assert.equal(pager.hidden, true);
});
