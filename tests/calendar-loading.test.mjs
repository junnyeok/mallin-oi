import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  CALENDAR_LOADING_IMAGE_PATHS,
  CALENDAR_LOADING_TIMING,
  createCalendarLoadingController,
  getCalendarLoadingImageUrl,
} from '../assets/js/modules/calendar-loading.js';
import { clampCalendarEndDateTime, normalizeCalendarTime } from '../assets/js/modules/calendar-time.js';
import { createCalendarDeletionQueue } from '../assets/js/modules/calendar-deletion.js';

const ROOT_FILES = [
  'calendar-study.html',
  'calendar-work.html',
  'calendar-event.html',
  'assets/css/components/calendar-loading.css',
  'assets/js/modules/calendar-loading.js',
  'assets/js/modules/calendar-groups.js',
  'assets/js/modules/study-calendar.js',
  'assets/js/modules/work-calendar.js',
  'assets/js/modules/event-calendar.js',
];

function readPngMetadata(buffer) {
  assert.deepEqual([...buffer.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buffer.toString('ascii', 12, 16), 'IHDR');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bitDepth: buffer[24],
    colorType: buffer[25],
  };
}

class FakeClassList {
  constructor(owner) {
    this.owner = owner;
    this.values = new Set();
  }

  add(...values) {
    values.forEach((value) => this.values.add(value));
    this.owner._className = [...this.values].join(' ');
  }

  remove(...values) {
    values.forEach((value) => this.values.delete(value));
    this.owner._className = [...this.values].join(' ');
  }

  contains(value) {
    return this.values.has(value);
  }

  replaceFromString(value) {
    this.values = new Set(String(value || '').split(/\s+/).filter(Boolean));
    this.owner._className = [...this.values].join(' ');
  }
}

class FakeElement {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this.textContent = '';
    this._className = '';
    this.classList = new FakeClassList(this);
  }

  set className(value) {
    this.classList.replaceFromString(value);
  }

  get className() {
    return this._className;
  }

  append(...children) {
    children.forEach((child) => {
      child.parentNode = this;
      this.children.push(child);
    });
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(
      (child) => child !== this,
    );
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  querySelector(selector) {
    const className = selector.startsWith('.') ? selector.slice(1) : '';
    for (const child of this.children) {
      if (className && child.classList.contains(className)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector) {
    const matches = [];
    const className = selector.startsWith('.') ? selector.slice(1) : '';
    for (const child of this.children) {
      if (className && child.classList.contains(className)) matches.push(child);
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }
}

class FakeWindow {
  constructor() {
    this.listeners = new Map();
    this.animationFrameCount = 0;
    this.currentTime = 0;
    this.nextTimerId = 1;
    this.timers = new Map();
  }

  requestAnimationFrame(callback) {
    this.animationFrameCount += 1;
    queueMicrotask(() => callback(this.animationFrameCount * 16));
    return this.animationFrameCount;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  setTimeout(callback, delay = 0) {
    const id = this.nextTimerId;
    this.nextTimerId += 1;
    this.timers.set(id, {
      callback,
      dueAt: this.currentTime + Math.max(0, Number(delay) || 0),
    });
    return id;
  }

  clearTimeout(id) {
    this.timers.delete(id);
  }

  advanceTime(milliseconds) {
    const targetTime = this.currentTime + milliseconds;

    while (true) {
      const nextTimer = [...this.timers.entries()]
        .filter(([, timer]) => timer.dueAt <= targetTime)
        .sort((left, right) => left[1].dueAt - right[1].dueAt)[0];
      if (!nextTimer) break;

      const [id, timer] = nextTimer;
      this.currentTime = timer.dueAt;
      this.timers.delete(id);
      timer.callback();
    }

    this.currentTime = targetTime;
  }
}

function createFakeCalendarRoot(calendarType = '') {
  const windowRef = new FakeWindow();
  const documentRef = {
    defaultView: windowRef,
    activeElement: null,
    createElement: () => new FakeElement(documentRef),
  };
  const root = new FakeElement(documentRef);
  if (calendarType) root.setAttribute('data-calendar-type', calendarType);
  documentRef.activeElement = root;
  return { root, documentRef, windowRef };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test('세 캘린더는 손상되지 않은 투명 PNG와 정확히 매핑되고 알 수 없는 타입은 폴백 이미지를 쓰지 않는다', async () => {
  const expected = {
    study: {
      path: 'assets/images/calendar/logo-study.png',
      width: 1024,
      height: 1024,
    },
    work: {
      path: 'assets/images/calendar/logo-work.png',
      width: 568,
      height: 805,
    },
    event: {
      path: 'assets/images/calendar/logo-event.png',
      width: 992,
      height: 1035,
    },
  };

  assert.deepEqual(CALENDAR_LOADING_IMAGE_PATHS, {
    study: expected.study.path,
    work: expected.work.path,
    event: expected.event.path,
  });

  for (const [calendarType, image] of Object.entries(expected)) {
    const metadata = readPngMetadata(await readFile(image.path));
    assert.deepEqual(metadata, {
      width: image.width,
      height: image.height,
      bitDepth: 8,
      colorType: 6,
    });
    assert.ok(
      getCalendarLoadingImageUrl(calendarType).endsWith(`/${image.path}`),
    );
  }

  assert.equal(getCalendarLoadingImageUrl('unknown'), null);
  assert.equal(getCalendarLoadingImageUrl(''), null);
});

test('로딩 오버레이는 캘린더 본문을 반투명하게 덮고 세 점을 순차 표시한다', async () => {
  const css = await readFile(
    'assets/css/components/calendar-loading.css',
    'utf8',
  );

  const regionRule = css.match(/\.calendar-loading-region\s*\{[^}]+\}/s)?.[0] || '';
  const overlayRule = css.match(/\.calendar-loading-overlay\s*\{[^}]+\}/s)?.[0] || '';
  assert.match(regionRule, /position:\s*relative/);
  assert.match(regionRule, /isolation:\s*isolate/);
  assert.doesNotMatch(regionRule, /(?:min-)?height:/);
  assert.match(css, /\.calendar-loading-region__grid:empty\s*\{\s*min-height:\s*730px/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.calendar-loading-region__grid:empty\s*\{\s*min-height:\s*533px/);
  assert.match(regionRule, /background:\s*var\(--color-surface\)/);
  assert.match(overlayRule, /position:\s*absolute/);
  assert.doesNotMatch(overlayRule, /position:\s*fixed/);
  assert.match(overlayRule, /inset:\s*0/);
  assert.match(overlayRule, /background:\s*var\(--calendar-loading-bg\)/);
  assert.match(overlayRule, /backdrop-filter:\s*blur\(2px\)/);
  assert.match(overlayRule, /opacity:\s*0/);
  assert.match(overlayRule, /visibility:\s*hidden/);
  assert.match(overlayRule, /pointer-events:\s*none/);
  assert.match(overlayRule, /opacity 160ms ease/);
  assert.match(
    css,
    /\.calendar-loading-overlay\.is-active\s*\{[^}]*opacity:\s*1[^}]*visibility:\s*visible[^}]*pointer-events:\s*auto/s,
  );

  const contentRule =
    css.match(/\.calendar-loading-overlay__content\s*\{[^}]+\}/s)?.[0] || '';
  assert.doesNotMatch(contentRule, /opacity/);
  assert.match(contentRule, /gap:\s*var\(--space-12\)/);
  assert.match(contentRule, /transform:\s*translateY\(-8vh\)/);

  const imageRule =
    css.match(/\.calendar-loading-overlay__image\s*\{[^}]+\}/s)?.[0] || '';
  assert.match(imageRule, /aspect-ratio:\s*1/);
  assert.match(imageRule, /object-fit:\s*contain/);
  assert.match(imageRule, /object-position:\s*center/);
  assert.doesNotMatch(imageRule, /animation|transform/);
  assert.doesNotMatch(
    css,
    /calendar-cucumber-dance|dancing-cucumber|calendar-loading-overlay__sprite/,
  );
  assert.match(css, /width:\s*clamp\(108px, 18%, 132px\)/);
  assert.match(css, /width:\s*clamp\(96px, 30vw, 120px\)/);
  assert.match(
    css,
    /\.calendar-loading-overlay__label\s*\{[^}]*font-size:\s*var\(--text-h2\)/s,
  );
  assert.match(css, /animation:\s*calendar-loading-dot-bounce 1\.2s ease-in-out infinite/);
  assert.match(css, /animation-delay:\s*0s/);
  assert.match(css, /animation-delay:\s*0\.16s/);
  assert.match(css, /animation-delay:\s*0\.32s/);
  assert.match(css, /transform:\s*translateY\(-0\.18em\)/);
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*calendar-loading-overlay__dot[\s\S]*animation:\s*none/,
  );
});

