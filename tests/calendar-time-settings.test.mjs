import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  clampCalendarEndDateTime,
  formatCalendarTimeLabel,
  isOvernightTimeRange,
  joinLocalDateTimeValue,
  normalizeCalendarTime,
  resolveWorkCalendarTimeRange,
  splitLocalDateTimeValue,
} from '../assets/js/modules/calendar-time.js';
import {
  enableCalendarMonthSwipe,
  getCalendarMonthSwipeAxis,
  getCalendarMonthSwipeOffset,
  scheduleCalendarSelectionScroll,
} from '../assets/js/modules/calendar-selection-scroll.js';
import { createCalendarDeletionQueue } from '../assets/js/modules/calendar-deletion.js';
import { getKoreanPublicHoliday } from '../assets/js/modules/calendar-holidays.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(rootDir, relativePath), 'utf8');

test('대한민국 공휴일과 음력 명절 및 대체공휴일을 계산한다', () => {
  const expected2026 = new Map([
    ['2026-01-01', '신정'],
    ['2026-02-16', '설날 연휴'],
    ['2026-02-17', '설날'],
    ['2026-02-18', '설날 연휴'],
    ['2026-03-01', '삼일절'],
    ['2026-03-02', '삼일절 대체공휴일'],
    ['2026-05-01', '노동절'],
    ['2026-05-05', '어린이날'],
    ['2026-05-24', '부처님오신날'],
    ['2026-05-25', '부처님오신날 대체공휴일'],
    ['2026-06-03', '지방선거'],
    ['2026-06-06', '현충일'],
    ['2026-07-17', '제헌절'],
    ['2026-08-15', '광복절'],
    ['2026-08-17', '광복절 대체공휴일'],
    ['2026-09-24', '추석 연휴'],
    ['2026-09-25', '추석'],
    ['2026-09-26', '추석 연휴'],
    ['2026-10-03', '개천절'],
    ['2026-10-05', '개천절 대체공휴일'],
    ['2026-10-09', '한글날'],
    ['2026-12-25', '성탄절'],
  ]);

  expected2026.forEach((name, dateKey) => {
    assert.equal(getKoreanPublicHoliday(dateKey)?.name, name, dateKey);
  });
  assert.equal(getKoreanPublicHoliday('2026-09-10'), null);

  assert.equal(getKoreanPublicHoliday('2027-02-09')?.name, '설날 대체공휴일');
  assert.equal(getKoreanPublicHoliday('2027-05-03')?.name, '노동절 대체공휴일');
  assert.equal(getKoreanPublicHoliday('2027-07-19')?.name, '제헌절 대체공휴일');
  assert.equal(getKoreanPublicHoliday('2027-12-27')?.name, '성탄절 대체공휴일');

  for (const calendarFile of [
    'assets/js/modules/study-calendar.js',
    'assets/js/modules/work-calendar.js',
    'assets/js/modules/event-calendar.js',
  ]) {
    const source = read(calendarFile);
    assert.match(source, /appendKoreanHolidayBadge/);
  }

  const groupSource = read('assets/js/modules/calendar-groups.js');
  const workSource = read('assets/js/modules/work-calendar.js');
  const sharedCss = read('assets/css/components/calendar-holidays.css');
  for (const kind of ['study', 'work', 'event', 'groups']) {
    assert.match(read(`assets/css/main/calendar-${kind}-main.css`), /@import url\('\.\.\/components\/calendar-holidays\.css'\)/);
  }
  assert.match(groupSource, /calendar-group-schedule__date-label/);
  assert.match(groupSource, /appendKoreanHolidayBadge\(head, item\?\.dateKey\)/);
  assert.match(
    workSource,
    /appendTypeBadges\(dayButton, todos, categories\);\s*appendKoreanHolidayBadge\(dayButton, cell\.dateKey\);/,
  );
  assert.match(sharedCss, /\.calendar-holiday-badge/);
  assert.match(sharedCss, /color:\s*var\(--calendar-holiday-text\)/);
});

test('시간 값은 브라우저 로케일이나 Date 파싱 없이 분 단위 문자열로 정규화한다', () => {
  assert.equal(normalizeCalendarTime('09:05:30'), '09:05');
  assert.equal(normalizeCalendarTime('24:00'), '');
  assert.equal(formatCalendarTimeLabel('00:00'), '오전 12:00');
  assert.deepEqual(splitLocalDateTimeValue('2026-07-30T22:15'), {
    date: '2026-07-30',
    time: '22:15',
  });
  assert.equal(joinLocalDateTimeValue('2026-07-30', ''), '2026-07-30');
  assert.equal(joinLocalDateTimeValue('2026-07-30', '06:30'), '2026-07-30T06:30');
  assert.deepEqual(
    splitLocalDateTimeValue('2026-07-30', {
      date: '2026-07-29',
      time: '06:30',
    }),
    {
      date: '2026-07-30',
      time: '',
    },
  );
});

test('시작 일시가 종료 일시를 넘으면 종료 일시를 시작값으로 자동 보정한다', () => {
  assert.deepEqual(
    clampCalendarEndDateTime({
      startDate: '2026-08-23',
      startTime: '19:30',
      endDate: '2026-08-22',
      endTime: '',
    }),
    { date: '2026-08-23', time: '19:30', adjusted: true },
  );
  assert.deepEqual(
    clampCalendarEndDateTime({
      startDate: '2026-08-23',
      startTime: '19:30',
      endDate: '2026-08-23',
      endTime: '18:00',
    }),
    { date: '2026-08-23', time: '19:30', adjusted: true },
  );
  assert.deepEqual(
    clampCalendarEndDateTime({
      startDate: '2026-08-23',
      startTime: '19:30',
      endDate: '2026-08-24',
      endTime: '06:00',
    }),
    { date: '2026-08-24', time: '06:00', adjusted: false },
  );
  assert.deepEqual(
    clampCalendarEndDateTime({
      startDate: '2026-08-23',
      startTime: '19:30',
      endDate: '2026-08-23',
      endTime: '',
    }),
    { date: '2026-08-23', time: '', adjusted: false },
  );

  const studySource = read('assets/js/modules/study-calendar.js');
  const workSource = read('assets/js/modules/work-calendar.js');
  const eventSource = read('assets/js/modules/event-calendar.js');
  assert.match(studySource, /function syncStudyEndToStart/);
  assert.match(eventSource, /function syncEventEndToStart/);
  assert.match(eventSource, /function syncEventFormEndToStart/);
  for (const source of [studySource, eventSource]) {
    assert.match(source, /clampCalendarEndDateTime/);
  }
  assert.doesNotMatch(workSource, /clampCalendarEndDateTime/);
});

