import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { setFloatingPanelExpanded } from '../assets/js/modules/floating-panel-motion.js';

const refreshSource = (await readFile('assets/js/modules/refresh-control.js', 'utf8'))
  .replace(/^import[^\n]+\n/m, '')
  .replace(/^export /gm, '');
const pickleSource = (await readFile('assets/js/modules/pickle-status.js', 'utf8'))
  .replace(/^import[^\n]+\n/gm, '')
  .replace(/^export /gm, '');

function refreshHarness({ latest = async () => 'current', page = 'profile-history', router = true, navigate = async () => true } = {}) {
  const navigations = [];
  const assignments = [];
  const dispatchedEvents = [];
  const timers = new Map();
  let timerId = 0;
  const location = new URL(`https://mallin-oi.com/${page}.html?tab=pickle#history`);
  location.assign = href => assignments.push(href);
  const textNode = { textContent: '' };
  const attributes = new Map();
  const classes = new Set();
  const indicator = {
    classList: { toggle() {} },
    style: { setProperty() {} },
    querySelector: () => textNode,
    setAttribute: (name, value) => attributes.set(name, value),
  };
  const window = {
    location, __SITE_VERSION__: 'current',
    dispatchEvent: event => dispatchedEvents.push(event.type),
    __mallinNavigate: router ? async (href, options) => {
      navigations.push({ href, ...options });
      return navigate();
    } : undefined,
    setTimeout: callback => { timers.set(++timerId, callback); return timerId; },
    clearTimeout: id => timers.delete(id),
  };
  const document = {
    body: { dataset: { page } },
    documentElement: { classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
    } },
    querySelector: () => null,
    getElementById: () => indicator,
  };
  const context = vm.createContext({ window, document, URL, AbortController, Date, Event, console, fetchLatestSiteVersion: latest });
  vm.runInContext(refreshSource, context);
  return { refresh: context.refreshCurrentPage, canStartPull: context.canStartPull, navigations, assignments, dispatchedEvents, attributes, textNode, classes, location };
}

test('빈 채팅 대화 영역에서 당겨도 페이지 새로고침을 시작하지 않는다', () => {
  const { canStartPull } = refreshHarness({ page: 'chat' });
  const touches = [{ clientX: 10, clientY: 20 }];
  const target = { closest: (selector) => selector.split(', ').includes('.ct-thread') };
  assert.equal(canStartPull({ touches, target }), false);
  assert.equal(canStartPull({ touches, target: { closest: () => null } }), true);
});