test('최초·빈 결과·오류 경로는 aria-busy와 단일 오버레이를 정상 복구한다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot('study');
  const controller = createCalendarLoadingController({
    root,
    documentRef,
    windowRef,
  });
  const sameController = createCalendarLoadingController({
    root,
    documentRef,
    windowRef,
  });
  assert.equal(sameController, controller);
  assert.equal(root.querySelectorAll('.calendar-loading-overlay').length, 1);
  assert.equal(windowRef.listeners.get('mallin:before-pjax-swap')?.size, 1);
  const overlay = root.querySelector('.calendar-loading-overlay');
  const content = overlay.querySelector('.calendar-loading-overlay__content');
  const image = overlay.querySelector('.calendar-loading-overlay__image');
  const label = overlay.querySelector('.calendar-loading-overlay__label');
  const status = overlay.querySelector('.calendar-loading-overlay__status');
  assert.equal(content.getAttribute('aria-hidden'), 'true');
  assert.equal(image.getAttribute('alt'), '');
  assert.equal(image.getAttribute('decoding'), 'async');
  assert.equal(image.getAttribute('data-calendar-type'), 'study');
  assert.ok(
    image.getAttribute('src').endsWith('/assets/images/calendar/logo-study.png'),
  );
  assert.equal(image.hidden, true, '로드 전에는 깨진 이미지가 보여서는 안 된다');
  image.onload();
  assert.equal(image.hidden, false);
  assert.equal(label.querySelector('.calendar-loading-overlay__label-text').textContent, '로딩중');
  assert.equal(label.querySelectorAll('.calendar-loading-overlay__dot').length, 3);
  assert.equal(status.textContent, '캘린더를 불러오는 중입니다');

  const focusBefore = documentRef.activeElement;
  const firstLoad = deferred();
  const firstPromise = controller.runLatest(() => firstLoad.promise, {
    key: 'initial',
  });
  assert.equal(root.getAttribute('aria-busy'), 'true');
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, true);
  assert.equal(documentRef.activeElement, focusBefore, '포커스를 빼앗지 않아야 한다');

  firstLoad.resolve([]);
  assert.deepEqual(await firstPromise, []);
  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs * 2);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, true);
  assert.equal(windowRef.animationFrameCount, 2, '렌더 후 다음 페인트까지 기다린다');

  const rejected = controller.runLatest(async () => {
    throw new Error('network failed');
  });
  await assert.rejects(rejected, /network failed/);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, true);
});

test('캘린더 타입 변경 시 표시 전에 새 이미지를 적용하고 이전 이미지와 잘못된 폴백을 숨긴다', () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot('study');
  const controller = createCalendarLoadingController({
    root,
    documentRef,
    windowRef,
  });
  const image = root.querySelector('.calendar-loading-overlay__image');
  const staleStudyLoad = image.onload;
  staleStudyLoad();
  assert.equal(image.hidden, false);

  root.setAttribute('data-calendar-type', 'work');
  const workToken = controller.begin({ key: 'work' });
  assert.equal(image.hidden, true, '이전 테마 이미지는 즉시 숨겨야 한다');
  assert.equal(image.getAttribute('data-calendar-type'), 'work');
  assert.ok(
    image.getAttribute('src').endsWith('/assets/images/calendar/logo-work.png'),
  );
  staleStudyLoad();
  assert.equal(image.hidden, true, '이전 이미지의 지연 load 이벤트를 무시해야 한다');
  image.onload();
  assert.equal(image.hidden, false);
  controller.cancel(workToken);

  root.setAttribute('data-calendar-type', 'unknown');
  const unknownToken = controller.begin({ key: 'unknown' });
  assert.equal(image.hidden, true);
  assert.equal(image.getAttribute('src'), null);
  assert.equal(image.getAttribute('data-calendar-type'), null);
  controller.cancel(unknownToken);
});