test('업무 야간 범위는 종료가 시작보다 이르면 익일 종료로 해석한다', () => {
  assert.equal(isOvernightTimeRange('22:00', '06:00'), true);
  assert.equal(isOvernightTimeRange('09:00', '18:00'), false);
  assert.equal(isOvernightTimeRange('', '06:00'), false);
});

test('업무 일정별 시간이 있으면 카테고리 기본 시간보다 우선한다', () => {
  const category = { start_time: '09:00:00', end_time: '18:00:00' };

  assert.deepEqual(resolveWorkCalendarTimeRange({
    todo: { has_time_override: false },
    category,
  }), {
    startTime: '09:00',
    endTime: '18:00',
    endsNextDay: false,
    hasTimeOverride: false,
  });
  assert.deepEqual(resolveWorkCalendarTimeRange({
    todo: {
      has_time_override: true,
      start_time: '22:00:00',
      end_time: '06:00:00',
    },
    category,
  }), {
    startTime: '22:00',
    endTime: '06:00',
    endsNextDay: true,
    hasTimeOverride: true,
  });
  assert.deepEqual(resolveWorkCalendarTimeRange({
    todo: { has_time_override: true, start_time: null, end_time: null },
    category,
  }), {
    startTime: '',
    endTime: '',
    endsNextDay: false,
    hasTimeOverride: true,
  });
  assert.deepEqual(resolveWorkCalendarTimeRange({
    todo: {
      has_time_override: true,
      start_time: '09:00:00',
      end_time: '18:00:00',
      ends_next_day: true,
    },
    category,
  }), {
    startTime: '09:00',
    endTime: '18:00',
    endsNextDay: true,
    hasTimeOverride: true,
  });
});