test('피클 팝업의 내역 링크가 팝업을 닫고 PJAX로 전파된다', () => {
  const handlers = {};
  const windowHandlers = {};
  const panel = { hidden: false, addEventListener: (name, fn) => { handlers[name] = fn; } };
  const button = { setAttribute: (name, value) => { button[name] = value; } };
  const elements = { picklePanel: panel, pickleBtn: button, pickleMenu: {} };
  const context = vm.createContext({
    document: { getElementById: id => elements[id], addEventListener() {} },
    window: { addEventListener: (name, fn) => { windowHandlers[name] = fn; } },
    setFloatingPanelExpanded,
  });
  vm.runInContext(pickleSource, context);
  context.bindGlobalPanelEvents();
  let stopped = false;
  handlers.click({ target: { closest: selector => selector === 'a[href]' ? {} : null }, stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, false);
  assert.equal(panel.hidden, true);
  assert.equal(button['aria-expanded'], 'false');
  panel.hidden = false;
  windowHandlers['mallin:before-pjax-swap']();
  assert.equal(panel.hidden, true);
});

test('사이트 일반 새로고침과 당겨서 새로고침은 BGM을 가진 같은 문서에서 본문만 갱신한다', async () => {
  const h = refreshHarness();
  await h.refresh();
  await h.refresh({ fromPull: true });
  assert.deepEqual(h.navigations, Array(2).fill({
    href: h.location.href, replace: true, scrollToTop: false, preserveHash: true, softRefresh: true,
  }));
  assert.deepEqual(h.assignments, []);
  assert.deepEqual(h.dispatchedEvents, []);
  assert.equal(h.attributes.get('aria-hidden'), 'true');
  assert.equal(h.classes.has('is-pull-refreshing'), false);
});

test('실제 새 사이트 버전이 출시되면 기존 버전 갱신 경로를 사용한다', async () => {
  const h = refreshHarness({ latest: async () => 'new-version' });
  await h.refresh();
  assert.deepEqual(h.navigations, []);
  assert.equal(h.assignments.length, 1);
  assert.deepEqual(h.dispatchedEvents, ['mallin:bgm-document-navigation']);
  const url = new URL(h.assignments[0]);
  assert.equal(url.searchParams.get('_updated'), 'new-version');
  assert.equal(url.searchParams.get('tab'), 'pickle');
  assert.equal(url.hash, '#history');
});

test('라우터가 없는 앱은 기존 새로고침 동작을 유지한다', async () => {
  const h = refreshHarness({ router: false });
  await h.refresh();
  assert.equal(h.navigations.length, 0);
  assert.equal(h.assignments.length, 1);
  assert.equal(new URL(h.assignments[0]).searchParams.get('_updated'), 'current');
  assert.deepEqual(h.dispatchedEvents, ['mallin:bgm-document-navigation']);
});

test('일시적인 새로고침 실패에도 문서 재로드 없이 다시 시도할 수 있다', async () => {
  let succeeds = false;
  const h = refreshHarness({ latest: async () => { throw new Error('offline'); }, navigate: async () => succeeds });
  await h.refresh({ fromPull: true });
  assert.equal(h.textNode.textContent, '새로고침하지 못했어. 다시 시도해줘.');
  assert.equal(h.classes.has('is-pull-refreshing'), false);
  succeeds = true;
  await h.refresh();
  assert.equal(h.navigations.length, 2);
  assert.deepEqual(h.assignments, []);
  assert.equal(h.attributes.get('aria-hidden'), 'true');
});

test('피클 내역 초기화 중에 뒤로 이동하면 늦은 로그인 응답이 새 페이지를 바꾸지 않는다', async () => {
  const source = await readFile('assets/js/modules/profile-history.js', 'utf8');
  const init = source.slice(source.indexOf('export async function initProfileHistory(')).replace(/^export /m, '');
  let resolveUser;
  let navigations = 0;
  const root = { isConnected: true };
  const context = vm.createContext({
    document: { body: { dataset: { page: 'profile-history' } }, querySelector: () => root },
    getCurrentUser: () => new Promise(resolve => { resolveUser = resolve; }),
    loginHref: () => '/login.html',
    window: { location: { set href(_) { navigations++; } } },
  });
  vm.runInContext(init, context);
  const pending = context.initProfileHistory();
  root.isConnected = false;
  resolveUser(null);
  await pending;
  assert.equal(navigations, 0);
});


function panelMotionHarness({ reducedMotion = false } = {}) {
  const animations = [];
  const classes = new Set();
  const timers = new Map();
  let timerId = 0;
  let style = { transform: 'none', opacity: '1' };
  const view = {
    matchMedia: () => ({ matches: reducedMotion }),
    getComputedStyle: () => style,
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => timers.delete(id),
  };
  const panel = {
    hidden: true,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    ownerDocument: { defaultView: view },
    getClientRects: () => [1],
    animate(frames, options) {
      let resolve, reject;
      const finished = new Promise((yes, no) => { resolve = yes; reject = no; });
      const animation = { frames, options, finished, finish: resolve, cancel: reject };
      animations.push(animation);
      return animation;
    },
  };
  const button = { setAttribute: (name, value) => { button[name] = value; } };
  return { panel, button, animations, classes, timers, sample: value => { style = value; } };
}

test('팝업 슬라이드 실행 중 상태는 즉시 바뀌고 중단된 지점에서 반대로 이어진다', async () => {
  const { panel, button, animations, classes, sample } = panelMotionHarness();
  setFloatingPanelExpanded(panel, button, true);
  assert.equal(panel.hidden, false);
  assert.equal(button['aria-expanded'], 'true');
  assert.deepEqual(animations[0].frames, [
    { transform: 'translateY(42px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 },
  ]);
  sample({ transform: 'matrix(1, 0, 0, 1, 0, 20)', opacity: '0.6' });
  setFloatingPanelExpanded(panel, button, false);
  assert.equal(panel.hidden, true);
  assert.equal(panel.inert, true);
  assert.equal(button['aria-expanded'], 'false');
  assert.ok(classes.has('floating-panel--closing'));
  assert.equal(animations[1].frames[0].opacity, '0.6');
  sample({ transform: 'translateY(30px)', opacity: '0.4' });
  setFloatingPanelExpanded(panel, button, true);
  assert.equal(panel.hidden, false);
  assert.equal(panel.inert, false);
  assert.ok(!classes.size);
  assert.equal(animations[2].frames[0].transform, 'translateY(30px)');
  await Promise.resolve();
  assert.equal(panel.hidden, false);
  assert.ok(!classes.size);
  animations[2].finish();
  await Promise.resolve();
  setFloatingPanelExpanded(panel, button, false);
  assert.ok(classes.has('floating-panel--closing'));
  animations[3].finish();
  await Promise.resolve();
  assert.equal(panel.hidden, true);
  assert.ok(!classes.size);
});

test('BGM은 패널과 배경이 CSS로 열리고, 중간에 닫으면 현재 위치에서 이어진다', async () => {
  const css = await readFile('assets/css/components/nav.css', 'utf8');
  assert.match(css, /\.bgm-panel\[open\]:not\(\[hidden\]\)\s*\{\s*animation: bgm-panel-enter var\(--bgm-panel-motion-duration\)/);
  assert.match(css, /\.bgm-panel\[open\]::backdrop\s*\{\s*animation: bgm-backdrop-enter var\(--bgm-panel-motion-duration\)/);

  const { panel, button, animations, sample } = panelMotionHarness();
  setFloatingPanelExpanded(panel, button, true, { animateOpening: false });
  assert.equal(panel.hidden, false);
  assert.equal(panel.inert, false);
  assert.equal(animations.length, 0);

  sample({ transform: 'translateY(-24px)', opacity: '0.3' });
  setFloatingPanelExpanded(panel, button, false, { offsetY: -42 });
  assert.equal(animations[0].options.duration, Number(css.match(/--bgm-panel-motion-duration: (\d+)ms/)[1]));
  assert.deepEqual(animations[0].frames, [
    { transform: 'translateY(-24px)', opacity: '0.3' },
    { transform: 'translateY(-42px)', opacity: 0 },
  ]);
  assert.equal(panel.hidden, true);
  assert.equal(panel.inert, true);
});

test('애니메이션이 끝나지 않아도 닫기 상태가 정리되고 모션 감소 설정은 즉시 반영된다', () => {
  const { panel, button, classes, timers } = panelMotionHarness();
  setFloatingPanelExpanded(panel, button, true);
  setFloatingPanelExpanded(panel, button, false);
  assert.ok(classes.has('floating-panel--closing'));
  for (const callback of timers.values()) callback();
  assert.ok(!classes.size);
  const reduced = panelMotionHarness({ reducedMotion: true });
  setFloatingPanelExpanded(reduced.panel, reduced.button, true);
  assert.equal(reduced.panel.hidden, false);
  setFloatingPanelExpanded(reduced.panel, reduced.button, false);
  assert.equal(reduced.panel.hidden, true);
  assert.equal(reduced.animations.length, 0);
  assert.ok(!reduced.classes.size);
});