test('긴 로딩만 지연 후 표시하고 완료 시 페이드아웃한 뒤 숨긴다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({
    root,
    documentRef,
    windowRef,
  });
  const loading = deferred();
  const operation = controller.runLatest(() => loading.promise, { key: 'long' });
  const overlay = root.querySelector('.calendar-loading-overlay');

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs - 1);
  assert.equal(overlay.hidden, true);
  assert.equal(overlay.classList.contains('is-active'), false);

  windowRef.advanceTime(1);
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.classList.contains('is-active'), true);
  assert.equal(controller.getState().visible, true);

  loading.resolve('loaded');
  await flushMicrotasks();
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.classList.contains('is-active'), false);
  assert.equal(controller.getState().active, true);

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.fadeDurationMs);
  assert.equal(await operation, 'loaded');
  assert.equal(overlay.hidden, true);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.deepEqual(controller.getState(), {
    active: false,
    visible: false,
    generation: 1,
    pendingKeys: [],
  });
});

test('빠른 연속 요청에서 이전 완료와 결과가 최신 로딩을 덮어쓰지 않는다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({
    root,
    documentRef,
    windowRef,
  });
  const older = deferred();
  const latest = deferred();
  let renderedMonth = '';

  const olderPromise = controller.runLatest(async ({ isCurrent }) => {
    await older.promise;
    if (isCurrent()) renderedMonth = '2026-08';
  }, { key: 'month:2026-08' });
  const latestPromise = controller.runLatest(async ({ isCurrent }) => {
    await latest.promise;
    if (isCurrent()) renderedMonth = '2026-09';
  }, { key: 'month:2026-09' });

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs);
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, false);

  older.resolve();
  await olderPromise;
  assert.equal(renderedMonth, '');
  assert.equal(root.getAttribute('aria-busy'), 'true');
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, false);

  latest.resolve();
  await flushMicrotasks();
  windowRef.advanceTime(CALENDAR_LOADING_TIMING.fadeDurationMs);
  await latestPromise;
  assert.equal(renderedMonth, '2026-09');
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(root.querySelector('.calendar-loading-overlay').hidden, true);
});

test('겹친 짧은 요청은 이전 표시 타이머를 정리해 나중에 다시 나타나지 않는다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({ root, documentRef, windowRef });
  const older = deferred();
  const latest = deferred();
  const olderPromise = controller.runLatest(() => older.promise, { key: 'older' });

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs - 20);
  const latestPromise = controller.runLatest(() => latest.promise, { key: 'latest' });
  older.resolve();
  latest.resolve();
  await Promise.all([olderPromise, latestPromise]);

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs * 2);
  const overlay = root.querySelector('.calendar-loading-overlay');
  assert.equal(overlay.hidden, true);
  assert.equal(overlay.classList.contains('is-active'), false);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(windowRef.timers.size, 0);
});

test('페이드아웃 중 새 요청은 이전 종료 타이머에 숨겨지지 않는다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({ root, documentRef, windowRef });
  const first = deferred();
  const second = deferred();
  const firstPromise = controller.runLatest(() => first.promise, { key: 'first' });
  const overlay = root.querySelector('.calendar-loading-overlay');

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs);
  first.resolve();
  await flushMicrotasks();
  assert.equal(overlay.classList.contains('is-active'), false);

  const secondPromise = controller.runLatest(() => second.promise, { key: 'second' });
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.classList.contains('is-active'), true);

  windowRef.advanceTime(CALENDAR_LOADING_TIMING.fadeDurationMs);
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.classList.contains('is-active'), true);
  assert.equal(await firstPromise, undefined);

  second.resolve();
  await flushMicrotasks();
  windowRef.advanceTime(CALENDAR_LOADING_TIMING.fadeDurationMs);
  assert.equal(await secondPromise, undefined);
  assert.equal(overlay.hidden, true);
  assert.equal(windowRef.timers.size, 0);
});

test('컨트롤러 제거는 예약 타이머를 정리하고 이후 다시 활성화되지 않는다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({ root, documentRef, windowRef });
  const loading = deferred();
  const operation = controller.runLatest(() => loading.promise, { key: 'destroy' });

  controller.destroy();
  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs * 2);
  assert.equal(root.querySelector('.calendar-loading-overlay'), null);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(windowRef.timers.size, 0);

  controller.begin({ key: 'after-destroy' });
  windowRef.advanceTime(CALENDAR_LOADING_TIMING.showDelayMs * 2);
  assert.equal(root.getAttribute('aria-busy'), null);
  assert.equal(windowRef.timers.size, 0);

  loading.resolve();
  assert.equal(await operation, undefined);
});

test('현재와 동일한 요청만 중복 실행하지 않고 재방문한 최신 대상은 다시 요청한다', async () => {
  const { root, documentRef, windowRef } = createFakeCalendarRoot();
  const controller = createCalendarLoadingController({ root, documentRef, windowRef });
  const first = deferred();
  let callCount = 0;
  const task = async () => {
    callCount += 1;
    await first.promise;
  };
  const firstPromise = controller.runLatest(task, { key: 'same-month' });
  const duplicatePromise = controller.runLatest(task, { key: 'same-month' });
  assert.equal(duplicatePromise, firstPromise);
  assert.equal(callCount, 1);

  const other = controller.runLatest(async () => {}, { key: 'other-month' });
  await other;
  const revisited = controller.runLatest(async () => {
    callCount += 1;
  }, { key: 'same-month' });
  await revisited;
  assert.equal(callCount, 2);
  first.resolve();
  await firstPromise;
});

test('가입한 그룹의 첫 조회는 11월 화면의 날짜만 미리 요청한다', async () => {
  const source = await readFile('assets/js/modules/calendar-groups.js', 'utf8');
  const methods = ['toDateKey', 'getMonthRange', 'fetchGroupEvents', 'prepareCalendarGroup']
    .map(name => source.match(new RegExp(`^(?:export )?function ${name}\\([\\s\\S]*?^}`, 'm'))[0]);
  const membership = deferred();
  const calls = [];
  const prepare = runInNewContext(`${methods.join('\n').replace('export function', 'function')}\nprepareCalendarGroup;`, {
    URL, window: { location: { href: 'https://example.test/calendar-event.html?widgetGroup=widget-group' } },
    fetchCalendarGroups: () => membership.promise,
    getSelectedGroupId: () => 'stored-group',
    isAllowed: (group, type) => Boolean(group?.[`allow_${type}`]),
    getAllowedGroups: (groups, type) => groups.filter(group => group[`allow_${type}`]),
    rpc: (name, params) => { calls.push([name, { ...params }]); return Promise.resolve([]); },
  });
  const november = new Date(2026, 10, 1);
  const event = prepare('event', november);
  const work = prepare('work', november);
  const study = prepare('study', november);
  assert.equal(calls.length, 0);
  membership.resolve([{ id: 'widget-group', allow_event: true, allow_work: true }, { id: 'stored-group', allow_study: true }]);
  await flushMicrotasks();
  assert.deepEqual(calls, [
    ['get_group_calendar_view', { p_group_id: 'widget-group', p_calendar_type: 'event', p_start_date: '2026-11-01', p_end_date: '2026-12-05' }],
    ['get_group_calendar_view', { p_group_id: 'widget-group', p_calendar_type: 'work', p_start_date: '2026-11-01', p_end_date: '2026-12-12' }],
  ]);
  await Promise.all([event.eventsPromise, work.eventsPromise]);
  assert.equal(await study.eventsPromise, null);
});