test('업무 일정 추가·수정·삭제는 같은 날짜의 다른 일정을 유지한다', () => {
  const workSource = read('assets/js/modules/work-calendar.js');
  const addBody = workSource.match(/async function addTodo\([\s\S]*?\n  \}(?=\n\n)/)?.[0];
  const editBody = workSource.match(
    /async function saveTodoEdit\([\s\S]*?\n  \}\n\n  function openTodoDetail/,
  )?.[0];
  const deleteBody = workSource.match(/function deleteTodo\([\s\S]*?\n  \}/)?.[0];
  const insertBody = workSource.match(/async function insertTodo\([\s\S]*?\n\}(?=\n\n)/)?.[0];

  assert.match(addBody, /const category = getCachedCategory\(categoryId\)/);
  assert.match(addBody, /await insertTodo\(/);
  assert.match(addBody, /storeSavedTodo\(nextTodo\)/);
  assert.doesNotMatch(addBody, /reloadStoreForMode|refreshCategories|has a work todo/);
  assert.match(insertBody, /\.insert\([\s\S]*?category_id: category\.id/);
  assert.doesNotMatch(insertBody, /fetchCategory|fetchUser/);
  assert.match(editBody, /await updateTodo\(payload\)/);
  assert.match(workSource, /rpc\('update_work_calendar_todo', \{\s*p_todo_id: todoId,/);
  assert.doesNotMatch(editBody, /reloadStoreForMode|p_overwrite|confirm\(/);
  assert.match(deleteBody, /return deletions\.start\(target, \{[\s\S]*?request: \(\) => deleteTodoById\(todoId\),[\s\S]*?commit: \(\) => \{\s*removeStoredTodo\(todoId, dateKey\)/);
});

test('업무 일정 삭제는 응답 전에 한 건만 숨기고 실패 시 그대로 되돌린다', async () => {
  const workSource = read('assets/js/modules/work-calendar.js');
  const helpers = workSource.match(
    /let storeRevision = 0;[\s\S]*?(?=\n  function refreshGroupBackupNeeded)/,
  )?.[0];
  const deleteBody = workSource.match(/function deleteTodo\([\s\S]*?\n  \}/)?.[0];
  const date = '2026-12-04';
  const todo = { id: 'day', date };
  const sibling = { id: 'night', date };
  const rows = [todo, sibling];
  const effects = [];
  const pendingDeletes = [];
  const state = {
    store: { [date]: rows },
    group: { markBackupNeeded: () => effects.push('backup') },
  };
  const visibleIds = () => Array.from(
    deletions.visibleStore(state.store)[date] || [],
    (item) => item.id,
  );
  const deletions = createCalendarDeletionQueue({
    onChange: () => effects.push(['render', visibleIds()]),
  });
  const deleteTodo = vm.runInNewContext(`${helpers}\n${deleteBody}\ndeleteTodo`, {
    pageRoot: { isConnected: true },
    state,
    deletions,
    deleteTodoById: (id) => new Promise((resolve, reject) => {
      pendingDeletes.push({ id, resolve, reject });
    }),
    isReadonlySharedPersonalDetail: () => false,
    refreshGroupBackupNeeded: () => effects.push('compare backup'),
    scheduleCalendarWidgetRefresh: () => effects.push('widget'),
    alert: () => effects.push('error'),
  });

  assert.equal(deleteTodo(todo.id, date), true);
  assert.equal(deleteTodo(todo.id, date), false);
  assert.deepEqual(visibleIds(), [sibling.id]);
  assert.equal(state.store[date], rows);
  assert.deepEqual(effects, [['render', [sibling.id]]]);

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(pendingDeletes.map(({ id }) => id), [todo.id]);
  pendingDeletes[0].reject(new Error('delete failed'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(visibleIds(), [todo.id, sibling.id]);
  assert.equal(state.store[date], rows);
  assert.deepEqual(effects.slice(1), [['render', [todo.id, sibling.id]], 'error']);

  assert.equal(deleteTodo(todo.id, date), true);
  await new Promise((resolve) => setImmediate(resolve));
  pendingDeletes[1].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(Array.from(state.store[date]), [sibling]);
  assert.deepEqual(visibleIds(), [sibling.id]);
  assert.ok(effects.includes('backup') && effects.includes('widget'));
});

test('업무 일정 이동은 저장 응답 직후 표시하고 대기 중인 과거 조회로 되돌아가지 않는다', async () => {
  const workSource = read('assets/js/modules/work-calendar.js');
  const helpers = workSource.match(
    /let storeRevision = 0;[\s\S]*?(?=\n  function refreshGroupBackupNeeded)/,
  )?.[0];
  const editBody = workSource.match(
    /async function saveTodoEdit\([\s\S]*?\n  \}(?=\n\n  function openTodoDetail)/,
  )?.[0];
  const startDate = '2026-12-04';
  const endDate = '2026-12-06';
  const todo = { id: 'moving', date: startDate, createdAt: '2026-12-01' };
  const sibling = { id: 'sibling', date: startDate, createdAt: '2026-12-02' };
  const dateConflict = { id: 'existing', date: endDate, createdAt: '2026-12-10' };
  const originalStore = {
    [startDate]: [todo, sibling],
    [endDate]: [dateConflict],
  };
  let backups = 0;
  const state = {
    store: { ...originalStore },
    group: { markBackupNeeded: () => { backups += 1; } },
  };
  const pendingReads = [];
  let resolveSave;
  let rejectSave;
  const { saveTodoEdit, reloadStoreForMode } = vm.runInNewContext(
    `${helpers}\n${editBody}\n({ saveTodoEdit, reloadStoreForMode })`,
    {
      state,
      deletions: { has: () => false },
      pageRoot: { isConnected: true },
      fetchUserTodos: () => new Promise((resolve) => pendingReads.push(resolve)),
      updateTodo: () => new Promise((resolve, reject) => {
        resolveSave = resolve;
        rejectSave = reject;
      }),
      getFallbackCategory: () => null,
      isReadonlySharedPersonalDetail: () => false,
      isValidDateKey: () => true,
      validateWorkCategoryTimes: (startTime, endTime, endsNextDay) =>
        ({ startTime, endTime, endsNextDay }),
      createHandledCalendarError: (message) => new Error(message),
      alert() {},
      renderAll() {},
      refreshGroupBackupNeeded() {},
    },
  );
  const values = {
    category: { id: 'night', name: '야간', slug: 'night' },
    dateKey: endDate,
    memo: '인수인계',
    startTime: '22:00',
    endTime: '06:00',
    endsNextDay: true,
  };
  const refresh = reloadStoreForMode();
  const save = saveTodoEdit(todo, values);

  assert.deepEqual(state.store, originalStore, '저장에 성공하기 전에는 이전 일정을 표시한다');
  resolveSave();
  await save;
  assert.deepEqual(Array.from(state.store[startDate], (item) => item.id), [sibling.id]);
  assert.deepEqual(Array.from(state.store[endDate], (item) => item.id), [todo.id, dateConflict.id]);
  assert.equal(state.store[endDate][0].memo, values.memo);
  assert.equal(state.store[endDate][0].endsNextDay, true);
  assert.equal(backups, 1);
  assert.equal(pendingReads.length, 1, '업무 일정 편집이 새 조회를 요청하면 안 된다');

  const savedStore = state.store;
  pendingReads[0](originalStore);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.store, savedStore);
  assert.equal(pendingReads.length, 2);
  pendingReads[1](savedStore);
  await refresh;

  const failedEdit = saveTodoEdit(state.store[endDate][0], { ...values, memo: '실패한 수정' });
  rejectSave(new Error('update failed'));
  await assert.rejects(failedEdit, /Work calendar save failed/);
  assert.equal(state.store[endDate][0].memo, values.memo);
  assert.equal(backups, 1);
});

test('반복근무는 패턴 날짜의 여러 일정과 빈 날을 모두 유지한다', () => {
  const workSource = read('assets/js/modules/work-calendar.js');
  const workPage = read('calendar-work.html');
  const repeatBody = workSource.match(
    /function buildWorkRepeatRows\([\s\S]*?\n\}(?=\n\n)/,
  )?.[0];

  const buildWorkRepeatRows = vm.runInNewContext(`${repeatBody}\nbuildWorkRepeatRows`, {
    getDateKeysBetween(start, end) {
      const days = [];
      for (const date = new Date(start); date <= new Date(end); date.setUTCDate(date.getUTCDate() + 1)) {
        days.push(date.toISOString().slice(0, 10));
      }
      return days;
    },
    getCategoryByTodo: (todo, categories) =>
      categories.find((category) => category.id === todo.categoryId),
    resolveWorkCalendarTimeRange,
  });
  const rows = buildWorkRepeatRows({
    store: {
      '2026-12-01': [
        { categoryId: 'day', type: 'workday', memo: '인수인계' },
        { categoryId: 'night', type: 'night', memo: '야간근무' },
      ],
    },
    categories: [
      { id: 'day', name: '주간', start_time: '09:00', end_time: '18:00' },
      { id: 'night', name: '야간', start_time: '22:00', end_time: '06:00' },
    ],
    patternStartKey: '2026-12-01',
    patternEndKey: '2026-12-02',
    repeatStartKey: '2026-12-03',
    repeatUntilKey: '2026-12-06',
  });
  assert.deepEqual(
    Array.from(rows, ({ work_date, work_text, memo, start_time, end_time, ends_next_day }) =>
      [work_date, work_text, memo, start_time, end_time, ends_next_day],
    ),
    [
      ['2026-12-03', '주간', '인수인계', '09:00', '18:00', false],
      ['2026-12-03', '야간', '야간근무', '22:00', '06:00', true],
      ['2026-12-05', '주간', '인수인계', '09:00', '18:00', false],
      ['2026-12-05', '야간', '야간근무', '22:00', '06:00', true],
    ],
  );
  assert.match(workPage, /<input id="workRepeatOverwrite" type="checkbox"\s*\/>/);
  assert.match(workSource, /overwrite: repeatOverwriteInput\?\.checked === true/);
  assert.match(workSource, /rpc\('apply_work_calendar_repeat', \{[^}]+p_overwrite: overwrite,/);
});

test('업무 일정 조회가 첫 페이지 이후의 같은 날짜 일정도 포함한다', async () => {
  const workSource = read('assets/js/modules/work-calendar.js');
  const fetchBody = workSource.match(/async function fetchUserTodos\([\s\S]*?\n\}/)?.[0];
  const queries = [];
  const workDate = '2026-12-04';
  const rows = Array.from({ length: 1002 }, (_, id) => ({ id, work_date: workDate }));
  const fetchUserTodos = vm.runInNewContext(`${fetchBody}\nfetchUserTodos`, {
    TABLE_NAME: 'work_calendar_todos',
    groupTodosByDate: (items) => ({ [workDate]: Array.from(items) }),
    supabase: {
      from(table) {
        assert.equal(table, 'work_calendar_todos');
        const filters = [];
        const orders = [];
        return {
          select() { return this; },
          eq(...args) { filters.push(['eq', ...args]); return this; },
          gte(...args) { filters.push(['gte', ...args]); return this; },
          lte(...args) { filters.push(['lte', ...args]); return this; },
          order(field) { orders.push(field); return this; },
          range(start, end) {
            queries.push({ filters, orders, start, end });
            return Promise.resolve({ data: rows.slice(start, end + 1) });
          },
        };
      },
    },
  });

  const data = await fetchUserTodos('member', {
    startKey: '2026-12-01',
    endKey: '2026-12-31',
  });
  assert.deepEqual(data[workDate], rows);
  assert.deepEqual(queries.map(({ start, end }) => [start, end]), [[0, 999], [1000, 1999]]);
  for (const { filters, orders } of queries) {
    assert.deepEqual(filters, [
      ['eq', 'user_id', 'member'],
      ['gte', 'work_date', '2026-12-01'],
      ['lte', 'work_date', '2026-12-31'],
    ]);
    assert.deepEqual(orders, ['work_date', 'created_at', 'id']);
  }
});

test('캘린더 확인창은 키보드와 페이지 이탈을 처리한다', () => {
  const sheetSource = read('assets/js/modules/calendar-entry-sheet.js');

  assert.match(sheetSource, /export function openCalendarConfirmation/);
  assert.match(sheetSource, /setAttribute\('role', 'dialog'\)/);
  assert.match(sheetSource, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(sheetSource, /event\.key === 'Escape'/);
  assert.match(sheetSource, /event\.key !== 'Tab'/);
  assert.match(sheetSource, /mallin:before-pjax-swap/);
  assert.match(sheetSource, /pagehide/);
  assert.match(
    sheetSource,
    /requestAnimationFrame\(\(\) => cancelButton\.focus/,
  );
});

test('자기개발 생성·조회·수정은 nullable 시작/종료 필드를 모두 전달한다', () => {
  const source = read('assets/js/modules/study-calendar.js');
  assert.match(source, /todo_time,\s*todo_end_date,\s*todo_end_time/s);
  assert.match(source, /todo_time:\s*normalizeCalendarTime\(todoTime\)\s*\|\|\s*null/);
  assert.match(source, /p_todo_time:/);
  assert.match(source, /p_todo_end_date:/);
  assert.match(source, /p_todo_end_time:/);
  assert.doesNotMatch(source, /requireStartTime/);
  assert.match(source, /allowEmptyTime:\s*true/);
  assert.match(
    source,
    /todoEndDate:\s*nextEnd\.time\s*\?\s*nextEnd\.date\s*:\s*null/,
  );
  assert.match(source, /type:\s*'calendar-datetime'/);
  assert.doesNotMatch(source, /new Date\([^\n]*studyStart/);
});

test('이벤트 생성·수정은 빈 시작시간을 null로 전달하고 00:00을 만들지 않는다', () => {
  const source = read('assets/js/modules/event-calendar.js');
  assert.doesNotMatch(source, /normalizeRequiredCalendarTime/);
  assert.match(
    source,
    /p_event_time:\s*normalizeEventTime\(eventTime\)\s*\|\|\s*null/,
  );
  assert.match(source, /allowEmptyTime:\s*true/);
  assert.match(source, /timePlaceholder:\s*'시작시간 지정'/);
  assert.match(source, /timePlaceholder:\s*'종료시간 지정'/);
  assert.doesNotMatch(source, /setTimeInputValue\(timeInput,\s*'00:00'\)/);
});

test('시작·종료 행은 한 줄 공통 컨트롤을 사용하고 시간 해제는 선택창 안에만 둔다', () => {
  const sheetSource = read('assets/js/modules/calendar-entry-sheet.js');
  const studySource = read('assets/js/modules/study-calendar.js');
  const eventSource = read('assets/js/modules/event-calendar.js');
  const css = read('assets/css/components/calendar-entry-sheet.css');

  assert.match(sheetSource, /clearLabel:\s*`\$\{field\.label\}시간 해제`/);
  assert.match(
    studySource,
    /value:\s*joinLocalDateTimeValue\(endDate \|\| startDate, endTime\)/,
  );
  assert.match(
    eventSource,
    /value:\s*joinLocalDateTimeValue\(endDate, endTime\)/,
  );
  assert.doesNotMatch(studySource, /optionalLabel:\s*'종료시간 지정'/);
  assert.doesNotMatch(eventSource, /optionalLabel:\s*'종료시간 지정'/);
  assert.match(
    css,
    /\.calendar-entry-sheet__datetime,\s*\.calendar-entry-sheet__time\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(104px,\s*0\.82fr\)/s,
  );
  assert.match(
    css,
    /@media \(max-width:\s*767px\)[\s\S]*?\.calendar-entry-sheet__field\s*\{[^}]*grid-template-columns:\s*52px\s+minmax\(0,\s*1fr\)/s,
  );
  assert.doesNotMatch(
    css,
    /@media \(max-width:\s*767px\)[\s\S]*?\.calendar-entry-sheet__datetime\s*\{[^}]*grid-template-columns:\s*1fr/s,
  );
  assert.match(
    css,
    /\.calendar-entry-sheet__textarea-field\s*\{[^}]*padding-top:\s*var\(--space-12\)/s,
  );
});

test('업무 시간은 새 일정과 개별 수정 일정에 스냅샷으로 저장한다', () => {
  const source = read('assets/js/modules/work-calendar.js');
  assert.match(source, /start_time:\s*times\.startTime\s*\|\|\s*null/);
  assert.match(source, /end_time:\s*times\.endTime\s*\|\|\s*null/);
  assert.match(source, /ends_next_day:\s*times\.endsNextDay/);
  assert.match(source, /isOvernightTimeRange\(start, end\)/);
  assert.match(source, /start_time:\s*times\.startTime\s*\|\|\s*null/);
  assert.match(source, /end_time:\s*times\.endTime\s*\|\|\s*null/);
  assert.match(source, /has_time_override:\s*true/);
  assert.match(source, /p_start_time:/);
  assert.match(source, /p_end_time:/);
  assert.match(source, /p_ends_next_day:\s*times\.endsNextDay/);
  assert.match(source, /key:\s*'workEndsNextDay'[\s\S]*?type:\s*'hidden'/);
  assert.match(source, /key:\s*'workStart'[\s\S]*?type:\s*'calendar-time'/);
  assert.match(source, /key:\s*'workEnd'[\s\S]*?type:\s*'calendar-time'[\s\S]*?allowNextDay:\s*true/);
  assert.match(source, /showNextDayMarker:\s*true/);
  assert.match(
    read('assets/js/modules/calendar-entry-sheet.js'),
    /calendar-entry-sheet__time-next-day[\s\S]*?textContent = '익\)'/,
  );
  assert.match(
    source,
    /field\.key === 'workEnd'\)[\s\S]*?updateNextDayMarker\?\.\(\)/,
  );
  assert.match(
    read('assets/css/components/calendar-entry-sheet.css'),
    /\.calendar-entry-sheet__time-next-day\s*\{[^}]*margin-inline-end:\s*calc\(-1 \* var\(--space-24\)\)[^}]*pointer-events:\s*none[^}]*white-space:\s*nowrap/s,
  );
  assert.match(
    read('assets/css/components/calendar-entry-sheet.css'),
    /\.calendar-entry-sheet__time\s*\{[^}]*gap:\s*var\(--space-4\)/s,
  );
  assert.match(
    read('assets/css/components/calendar-entry-sheet.css'),
    /\.calendar-entry-sheet__time > input\s*\{[^}]*width:\s*96px/s,
  );
  assert.doesNotMatch(source, /characterImage:/);
  assert.doesNotMatch(
    read('assets/js/modules/calendar-entry-sheet.js'),
    /calendar-entry-sheet__character|characterImage/,
  );
  assert.doesNotMatch(
    read('assets/css/components/calendar-entry-sheet.css'),
    /calendar-entry-sheet__character/,
  );
});

test('업무 일정 카테고리를 변경하면 편집 중에도 해당 카테고리 시간으로 교체한다', () => {
  const source = read('assets/js/modules/work-calendar.js');
  const fieldsBody = source.match(
    /function getWorkEntryFields\([\s\S]*?\n  }\n\n  function openTodoCreate/,
  )?.[0];

  assert.ok(fieldsBody, '업무 일정 필드 생성 함수 본문을 찾을 수 있어야 한다');
  assert.doesNotMatch(fieldsBody, /useCategoryTimeDefaults/);
  assert.match(
    fieldsBody,
    /onChange:\s*\(nextCategoryId\)[\s\S]*?resolveWorkCalendarTimeRange\(\{ category: nextCategory \}\)[\s\S]*?startField\.input\.value\s*=\s*nextStartTime[\s\S]*?endField\.input\.value\s*=\s*nextEndTime[\s\S]*?setEndsNextDay\(nextEndsNextDay\)/,
  );
});

test('일정·카테고리 저장은 연속 요청을 막고 실패 시 입력 UI를 유지한다', () => {
  const sheetSource = read('assets/js/modules/calendar-entry-sheet.js');
  const studySource = read('assets/js/modules/study-calendar.js');
  const workSource = read('assets/js/modules/work-calendar.js');

  assert.match(
    sheetSource,
    /if \(isSubmitting \|\| submitButton\.disabled\) return;[\s\S]*?setSubmitting\(true\);[\s\S]*?await onSave\?\.\(values\);[\s\S]*?catch \{[\s\S]*?setSubmitting\(false\);/,
  );
  assert.match(sheetSource, /aria-busy/);
  assert.match(sheetSource, /aria-disabled/);
  assert.match(studySource, /if \(state\.isAddingTodo\) throw new Error/);
  assert.match(
    studySource,
    /state\.isAddingTodo = true;[\s\S]*?finally \{\s*state\.isAddingTodo = false;/,
  );
  assert.match(workSource, /if \(isAddingCategory\) return;/);
  // Recheck manual-backup state before releasing the category submission guard.
  assert.match(
    workSource,
    /isAddingCategory = true;[\s\S]*?finally \{\s*refreshGroupBackupNeeded\(\);\s*isAddingCategory = false;\s*if \(submitButton\?\.isConnected\) \{\s*submitButton\.disabled = false;/,
  );
  assert.match(workSource, /if \(saveButton\.disabled\) return;/);
  assert.match(
    workSource,
    /const updatedCategory = await updateCategory\([\s\S]*?state\.categories = state\.categories\.map/,
  );
});

test('날짜 직접 선택은 일정 유무와 관계없이 렌더 후 목록 스크롤을 예약한다', () => {
  const scrollSource = read('assets/js/modules/calendar-selection-scroll.js');
  const sheetCss = read('assets/css/components/calendar-entry-sheet.css');

  assert.match(scrollSource, /requestAnimationFrame[\s\S]*requestAnimationFrame/);
  assert.doesNotMatch(scrollSource, /hasRenderedItems/);
  assert.match(scrollSource, /prefers-reduced-motion:\s*reduce/);
  assert.match(scrollSource, /scrollIntoView/);
  assert.match(
    sheetCss,
    /\.study-calendar-selected,[\s\S]*?\.event-calendar-selected \{[\s\S]*?display:\s*flex;[\s\S]*?justify-content:\s*space-between;/,
  );

  for (const calendarType of ['study', 'work', 'event']) {
    const source = read(`assets/js/modules/${calendarType}-calendar.js`);
    const html = read(`calendar-${calendarType}.html`);
    const selectDateBody = source.match(
      /function selectDate\(dateKey\) \{([\s\S]*?)\n  \}/,
    )?.[1] || '';
    assert.match(selectDateBody, /renderAll\(\)/);
    assert.match(selectDateBody, /scheduleCalendarSelectionScroll/);
    assert.doesNotMatch(selectDateBody, /hasRenderedItems/);

    const selectedStart = html.indexOf(
      `class="${calendarType}-calendar-selected"`,
    );
    const addButton = html.indexOf(`id="${calendarType}EntrySheetOpen"`);
    const formStart = html.indexOf(`id="${calendarType}TodoForm"`);
    assert.ok(selectedStart >= 0);
    assert.ok(addButton > selectedStart && addButton < formStart);
    assert.equal(
      html.match(new RegExp(`id="${calendarType}EntrySheetOpen"`, 'g'))?.length,
      1,
    );
  }
});

test('빈 일정 목록도 선택 날짜 패널로 실제 스크롤한다', () => {
  const previousWindow = globalThis.window;
  const scrollCalls = [];
  let frameCount = 0;

  globalThis.window = {
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame(callback) {
      frameCount += 1;
      callback();
      return frameCount;
    },
  };

  try {
    scheduleCalendarSelectionScroll({
      target: {
        scrollIntoView(options) {
          scrollCalls.push(options);
        },
      },
    });
  } finally {
    globalThis.window = previousWindow;
  }

  assert.equal(frameCount, 2);
  assert.deepEqual(scrollCalls, [{ behavior: 'smooth', block: 'start' }]);
});

test('가로 스와이프만 이전·다음 달 이동으로 판정한다', () => {
  assert.equal(getCalendarMonthSwipeOffset(-80, 8), 1);
  assert.equal(getCalendarMonthSwipeOffset(76, -12), -1);
  assert.equal(getCalendarMonthSwipeOffset(-40, 2), 0);
  assert.equal(getCalendarMonthSwipeOffset(80, 70), 0);
  assert.equal(getCalendarMonthSwipeOffset(Number.NaN, 0), 0);
  assert.equal(getCalendarMonthSwipeAxis(10, 11), 'horizontal');
  assert.equal(getCalendarMonthSwipeAxis(3, 14), 'vertical');
  assert.equal(getCalendarMonthSwipeAxis(3, 4), null);

  const sheetCss = read('assets/css/components/calendar-entry-sheet.css');
  assert.match(
    sheetCss,
    /is-calendar-month-swipe-enabled[\s\S]*touch-action: pan-y pinch-zoom;/,
  );
  assert.match(sheetCss, /is-calendar-month-dragging/);
  assert.match(sheetCss, /is-calendar-month-transitioning/);
  assert.match(sheetCss, /calendar-month-preview/);
  assert.match(
    sheetCss,
    /prefers-reduced-motion: reduce[\s\S]*is-calendar-month-swipe-enabled[\s\S]*transform: none;/,
  );

  for (const calendarType of ['study', 'work', 'event']) {
    const source = read(`assets/js/modules/${calendarType}-calendar.js`);
    assert.match(source, /enableCalendarMonthSwipe/);
    assert.match(
      source,
      new RegExp(`target: monthSwipeTarget,[\\s\\S]*onNavigate: changeMonth`),
    );
    assert.match(source, /createMonthPreview:/);
    assert.match(source, /monthSwipe\.navigate\(-1\)/);
    assert.match(source, /monthSwipe\.navigate\(1\)/);
  }
});

test('달력은 손가락 이동량을 따라가고 버튼도 같은 월 전환 효과를 사용한다', async () => {
  const previousWindow = globalThis.window;
  const listeners = new Map();
  const classes = new Set();
  const navigations = [];
  const previewStyles = [];
  const capturedPointerIds = [];
  const style = {
    transform: '',
    opacity: '',
    removeProperty(property) {
      this[property] = '';
    },
  };
  const target = {
    style,
    classList: {
      add(...names) {
        names.forEach((name) => classes.add(name));
      },
      remove(...names) {
        names.forEach((name) => classes.delete(name));
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    getBoundingClientRect() {
      return { width: 320 };
    },
    setPointerCapture(pointerId) {
      capturedPointerIds.push(pointerId);
    },
    hasPointerCapture() {
      return false;
    },
  };
  const parent = {
    insertBefore() {},
    querySelector() {
      return null;
    },
  };
  target.parentElement = parent;

  function createPreview() {
    const previewClasses = new Set();
    const previewStyle = {
      transform: '',
      removeProperty(property) {
        this[property] = '';
      },
    };
    previewStyles.push(previewStyle);
    return {
      style: previewStyle,
      classList: {
        add(...names) {
          names.forEach((name) => previewClasses.add(name));
        },
        remove(...names) {
          names.forEach((name) => previewClasses.delete(name));
        },
      },
      removeAttribute() {},
      querySelectorAll() {
        return [];
      },
      setAttribute() {},
      remove() {},
    };
  }

  globalThis.window = {
    innerWidth: 320,
    matchMedia: () => ({ matches: false }),
  };

  try {
    const monthSwipe = enableCalendarMonthSwipe({
      target,
      onNavigate(offset) {
        navigations.push(offset);
      },
      createMonthPreview: createPreview,
    });

    assert.equal(previewStyles.at(-2).transform, 'translate3d(-320px, 0, 0)');
    assert.equal(previewStyles.at(-1).transform, 'translate3d(320px, 0, 0)');

    listeners.get('pointerdown')({
      pointerId: 1,
      pointerType: 'touch',
      clientX: 240,
      clientY: 200,
    });
    assert.deepEqual(capturedPointerIds, []);
    listeners.get('pointermove')({
      pointerId: 1,
      clientX: 230,
      clientY: 211,
      cancelable: true,
      preventDefault() {},
    });
    assert.deepEqual(capturedPointerIds, [1]);
    assert.equal(style.transform, 'translate3d(-10px, 0, 0)');
    listeners.get('pointermove')({
      pointerId: 1,
      clientX: 150,
      clientY: 220,
      cancelable: true,
      preventDefault() {},
    });
    assert.equal(style.transform, 'translate3d(-90px, 0, 0)');
    assert.equal(previewStyles.at(-2).transform, 'translate3d(-410px, 0, 0)');
    assert.equal(previewStyles.at(-1).transform, 'translate3d(230px, 0, 0)');
    assert.equal(classes.has('is-calendar-month-dragging'), true);

    listeners.get('pointerup')({
      pointerId: 1,
      clientX: 150,
      clientY: 220,
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(navigations, [1]);

    let suppressedSwipeClick = false;
    listeners.get('click')({
      preventDefault() {
        suppressedSwipeClick = true;
      },
      stopPropagation() {},
    });
    assert.equal(suppressedSwipeClick, true);

    const previewsBeforeTap = previewStyles.length;
    const transformBeforeTap = style.transform;
    listeners.get('pointerdown')({
      pointerId: 2,
      pointerType: 'touch',
      clientX: 120,
      clientY: 180,
    });
    listeners.get('pointerup')({
      pointerId: 2,
      clientX: 120,
      clientY: 180,
    });
    assert.equal(previewStyles.length, previewsBeforeTap);
    assert.equal(style.transform, transformBeforeTap);
    let suppressedTapClick = false;
    listeners.get('click')({
      preventDefault() {
        suppressedTapClick = true;
      },
      stopPropagation() {},
    });
    assert.equal(suppressedTapClick, false);
    assert.deepEqual(capturedPointerIds, [1]);
    assert.equal(previewStyles.length, previewsBeforeTap);
    assert.equal(style.transform, transformBeforeTap);

    listeners.get('pointerdown')({
      pointerId: 3,
      pointerType: 'touch',
      clientX: 240,
      clientY: 180,
    });
    listeners.get('pointerup')({
      pointerId: 3,
      clientX: 150,
      clientY: 180,
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(navigations, [1, 1]);

    await monthSwipe.navigate(-1);
    assert.deepEqual(navigations, [1, 1, -1]);
    assert.equal(style.transform, '');
    assert.equal(classes.has('is-calendar-month-transitioning'), false);

    let preventedHorizontalScroll = false;
    listeners.get('touchstart')({
      touches: [{ clientX: 240, clientY: 200 }],
    });
    listeners.get('touchmove')({
      touches: [{ clientX: 225, clientY: 213 }],
      cancelable: true,
      preventDefault() {
        preventedHorizontalScroll = true;
      },
    });
    assert.equal(preventedHorizontalScroll, true);

    let preventedVerticalScroll = false;
    listeners.get('touchstart')({
      touches: [{ clientX: 240, clientY: 200 }],
    });
    listeners.get('touchmove')({
      touches: [{ clientX: 237, clientY: 230 }],
      cancelable: true,
      preventDefault() {
        preventedVerticalScroll = true;
      },
    });
    assert.equal(preventedVerticalScroll, false);
    monthSwipe.destroy();
  } finally {
    globalThis.window = previousWindow;
  }
});

test('시간 선택기는 닫기 전에 포커스를 해제하고 iOS 자동 확대를 피한다', () => {
  const timeSource = read('assets/js/modules/calendar-time.js');
  const sheetSource = read('assets/js/modules/calendar-entry-sheet.js');
  const css = read('assets/css/components/calendar-entry-sheet.css');

  assert.match(timeSource, /popover\.contains\(activeElement\)[\s\S]*activeElement\.blur\(\)/);
  assert.match(timeSource, /activeCalendarTimePicker\?\.close/);
  assert.match(timeSource, /nextDayText\.textContent = '다음 날\(익일\)'/);
  assert.match(timeSource, /onNextDayChange\?\.\(nextDayInput\.checked\)/);
  assert.match(timeSource, /popover\.tabIndex = -1/);
  assert.match(
    timeSource,
    /anchorEl\.blur\(\);\s*popover\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.doesNotMatch(timeSource, /periodField\.select\.focus/);
  assert.match(sheetSource, /closeActiveCalendarTimePicker\(\{ restoreFocus: false \}\)/);
  assert.match(sheetSource, /blurFocusedControl\(dialog\)/);
  assert.match(
    css,
    /@media \(max-width:\s*767px\)[\s\S]*?\.calendar-entry-sheet__time > input\[readonly\] \{[^}]*font-size:\s*var\(--text-body\)/s,
  );
  assert.match(
    css,
    /\.calendar-time-picker__select \{[^}]*font-size:\s*16px/s,
  );
});

test('운영 마이그레이션은 기존 데이터를 채우지 않고 검증된 nullable 시간 필드를 추가한다', () => {
  const sql = read('supabase-SQLEditor/20260730-study-work-calendar-times.sql');
  assert.match(sql, /todo_time time without time zone/);
  assert.match(sql, /todo_end_date date/);
  assert.match(sql, /start_time time without time zone/);
  assert.match(sql, /ends_next_day boolean not null default false/);
  assert.match(sql, /todo_end_time >= todo_time/);
  assert.match(sql, /ends_next_day = \(end_time < start_time\)/);
  assert.doesNotMatch(sql, /update\s+public\.study_calendar_todos\s+set\s+todo_time\s*=\s*['"]?00:00/i);
  assert.doesNotMatch(sql, /update\s+public\.work_calendar_categories\s+set\s+start_time/i);
  assert.match(sql, /from public, anon/);
  assert.match(sql, /to authenticated/);
});

test('자기개발 일정 날짜 이동은 시작·종료 일시와 카테고리를 한 문장에서 원자적으로 저장한다', () => {
  const editorSql = read(
    'supabase-SQLEditor/20260826-fix-study-calendar-date-move.sql',
  );
  const migrationSql = read(
    'supabase/migrations/20260826000000_fix_study_calendar_date_move.sql',
  );
  const functionBody = editorSql.match(
    /create or replace function public\.save_study_calendar_todo\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i,
  )?.[1];

  assert.equal(migrationSql, editorSql);
  assert.ok(functionBody, 'save_study_calendar_todo 함수 본문을 찾을 수 있어야 한다');
  assert.equal(
    functionBody.match(/update\s+public\.study_calendar_todos/gi)?.length,
    1,
  );
  assert.match(
    functionBody,
    /update public\.study_calendar_todos\s+set[\s\S]*?todo_date = p_todo_date,[\s\S]*?todo_time = p_todo_time,[\s\S]*?todo_end_date = p_todo_end_date,[\s\S]*?todo_end_time = p_todo_end_time,[\s\S]*?category_id = v_category\.id/s,
  );
  assert.doesNotMatch(functionBody, /update_study_shared_personal_todo/);
  assert.doesNotMatch(
    functionBody,
    /update_study_calendar_todo_category_with_shared_personal/,
  );
  assert.match(editorSql, /security definer/);
  assert.match(editorSql, /from public, anon/);
  assert.match(editorSql, /to authenticated/);

  const backup = read('supabase-SQLEditor/99_all_backup.sql');
  assert.ok(
    backup.includes(editorSql),
    'SQL 누적본에 이번 운영 SQL이 그대로 포함되어야 한다',
  );
});

test('업무 일정별 시간 마이그레이션은 기존 행을 수정하지 않고 재정의 우선순위를 저장한다', () => {
  const sql = read('supabase-SQLEditor/20260801-work-calendar-todo-times.sql');
  assert.match(sql, /start_time time without time zone/);
  assert.match(sql, /end_time time without time zone/);
  assert.match(sql, /has_time_override boolean not null default false/);
  assert.match(sql, /has_time_override = false[\s\S]*start_time is null/);
  assert.match(sql, /has_time_override = true/);
  assert.match(sql, /p_start_time time without time zone/);
  assert.match(sql, /p_end_time time without time zone/);
  assert.match(sql, /has_time_override = true/);
  assert.doesNotMatch(sql, /update\s+public\.work_calendar_todos\s+set\s+start_time\s*=\s*[^p]/i);
  assert.match(sql, /from public, anon/);
  assert.match(sql, /to authenticated/);
});

test('업무 일정 익일 지정은 기존 데이터를 수정하지 않고 명시 상태와 호환 저장 함수를 제공한다', () => {
  const editorSql = read(
    'supabase-SQLEditor/20260827-work-calendar-explicit-next-day.sql',
  );
  const migrationSql = read(
    'supabase/migrations/20260827000000_work_calendar_explicit_next_day.sql',
  );
  const backup = read('supabase-SQLEditor/99_all_backup.sql');

  assert.equal(migrationSql, editorSql);
  assert.ok(backup.includes(editorSql));
  assert.match(editorSql, /ends_next_day = true or end_time >= start_time/);
  assert.match(editorSql, /p_ends_next_day boolean/);
  assert.match(editorSql, /v_ends_next_day boolean := coalesce\(p_ends_next_day, false\)/);
  assert.match(editorSql, /boolean, boolean\s*\) to authenticated/);
  assert.match(editorSql, /p_end_time < p_start_time,[\s\S]*?p_overwrite/);
  assert.doesNotMatch(editorSql, /update\s+public\.work_calendar_todos\s+set\s+ends_next_day\s*=/i);
});

test('이벤트 시작시간 마이그레이션은 기존 함수의 00:00 강제값만 제거한다', () => {
  const sql = read(
    'supabase-SQLEditor/20260731-event-calendar-optional-start-time.sql',
  );
  assert.match(sql, /pg_get_functiondef/);
  assert.match(sql, /create_event_calendar_todo_range/);
  assert.match(sql, /save_event_calendar_todo_range/);
  assert.match(sql, /DEFAULT NULL::time without time zone/);
  assert.match(sql, /'p_event_time'/);
  assert.doesNotMatch(sql, /update\s+public\.event_calendar_todos/i);
});

test('그룹 백업·붙여넣기는 자기개발 및 업무 카테고리 시간 정보를 포함한다', () => {
  const sql = read('supabase-SQLEditor/20260730-calendar-copy-paste-fix.sql');
  for (const key of [
    'todoTime',
    'todoEndDate',
    'todoEndTime',
    'categoryStartTime',
    'categoryEndTime',
    'categoryEndsNextDay',
  ]) {
    assert.match(sql, new RegExp(key));
  }
  assert.match(sql, /ends_next_day/);
  assert.doesNotMatch(sql, /coalesce\([^\n]*(todoTime|categoryStartTime)[^\n]*'00:00'/i);
});

test('루트·www·Android·iOS 시간 기능 자산은 바이트 단위로 일치한다', () => {
  const syncedFiles = [
    'calendar-work.html',
    'assets/css/components/calendar-entry-sheet.css',
    'assets/css/components/calendar-loading.css',
    'assets/css/components/calendar-holidays.css',
    'assets/css/main/calendar-event-main.css',
    'assets/css/main/calendar-groups-main.css',
    'assets/css/main/calendar-work-main.css',
    'assets/js/modules/calendar-holidays.js',
    'assets/js/modules/calendar-time.js',
    'assets/js/modules/calendar-selection-scroll.js',
    'assets/js/modules/calendar-entry-sheet.js',
    'assets/js/modules/event-calendar.js',
    'assets/js/modules/study-calendar.js',
    'assets/js/modules/work-calendar.js',
    'assets/js/modules/calendar-groups.js',
    'assets/js/modules/calendar-shared-personal-readonly.js',
    'assets/js/modules/calendar-widget-data.js',
  ];

  for (const file of syncedFiles) {
    const expected = read(file);
    for (const prefix of ['www/', 'android/app/src/main/assets/public/', 'ios/App/App/public/']) {
      assert.equal(read(`${prefix}${file}`), expected, `${prefix}${file} is out of sync`);
    }
  }
});
