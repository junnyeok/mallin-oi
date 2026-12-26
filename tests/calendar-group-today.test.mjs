import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { appendCalendarDayMemo } from '../assets/js/modules/calendar-day-memo.js';
import { waitForCalendarPaint } from '../assets/js/modules/calendar-loading.js';
const source = readFileSync(new URL('../assets/js/modules/calendar-groups.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from ['"][^'"]+['"];\n/gm, '')
  .replaceAll('export ', '').replaceAll('import.meta.url', JSON.stringify(import.meta.url));
class Element {
  className = ''; children = []; dataset = {}; attributes = {};
  isConnected = true;
  classList = {
    add: value => { this.className += ` ${value}`; },
    contains: value => this.className.split(' ').includes(value),
  };
  style = { setProperty() {} };
  append(...nodes) {
    for (const node of nodes) node.parentElement = this;
    this.children.push(...nodes);
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener() {}
  closest(selector) {
    if (this.classList.contains(selector.slice(1))) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  querySelector(selector) {
    const [required, excluded] = selector.split(':not(');
    const classes = required.slice(1).split('.');
    return all(this, classes[0]).find(element =>
      classes.every(name => element.classList.contains(name)) &&
      (!excluded || !element.classList.contains(excluded.slice(1, -1))),
    ) ?? null;
  }
}
function all(root, cls) { return [root, ...root.children.flatMap(n => all(n, cls))].filter(n => n.className.split(' ').includes(cls)); }
function createBoardFixture({ type = 'study', date = '2026-10-28', selected = '2026-10-29', members = false,
  dateItems, eventsByDate, userId, userNickname, appMode = false, revealTodayOnRender = false } = {}) {
  const frames = [];
  const scrolls = [];
  const document = {
    defaultView: {
      innerHeight: 700,
      scrollY: 40,
      requestAnimationFrame: callback => frames.push(callback),
      scrollTo: options => scrolls.push({ ...options }),
    },
    createElement: () => Object.assign(new Element(), { ownerDocument: document }),
  };
  const context = vm.createContext({ console, URL,
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [2026, 9, 28, 12, 0, 0])); } },
    document,
    appendCalendarDayMemo,
    waitForCalendarPaint,
    isCalendarAppMode: () => appMode,
    normalizeCategoryColor: (color, fallback) => color || fallback,
    appendKoreanHolidayBadge: head => { const badge = new Element(); badge.className = 'holiday-test'; head.append(badge); },
  });
  vm.runInContext(source + '\nglobalThis.render = appendCalendarGroupBoard;', context);
  const root = document.createElement();
  const days = dateItems ?? [
    { dateKey: date, dateNumber: 28, weekday: '수', isCurrentMonth: true },
    { dateKey: '2026-10-29', dateNumber: 29, weekday: '목', isCurrentMonth: true },
  ];
  const state = { calendarType: type, userId, userNickname, selectedGroup: { id: 'group', [`allow_${type}`]: true },
    eventsByDate: eventsByDate ?? (members ? { [date]: [{ userId: 'a', name: '테스트 가', events: [] }, { userId: 'b', name: '테스트 나', events: [] }] } : {}),
    groupLoadId: 1, revealTodayOnRender,
  };
  return {
    root, state, scrolls,
    draw(bounds = { top: 710, height: 20 }) {
      root.children = [];
      context.render(root, days, state, { selectedDateKey: selected });
      for (const label of all(root, 'calendar-group-schedule__date-label')) {
        label.getBoundingClientRect = () => bounds;
      }
    },
    async paint() {
      for (let frame = 0; frame < 2; frame += 1) {
        for (const callback of frames.splice(0)) callback();
      }
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}
function render(options) {
  const fixture = createBoardFixture(options);
  fixture.draw();
  return fixture.root;
}
test('세 그룹 캘린더에서 오늘은 날짜 머리글에만 표시한다', () => {
  for (const type of ['study', 'work', 'event']) {
    const root = render({ type, members: true });
    const heads = all(root, 'calendar-group-schedule__date-head');
    assert.equal(heads[0].attributes['aria-current'], 'date');
    assert.match(heads[0].attributes['aria-label'], /오늘/);
    assert.deepEqual(all(root, 'is-today'), [heads[0]]);
    const cells = all(root, 'calendar-group-schedule__cell');
    assert.ok(cells.every(cell => !cell.attributes['aria-current']));
    assert.equal(all(root, 'is-selected').length, 2);
    assert.equal(all(root, 'holiday-test').length, 2);
  }
});
test('오늘을 선택해도 빈 그룹의 공유 일정 칸에 테두리를 표시하지 않는다', () => {
  const root = render({ selected: '2026-10-28' });
  assert.equal(all(root, 'is-today').length, 1);
  assert.equal(all(root, 'is-selected').length, 0);
});
test('오늘이 없는 달에는 오늘 표시를 붙이지 않는다', () => {
  assert.equal(all(render({ date: '2026-11-28' }), 'is-today').length, 0);
});

test('그룹을 열 때 다시 렌더링된 오늘 날짜를 화면 중앙에 한 번만 표시한다', async () => {
  const dateItems = Array.from({ length: 14 }, (_, index) => ({
    dateKey: `2026-10-${18 + index}`, dateNumber: 18 + index, isCurrentMonth: true,
  }));
  const fixture = createBoardFixture({ appMode: true, dateItems, revealTodayOnRender: true });
  fixture.draw();
  assert.equal(fixture.state.revealTodayOnRender, false);
  assert.deepEqual(fixture.scrolls, []);

  fixture.draw({ top: 410, height: 20 });
  const [today] = all(fixture.root, 'is-today');
  today.querySelector('.calendar-group-schedule__date-label').getBoundingClientRect =
    () => ({ top: 755, height: 20 });
  await fixture.paint();
  assert.deepEqual(fixture.scrolls, [{ top: 455, behavior: 'auto' }]);

  fixture.draw();
  await fixture.paint();
  assert.deepEqual(fixture.scrolls, [{ top: 455, behavior: 'auto' }]);
});

test('오늘 날짜가 보이더라도 중앙에 없으면 화면 중앙으로 이동한다', async () => {
  const fixture = createBoardFixture({ appMode: true, revealTodayOnRender: true });
  fixture.draw({ top: 500, height: 20 });
  await fixture.paint();
  assert.deepEqual(fixture.scrolls, [{ top: 200, behavior: 'auto' }]);
});

test('이미 중앙에 있는 날짜와 이전 달 영역의 오늘은 자동 스크롤하지 않는다', async () => {
  const centered = createBoardFixture({ appMode: true, revealTodayOnRender: true });
  centered.draw({ top: 340, height: 20 });
  await centered.paint();
  assert.deepEqual(centered.scrolls, []);
  assert.equal(centered.state.revealTodayOnRender, false);

  const otherMonth = createBoardFixture({ revealTodayOnRender: true, dateItems: [
    { dateKey: '2026-10-28', dateNumber: 28, weekday: '수', isCurrentMonth: false },
  ] });
  otherMonth.draw();
  await otherMonth.paint();
  assert.deepEqual(otherMonth.scrolls, []);
});

test('분리된 월 미리보기는 오늘 스크롤을 소비하지 않으며 오래된 진입은 무시한다', async () => {
  const preview = createBoardFixture({ revealTodayOnRender: true });
  preview.root.isConnected = false;
  preview.draw();
  await preview.paint();
  assert.equal(preview.state.revealTodayOnRender, true);
  assert.deepEqual(preview.scrolls, []);

  const detached = createBoardFixture({ revealTodayOnRender: true });
  detached.draw();
  detached.root.isConnected = false;
  await detached.paint();
  assert.deepEqual(detached.scrolls, []);

  const replaced = createBoardFixture({ revealTodayOnRender: true });
  replaced.draw();
  replaced.state.groupLoadId += 1;
  await replaced.paint();
  assert.deepEqual(replaced.scrolls, []);
});

test('앱과 웹에서 이벤트 공유 행을 먼저 표시하고 자기개발·업무는 내 행을 먼저 표시한다', () => {
  const sharedEvent = { title: '같이 하는 일정', shared_group_id: 'group', shared_origin_todo_id: 'shared' };
  const eventsByDate = {
    '2026-10-28': [
      { userId: 'other', name: '다순이', events: [sharedEvent] },
      { userId: 'own', name: '말오닷', events: [sharedEvent, { title: '내 일정' }] },
      { userId: 'last', name: '하늘', events: [] },
    ],
  };
  for (const type of ['study', 'work', 'event']) {
    const expectedNames = type === 'event' ? ['우리', '말', '다', '하'] : ['말', '우리', '다', '하'];
    const expectedBadges = type === 'event' ? ['같이 하는 일정', '내 일정'] : ['내 일정', '같이 하는 일정'];
    for (const appMode of [true, false]) {
      const root = render({ type, appMode, userId: 'own', eventsByDate });
      assert.deepEqual(all(root, 'calendar-group-schedule__name').map(name => name.textContent), expectedNames);
      assert.deepEqual(all(root, 'calendar-group-schedule__badge').map(badge => badge.textContent), expectedBadges);
    }
  }
});

test('이벤트에서 내 일정이 없는 주에도 내 행을 유지하고 공유 일정이 있는 주만 우리를 먼저 보여준다', () => {
  const dateItems = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, index + 1));
    return { dateKey: date.toISOString().slice(0, 10), dateNumber: date.getUTCDate(), isCurrentMonth: true };
  });
  const root = render({
    type: 'event', appMode: true, userId: 'own', userNickname: '말오닷', dateItems,
    eventsByDate: {
      '2026-11-01': [{ userId: 'other', name: '다순이', events: [] }],
      '2026-11-08': [{ userId: 'other', name: '다순이', events: [{ title: '모임', shared_group_id: 'group' }] }],
    },
  });
  const weeks = all(root, 'calendar-group-schedule__week');
  const names = weeks.map(week => all(week, 'calendar-group-schedule__name').map(name => name.textContent));
  assert.deepEqual(names, [['말', '다'], ['우리', '말', '다']]);
});

test('그룹 월간 달력은 날짜와 행별 일정이 한 건일 때만 메모를 일정 아래 표시한다', () => {
  const sharedEvent = {
    title: '우리 일정', memo: '공유 일정 메모',
    shared_group_id: 'group', shared_origin_todo_id: 'shared',
  };
  const root = render({
    type: 'event', userId: 'own', eventsByDate: {
      '2026-10-28': [
        { userId: 'own', name: '말오닷', events: [sharedEvent, { title: '내 일정', memo: '내 일정 메모' }] },
        { userId: 'other', name: '다순이', events: [sharedEvent, { title: '일정1', memo: '숨길 메모' }, { title: '일정2' }] },
      ],
    },
  });

  const rows = all(root, 'calendar-group-schedule__row');
  const cells = rows.map(row => all(row, 'calendar-group-schedule__cell')[0]);
  assert.deepEqual(cells.map(cell => cell.children.map(child => child.textContent)), [
    ['우리 일정', '공유 일정 메모'], ['내 일정', '내 일정 메모'], ['일정1', '일정2'],
  ]);
  assert.deepEqual(all(root, 'calendar-day-memo').map(memo => memo.textContent), ['공유 일정 메모', '내 일정 메모']);
});