async function createCalendarViewFixture(groups, { legacyGroupId, native = true } = {}) {
  const source = await readFile('assets/js/modules/calendar-groups.js', 'utf8');
  const methods = [
    'toDateKey', 'getSelectedGroupId', 'setSelectedGroupId', 'clearSelectedGroup', 'isAllowed',
    'getAllowedGroups', 'prepareCalendarGroup', 'clearWidgetGroupParam', 'loadGroups', 'renderSelect',
    'selectGroup',
  ].map((name) => {
    const match = source.match(new RegExp(
      '^( *)(?:export )?(?:async )?function ' + name + '\\([\\s\\S]*?^\\1}',
      'm',
    ));
    assert.ok(match, name);
    return match[0].replace('export function', 'function');
  });
  const selectedGroupKey = 'mallin:calendar:selected-group';
  const storage = new Map();
  if (legacyGroupId) storage.set(selectedGroupKey, legacyGroupId);
  let writesBlocked = false;
  const location = { href: '' };
  const calls = [];
  const groupEntries = [];
  const groupMenu = {
    children: [],
    append(option) { this.children.push(option); },
  };
  const context = {
    URL, groupMenu, CALENDAR_LABELS: { study: '자기개발', work: '업무', event: '이벤트' },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [2026, 11, 30, 12])); }
    },
    groupSelect: { setAttribute() {} },
    document: {
      createElement() {
        const attributes = {};
        return {
          dataset: {},
          setAttribute(name, value) { attributes[name] = value; },
          getAttribute(name) { return attributes[name]; },
        };
      },
    },
    groupName: {},
    groupSwitch: { classList: { toggle() {} } },
    widgetOrderButton: {},
    backupFeedback: {},
    copyPaste: { setGroup(group) { this.group = group; } },
    SELECTED_GROUP_KEY: selectedGroupKey,
    BACKUP_STATUS: { IDLE: 'idle', UNVERIFIED: 'unverified' },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem(key, value) {
        if (writesBlocked) throw new Error('Storage write is blocked');
        storage.set(key, String(value));
      },
      removeItem: (key) => storage.delete(key),
    },
    window: { location, Capacitor: { isNativePlatform: () => native }, history: {
      replaceState: (_state, _title, url) => { location.href = url.href; },
    } },
    fetchCalendarGroups: async () => groups,
    getMonthRange: () => ({}),
    fetchGroupEvents: async (id, type) => { calls.push([type, id]); return []; },
    isInitialLoadCurrent: () => true,
    updateBackupButtonState() {},
    closeWidgetOrder() {},
    onEnterGroup({ viewDate, selectedDateKey }) {
      groupEntries.push([viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate(), selectedDateKey]);
    },
    refreshCalendar: async () => {},
    loadGroupEvents: async () => {},
  };
  const { prepare, load, clearSelectedGroup, selectGroup } = runInNewContext([
    ...methods,
    '({ prepare: prepareCalendarGroup, load: loadGroups, clearSelectedGroup, selectGroup });',
  ].join('\n'), context);

  function calendarUrl(type, widgetGroup = null) {
    const url = new URL(`https://example.test/calendar-${type}.html?app=calendar#month`);
    if (widgetGroup !== null) url.searchParams.set('widgetGroup', widgetGroup);
    return url.href;
  }

  async function reload() {
    groupMenu.children = [];
    context.state = { groupLoadId: 0, backupCheckId: 0, selectedGroup: null };
    context.initialGroup = prepare(context.calendarType, new Date(2026, 11, 1));
    await load();
    await context.initialGroup.eventsPromise;
    return context.state.selectedGroup?.id ?? null;
  }

  return {
    calendarUrl, calls, clearSelectedGroup, groupEntries, location, reload,
    get controls() {
      return {
        label: context.groupName.textContent,
        value: groupMenu.children.find(option => option.getAttribute('aria-checked') === 'true')?.dataset.groupId,
        choices: groupMenu.children.map(option => option.textContent),
        copyFrom: context.copyPaste.group?.id ?? null,
        canOrder: !context.widgetOrderButton.hidden,
      };
    },
    getLegacyGroup: () => storage.get(selectedGroupKey),
    blockStorageWrites(blocked) {
      writesBlocked = blocked;
    },
    open(type, widgetGroup = null) {
      location.href = calendarUrl(type, widgetGroup);
      context.calendarType = type;
      return reload();
    },
    async select(groupId) {
      await selectGroup(groupId);
      return context.state.selectedGroup?.id ?? null;
    },
  };
}

const allCalendarGroup = {
  id: 'shared-group', allow_study: true, allow_work: true, allow_event: true,
};
const workOnlyGroup = { id: 'work-only', allow_work: true };

test('상단 그룹 선택은 허용된 그룹과 OFF를 표시하고 톱니바퀴 동작도 같은 그룹을 사용한다', async () => {
  const group = { ...allCalendarGroup, name: '새싹 근무표' };
  const groups = [group, { ...workOnlyGroup, name: '🍀' }];
  const app = await createCalendarViewFixture(groups);
  const personal = {
    label: 'OFF', value: '', choices: ['OFF · 개인 캘린더', group.name], copyFrom: null, canOrder: false,
  };
  await app.open('study');
  assert.deepEqual(app.controls, personal);
  await app.open('work', group.id);
  const choices = [...personal.choices, '🍀'];
  assert.deepEqual(app.controls, {
    label: group.name, value: group.id, choices, copyFrom: group.id, canOrder: true,
  });
  await app.select(workOnlyGroup.id);
  assert.deepEqual(app.controls, {
    label: '🍀', value: workOnlyGroup.id, choices, copyFrom: workOnlyGroup.id, canOrder: true,
  });
  await app.select('');
  assert.deepEqual(app.controls, { ...personal, choices });

  const web = await createCalendarViewFixture(groups, { native: false });
  await web.open('event', group.id);
  assert.deepEqual(web.controls, {
    label: group.name, value: group.id, choices: personal.choices, copyFrom: group.id, canOrder: false,
  });
});

test('업무 그룹을 선택한 뒤 돌아와도 자기개발과 이벤트는 마지막으로 본 개인 화면을 유지한다', async () => {
  const app = await createCalendarViewFixture([allCalendarGroup]);

  assert.equal(await app.open('study'), null);
  assert.equal(await app.open('work'), null);
  assert.equal(await app.select(allCalendarGroup.id), allCalendarGroup.id);
  assert.equal(await app.open('study'), null);
  assert.equal(await app.open('event'), null);
  assert.equal(await app.open('work'), allCalendarGroup.id);
  assert.deepEqual(app.calls, [['work', allCalendarGroup.id]]);

  assert.equal(await app.open('study'), null);
  assert.equal(await app.select(allCalendarGroup.id), allCalendarGroup.id);
  assert.equal(await app.open('work'), allCalendarGroup.id);
  assert.equal(await app.select(''), null);
  assert.equal(await app.open('study'), allCalendarGroup.id);
  assert.equal(await app.open('work'), null);
});

test('말일에 그룹을 선택하면 오늘이 속한 달과 날짜를 열고 OFF 선택은 초기화하지 않는다', async () => {
  const app = await createCalendarViewFixture([allCalendarGroup]);
  await app.open('event');
  assert.deepEqual(app.groupEntries, []);

  await app.select(allCalendarGroup.id);
  assert.deepEqual(app.groupEntries, [[2026, 11, 1, '2026-12-30']]);

  await app.select('');
  assert.deepEqual(app.groupEntries, [[2026, 11, 1, '2026-12-30']]);
});

test('개인·그룹 위젯의 직접 주소는 해당 종류에만 적용되며 가입 및 연동을 확인한다', async () => {
  const app = await createCalendarViewFixture([allCalendarGroup, workOnlyGroup]);

  assert.equal(await app.open('work', workOnlyGroup.id), workOnlyGroup.id);
  assert.equal(app.location.href, app.calendarUrl('work'));
  assert.equal(await app.open('event', allCalendarGroup.id), allCalendarGroup.id);
  assert.equal(app.location.href, app.calendarUrl('event'));

  assert.equal(await app.open('event', ''), null);
  assert.equal(app.location.href, app.calendarUrl('event'));
  assert.equal(await app.reload(), null);
  assert.equal(await app.open('event'), null);
  assert.equal(await app.open('work'), workOnlyGroup.id);

  assert.equal(await app.open('event', workOnlyGroup.id), null);
  assert.equal(await app.open('event', 'not-a-member'), null);
  assert.deepEqual(app.calls, [
    ['work', workOnlyGroup.id], ['event', allCalendarGroup.id], ['work', workOnlyGroup.id],
  ]);

  assert.equal(await app.open('event', ''), null);
  assert.equal(await app.select(allCalendarGroup.id), allCalendarGroup.id);
  assert.equal(app.location.href, app.calendarUrl('event'));
  assert.equal(await app.open('event'), allCalendarGroup.id);
});

test('위젯 화면을 저장하지 못하면 주소를 보존해 새로고침과 저장 재시도를 지원한다', async () => {
  const app = await createCalendarViewFixture([allCalendarGroup]);
  assert.equal(await app.open('event', allCalendarGroup.id), allCalendarGroup.id);

  app.blockStorageWrites(true);
  assert.equal(await app.open('event', ''), null);
  assert.equal(app.location.href, app.calendarUrl('event', ''));
  assert.equal(await app.reload(), null);
  assert.equal(app.location.href, app.calendarUrl('event', ''));

  app.blockStorageWrites(false);
  assert.equal(await app.reload(), null);
  assert.equal(app.location.href, app.calendarUrl('event'));
  assert.equal(await app.reload(), null);
  assert.deepEqual(app.calls, [['event', allCalendarGroup.id]]);
});

test('이전 저장값은 종류가 명확할 때만 복원하며 나간 그룹 선택만 비운다', async () => {
  const ambiguous = await createCalendarViewFixture([allCalendarGroup], { legacyGroupId: allCalendarGroup.id });
  assert.equal(await ambiguous.open('study'), null);
  assert.equal(await ambiguous.open('work'), null);
  assert.equal(await ambiguous.open('event'), null);
  assert.deepEqual(ambiguous.calls, []);

  const app = await createCalendarViewFixture(
    [allCalendarGroup, workOnlyGroup], { legacyGroupId: workOnlyGroup.id },
  );
  assert.equal(await app.open('study'), null);
  assert.equal(await app.select(allCalendarGroup.id), allCalendarGroup.id);
  assert.equal(await app.open('work'), workOnlyGroup.id);
  assert.equal(app.getLegacyGroup(), workOnlyGroup.id);
  assert.equal(await app.open('event'), null);
  assert.equal(await app.select(allCalendarGroup.id), allCalendarGroup.id);

  app.clearSelectedGroup(allCalendarGroup.id);
  assert.equal(await app.open('study'), null);
  assert.equal(await app.open('event'), null);
  assert.equal(await app.open('work'), workOnlyGroup.id);
  assert.equal(app.getLegacyGroup(), workOnlyGroup.id);
  app.clearSelectedGroup(workOnlyGroup.id);
  assert.equal(await app.open('work'), null);
  assert.equal(app.getLegacyGroup(), undefined);
});

test('그룹 일정 표시는 개인 일정 및 백업 비교가 끝날 때까지 기다리지 않는다', async () => {
  const source = await readFile('assets/js/modules/calendar-groups.js', 'utf8');
  const methods = ['loadGroupEvents', 'getCalendarLoadKey', 'refreshCalendar', 'loadGroups']
    .map(name => source.match(new RegExp(`^  (?:async )?function ${name}\\([\\s\\S]*?^  }`, 'm'))[0]);
  const group = { id: 'group', name: '그룹', allow_work: true };
  const state = { eventsByDate: {}, groupLoadId: 0, backupCheckId: 0, revealTodayOnRender: false };
  const firstView = deferred();
  const nextView = deferred();
  const selectedView = deferred();
  const earlySelectedView = deferred();
  const backedUpView = deferred();
  const replacedView = deferred();
  const personal = deferred();
  const backup = deferred();
  const rpcCalls = [];
  let viewDate = new Date(2026, 10, 1);
  let renderCount = 0;
  const revealFlags = [];
  let loaderCount = 0;
  let comparisonCount = 0;
  let personalReloadCount = 0;
  const { loadGroups, refreshCalendar } = runInNewContext(
    `${methods.join('\n')}\n({ loadGroups, refreshCalendar });`,
    {
      state,
      URL, window: { location: { href: "https://example.test/calendar-work.html" } },
      initialGroup: { groupsPromise: Promise.resolve([group]), selectedGroupPromise: Promise.resolve(group),
        eventsPromise: firstView.promise, requestedGroup: null, storedGroupId: group.id },
      calendarType: 'work',
      CALENDAR_LABELS: { work: '업무' },
      BACKUP_STATUS: { UNVERIFIED: 'unverified' },
      pageRoot: { isConnected: true },
      isInitialLoadCurrent: () => true,
      getSelectedGroupId: () => group.id,
      copyPaste: null,
      getAllowedGroups: groups => groups,
      getCalendarMode: selected => selected ? 'shared-group' : 'personal',
      isCalendarGroupActive: value => Boolean(value.selectedGroup),
      isAllowed: () => true,
      onModeChange: () => { personalReloadCount += 1; return personal.promise; },
      renderSelect() {},
      setBackupNeeded() {},
      setStatus() {},
      getViewDate: () => viewDate,
      getMonthRange: date => ({ startDate: date.getMonth(), endDate: date.getMonth() + 2 }),
      fetchGroupEvents(groupId, type, range) {
        rpcCalls.push([groupId, type, range.startDate, range.endDate]);
        return [nextView.promise, selectedView.promise, earlySelectedView.promise, backedUpView.promise, replacedView.promise][rpcCalls.length - 1];
      },
      preloadAdjacentGroupEvents() {},
      groupEventsByDateAndUser: rows => ({ '2026-11-21': rows }),
      renderAll() {
        renderCount += 1;
        revealFlags.push(state.revealTodayOnRender);
        state.revealTodayOnRender = false;
      },
      refreshBackupNeeded() {
        comparisonCount += 1;
        return backup.promise;
      },
      runCalendarLoad(task) {
        loaderCount += 1;
        return task();
      },
    },
  );

  const firstLoad = loadGroups();
  await flushMicrotasks();
  assert.equal(state.selectedGroup, group);
  assert.equal(state.revealTodayOnRender, false);
  assert.equal(loaderCount, 0);
  assert.equal(state.backupStatus, 'unverified');
  assert.equal(comparisonCount, 1, '첫 화면 일정 대기 중에도 백업 필요 상태를 비교한다');
  assert.equal(rpcCalls.length, 0);

  const firstRows = [{ title: '첫 일정' }];
  firstView.resolve(firstRows);
  await firstLoad;
  assert.equal(state.eventsByDate['2026-11-21'], firstRows);
  assert.equal(comparisonCount, 1);
  assert.equal(state.revealTodayOnRender, true);
  state.revealTodayOnRender = false;

  viewDate = new Date(2026, 11, 1);
  const nextLoad = refreshCalendar({ reason: 'month-navigation' });
  assert.equal(state.eventsByDate['2026-11-21'], firstRows);
  assert.equal(loaderCount, 1);
  const nextRows = [{ title: '새 일정' }];
  nextView.resolve(nextRows);
  await nextLoad;
  assert.equal(state.eventsByDate['2026-11-21'], nextRows);
  assert.equal(renderCount, 1);
  assert.equal(comparisonCount, 1, '월 이동에는 기간 전체의 백업을 다시 비교하지 않는다');
  assert.equal(personalReloadCount, 0);
  assert.deepEqual(revealFlags, [false]);

  state.selectedGroup = { id: 'new-group', name: '새 그룹', allow_work: true };
  const selecting = refreshCalendar({ reason: 'group-selection' });
  assert.equal(personalReloadCount, 1);
  assert.deepEqual(revealFlags, [false, false]);
  assert.deepEqual(rpcCalls, [[group.id, 'work', 11, 13], ['new-group', 'work', 11, 13]]);
  assert.equal(comparisonCount, 2, '그룹 선택 직후에도 백업 필요 상태를 비교한다');
  const selectedRows = [{ title: '새 그룹 일정' }];
  selectedView.resolve(selectedRows);
  await selecting;
  assert.equal(state.eventsByDate['2026-11-21'], selectedRows);
  assert.equal(comparisonCount, 2);
  assert.equal(renderCount, 3);
  assert.deepEqual(revealFlags, [false, false, true]);
  personal.resolve();
  await flushMicrotasks();
  assert.equal(renderCount, 4);
  assert.deepEqual(revealFlags, [false, false, true, false]);

  state.selectedGroup = { id: 'early-backup-group', name: '즉시 백업한 그룹', allow_work: true };
  const openingForBackup = refreshCalendar({ reason: 'group-selection' });
  const backedUp = refreshCalendar({ reason: 'group-backup' });
  const backedUpRows = [{ title: '백업한 일정' }];
  backedUpView.resolve(backedUpRows);
  await backedUp;
  earlySelectedView.resolve([{ title: '백업 전 그룹 일정' }]);
  await openingForBackup;
  assert.equal(state.eventsByDate['2026-11-21'], backedUpRows);
  assert.deepEqual(revealFlags.slice(-2), [false, true], '백업이 첫 조회를 대체해도 오늘을 표시한다');

  state.selectedGroup = null;
  await refreshCalendar({ reason: 'month-navigation' });
  assert.equal(rpcCalls.length, 4);
  assert.equal(loaderCount, 3);

  state.selectedGroup = group;
  const replaced = refreshCalendar({ reason: 'group-selection' });
  state.selectedGroup = null;
  await refreshCalendar({ reason: 'group-selection' });
  const afterLeaving = renderCount;
  replacedView.resolve([{ title: '이미 나간 그룹 일정' }]);
  await replaced;
  assert.equal(renderCount, afterLeaving);
  assert.equal(state.revealTodayOnRender, false);
  assert.equal(state.eventsByDate['2026-11-21'], undefined);
  backup.resolve();
});

test('자기개발 일정 편집은 새 개인·그룹 조회를 기다리지 않으며 늦은 조회가 저장 결과를 지우지 않는다', async () => {
  const source = await readFile('assets/js/modules/study-calendar.js', 'utf8');
  const methods = ['compareStudyTodos', 'reloadStoreForMode', 'findStoredTodoDateKey', 'renderSavedTodo', 'saveTodoEdit']
    .map(name => source.match(new RegExp(`^ {0,2}(?:async )?function ${name}\\([\\s\\S]*?^ {0,2}}$`, 'm'))[0]);
  const oldDate = '2026-11-30';
  const newDate = '2026-12-01';
  const category = { id: 'exercise-category', slug: 'workout' };
  const moving = { id: 'moving', date: oldDate, done: true, createdAt: '2026-11-10T10:00:00Z' };
  const sameDay = { id: 'stay', date: oldDate };
  const nextDay = { id: 'next', date: newDate, todoTime: '09:00', createdAt: '2026-11-12T10:00:00Z' };
  const state = { userId: 'me', viewDate: new Date(2026, 10, 1), selectedDateKey: oldDate,
    store: { [oldDate]: [moving, sameDay], [newDate]: [nextDay] }, categories: [category] };
  const oldRead = deferred();
  const write = deferred();
  const ancillary = deferred();
  let readCount = 0;
  let renderCount = 0;
  let backupNeeded = false;
  const calls = [];
  state.group = {
    markBackupNeeded() { backupNeeded = true; },
    refresh() { calls.push('group'); return ancillary.promise; },
  };
  const { reloadStoreForMode, saveTodoEdit } = runInNewContext(
    `let storeRevision = 0;\n${methods.join('\n')}\n({ reloadStoreForMode, saveTodoEdit });`,
    {
      state,
      pageRoot: { isConnected: true },
      fetchUserTodos() { readCount += 1; return oldRead.promise; },
      renderAll() { renderCount += 1; },
      toDateKey: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`,
      normalizeCalendarTime,
      clampCalendarEndDateTime,
      getFallbackCategory: () => category,
      isReadonlySharedPersonalDetail: () => false,
      deletions: createCalendarDeletionQueue({ onChange: assert.fail }),
      validateTimeRange: () => true,
      isValidDateKey: () => true,
      saveTodoAtomic: values => { calls.push({ ...values }); return write.promise; },
      refreshGroupBackupNeeded: () => { calls.push('backup'); return ancillary.promise; },
    },
  );

  const reload = reloadStoreForMode(() => true);
  const editing = saveTodoEdit(moving, { text: ' 새 제목 ', memo: '메모', category, dateKey: newDate,
    todoTime: '09:00', todoEndDate: newDate, todoEndTime: '10:00' });
  assert.equal(renderCount, 0);
  assert.equal(backupNeeded, false);
  assert.deepEqual(calls, [{ todoId: moving.id, text: '새 제목', memo: '메모', dateKey: newDate,
    todoTime: '09:00', todoEndDate: newDate, todoEndTime: '10:00', categoryId: category.id }]);

  write.resolve();
  await editing;
  assert.equal(backupNeeded, true);
  assert.equal(renderCount, 1);
  assert.deepEqual(calls.slice(1), ['group', 'backup']);
  assert.equal(state.selectedDateKey, newDate);
  assert.equal(state.store[oldDate][0], sameDay);
  assert.deepEqual([...state.store[newDate]].map(({ id }) => id), [moving.id, nextDay.id]);
  assert.equal(state.store[newDate][0].text, '새 제목');
  assert.equal(state.store[newDate][0].done, true);

  oldRead.resolve({ [oldDate]: [moving, sameDay], [newDate]: [nextDay] });
  await reload;
  assert.equal(readCount, 1);
  assert.equal(state.store[newDate][0].text, '새 제목');
  ancillary.resolve();
});

test('자기개발 일정 삭제는 선택일이 바뀌어도 해당 일정만 숨기고 실패 시 최신 일정을 복원한다', async () => {
  const source = await readFile('assets/js/modules/study-calendar.js', 'utf8');
  const methods = ['reloadStoreForMode', 'findStoredTodoDateKey', 'deleteTodo']
    .map(name => source.match(new RegExp(`^  (?:async )?function ${name}\\([\\s\\S]*?^  }$`, 'm'))[0]);
  const oldDate = '2026-12-06';
  const newDate = '2026-12-07';
  const deleted = { id: 'target', date: oldDate };
  const stay = { id: 'stay', date: oldDate };
  const readonly = { id: 'readonly', date: newDate, readonly: true };
  const latest = { ...deleted, date: newDate, memo: '최신 메모' };
  const state = { userId: 'me', selectedDateKey: newDate, store: { [oldDate]: [deleted, stay], [newDate]: [readonly] } };
  const read = deferred();
  const writes = [deferred(), deferred()];
  const requested = [];
  const followups = [];
  const alerts = [];
  const deletions = createCalendarDeletionQueue({ onChange() {} });
  state.group = { markBackupNeeded: () => followups.push('needed') };
  const { reloadStoreForMode, deleteTodo } = runInNewContext(
    `let storeRevision = 0;\n${methods.join('\n')}\n({ reloadStoreForMode, deleteTodo });`,
    {
      state,
      deletions,
      pageRoot: { isConnected: true },
      fetchUserTodos: () => read.promise,
      isReadonlySharedPersonalDetail: (todo) => todo.readonly,
      deleteTodoById: (id) => { requested.push(id); return writes[requested.length - 1].promise; },
      refreshGroupBackupNeeded: ({ keepConfirmed }) => followups.push(keepConfirmed),
      scheduleCalendarWidgetRefresh: () => followups.push('widget'),
      alert: (message) => alerts.push(message),
    },
  );

  assert.equal(deleteTodo(readonly.id, newDate), false);
  assert.equal(deleteTodo(deleted.id, oldDate), true);
  assert.deepEqual(deletions.visibleStore(state.store), { [oldDate]: [stay], [newDate]: [readonly] });
  assert.deepEqual(state.store[oldDate], [deleted, stay]);
  assert.deepEqual(followups, []);
  state.store = { [oldDate]: [stay], [newDate]: [readonly, latest] };
  const lateRead = reloadStoreForMode(() => true);

  writes[0].reject(new Error('삭제 실패'));
  await flushMicrotasks();
  assert.equal(deletions.visibleStore(state.store)[newDate][1], latest);
  assert.equal(alerts.length, 1);
  assert.deepEqual(followups, []);

  assert.equal(deleteTodo(deleted.id, oldDate), true);
  assert.deepEqual(requested, [deleted.id, deleted.id]);
  writes[1].resolve();
  await flushMicrotasks();
  read.resolve({ [oldDate]: [stay], [newDate]: [readonly, latest] });
  await lateRead;
  assert.deepEqual([...state.store[newDate]], [readonly]);
  assert.deepEqual(state.store[oldDate], [stay]);
  assert.deepEqual(followups, ['needed', true, 'widget']);
});

test('세 캘린더의 최초·이전·다음·그룹 적용 로딩 경로와 단순 설정 열기를 구분한다', async () => {
  const [study, work, event, groups] = await Promise.all([
    readFile('assets/js/modules/study-calendar.js', 'utf8'),
    readFile('assets/js/modules/work-calendar.js', 'utf8'),
    readFile('assets/js/modules/event-calendar.js', 'utf8'),
    readFile('assets/js/modules/calendar-groups.js', 'utf8'),
  ]);

  for (const [type, source] of Object.entries({ study, work, event })) {
    assert.match(
      source,
      new RegExp(`getElementById\\('${type}CalendarLoadingRegion'\\)`),
    );
    assert.match(source, /createCalendarLoadingController\(\{ root: loadingRegion \}\)/);
    assert.match(source, new RegExp(`key: '${type}:initial-load'`));
    assert.match(source, /void monthSwipe\.navigate\(-1\)/);
    assert.match(source, /void monthSwipe\.navigate\(1\)/);
    assert.match(source, /await state\.group\?\.refresh\?\.\(\{ reason: 'month-navigation' \}\)/);
    assert.match(source, /runCalendarLoad: loadingController\?\.runLatest/);
  }

  assert.match(groups, /refreshCalendar\(\{ reason: 'group-selection' \}\)/);
  assert.match(groups, /refreshCalendar\(\{ reason: 'group-backup' \}\)/);
  assert.match(groups, /loadId === state\.groupLoadId/);
  assert.match(groups, /selectedGroup\?\.id === state\.selectedGroup\?\.id/);
  const panelOpenHandler = groups.match(
    /function setGroupPanelOpen\(isOpen\) \{[\s\S]*?\n  \}\n\n  toggleButton/,
  )?.[0];
  assert.ok(panelOpenHandler);
  assert.match(
    panelOpenHandler,
    /window\.requestAnimationFrame\(\(\) => \{\s*dialog\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.doesNotMatch(panelOpenHandler, /select\?\.focus/);
  const openHandler = groups.match(
    /toggleButton\?\.addEventListener\('click',[\s\S]*?\n\s*\}\);/,
  )?.[0];
  assert.ok(openHandler);
  assert.doesNotMatch(openHandler, /refreshCalendar|loadGroupEvents|runCalendarLoad/);
});

test('페이지별 테마 이미지를 프리로드하고 루트와 www 배포본이 일치한다', async () => {
  const [studyHtml, workHtml, eventHtml, fileList] = await Promise.all([
    readFile('calendar-study.html', 'utf8'),
    readFile('calendar-work.html', 'utf8'),
    readFile('calendar-event.html', 'utf8'),
    readFile('file-list.txt', 'utf8'),
  ]);

  for (const [type, html] of Object.entries({
    study: studyHtml,
    work: workHtml,
    event: eventHtml,
  })) {
    assert.match(
      html,
      new RegExp(
        `rel="preload"\\s+as="image"\\s+href="\\./assets/images/calendar/logo-${type}\\.png"`,
        's',
      ),
    );
    assert.doesNotMatch(html, /dancing-cucumber-sprite-sheet/);
    assert.match(html, /assets\/css\/components\/calendar-loading\.css/);
    const toolbarIndex = html.indexOf(`${type}-calendar-toolbar`);
    const regionIndex = html.indexOf(`id="${type}CalendarLoadingRegion"`);
    const gridIndex = html.indexOf(`id="${type}CalendarGrid"`);
    const selectedIndex = html.indexOf(`${type}-calendar-selected`);
    assert.ok(toolbarIndex < regionIndex, '월 이동 툴바는 로딩 영역 밖에 있어야 한다');
    assert.ok(regionIndex < gridIndex, '요일·날짜 그리드는 로딩 영역 안에 있어야 한다');
    assert.ok(gridIndex < selectedIndex, '선택 날짜 영역은 로딩 영역 밖에 있어야 한다');
    assert.match(
      html.slice(regionIndex, selectedIndex),
      /class="calendar-loading-region__grid[^"\n]*"/,
    );
    assert.match(
      html.slice(regionIndex, gridIndex),
      new RegExp(`data-calendar-type="${type}"`),
    );
  }

  const listedPaths = [
    './assets/images/calendar/logo-event.png',
    './assets/images/calendar/logo-study.png',
    './assets/images/calendar/logo-work.png',
    './images/calendar/logo-event.png',
    './images/calendar/logo-study.png',
    './images/calendar/logo-work.png',
    './www/assets/images/calendar/logo-event.png',
    './www/assets/images/calendar/logo-study.png',
    './www/assets/images/calendar/logo-work.png',
    './images/calendar/dancing-cucumber-sprite-sheet.png',
    './www/images/calendar/dancing-cucumber-sprite-sheet.png',
    './assets/css/components/calendar-loading.css',
    './www/assets/css/components/calendar-loading.css',
    './assets/js/modules/calendar-loading.js',
    './www/assets/js/modules/calendar-loading.js',
    './tests/calendar-loading.test.mjs',
  ];
  listedPaths.forEach((path) => {
    assert.equal(
      fileList.split('\n').filter((line) => line === path).length,
      1,
      `${path} must be listed exactly once`,
    );
  });

  for (const rootPath of ROOT_FILES) {
    const [rootFile, appFile] = await Promise.all([
      readFile(rootPath),
      readFile(`www/${rootPath}`),
    ]);
    assert.deepEqual(appFile, rootFile, `${rootPath} must stay mirrored`);
  }

  for (const imagePath of Object.values(CALENDAR_LOADING_IMAGE_PATHS)) {
    const [rootImage, appImage] = await Promise.all([
      readFile(imagePath),
      readFile(`www/${imagePath}`),
    ]);
    assert.deepEqual(appImage, rootImage, `${imagePath} must stay mirrored`);
  }
});
