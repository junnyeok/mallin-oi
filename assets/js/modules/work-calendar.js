// assets/js/modules/work-calendar.js

import { supabase } from './supabase-client.js';
import { normalizeCategoryColor, readCategoryColor, setCategoryColor, initCategoryColorInput, createCategoryNoColorButton } from './calendar-category-color.js';
import { enableCategoryReorder, resetCategoryReorder, persistCategoryOrder, nextCategorySortOrder, syncReorderedCategorySelection } from './calendar-category-order.js';
import {
  getCurrentUser,
  getNicknameValue,
  loginHref,
  saveRedirect,
  showLoginRequiredPopup,
} from './auth-store.js';
import { navigateSitePage } from './pjax-router.js';
import { scheduleCalendarWidgetRefresh } from './calendar-native-widgets.js';
import { createCalendarDeletionQueue } from './calendar-deletion.js';
import { openCalendarDetailSheet } from './calendar-entry-sheet.js';
import {
  createCalendarScheduleListContent,
  getEditableCalendarScheduleSource,
  isReadonlySharedPersonalDetail,
  renderSharedPersonalReadonlyDetail,
} from './calendar-shared-personal-readonly.js';
import { collectSharedPersonalReadonlyDetails } from './calendar-shared-personal-readonly-collector.js';
import { createCalendarLoadingController } from './calendar-loading.js';
import { appendKoreanHolidayBadge } from './calendar-holidays.js';
import { appendCalendarDayMemo } from './calendar-day-memo.js';
import { compactPreviewCalendar, renderPreviewSummary } from './calendar-preview-summary.js';
import {
  enableCalendarMonthSwipe,
  scheduleCalendarSelectionScroll,
} from './calendar-selection-scroll.js';
import {
  formatCalendarTimeLabel,
  isOvernightTimeRange,
  normalizeCalendarTime,
  openCalendarTimePicker,
  resolveWorkCalendarTimeRange,
  setCalendarTimeInputValue,
} from './calendar-time.js';

let appendCalendarGroupBoard;
let prepareCalendarGroup;
let getVisiblePersonalTodos;
let initCalendarGroupBar;
let isCalendarGroupActive;
let calendarGroupsModulePromise = null;

async function loadCalendarGroupsModule() {
  if (!calendarGroupsModulePromise) {
    const moduleUrl = new URL('./calendar-groups.js', import.meta.url);
    const siteVersion = String(window.__SITE_VERSION__ || 'dev').trim();
    moduleUrl.searchParams.set('v', siteVersion);
    calendarGroupsModulePromise = import(moduleUrl.href);
  }

  const module = await calendarGroupsModulePromise;
  appendCalendarGroupBoard = module.appendCalendarGroupBoard;
  prepareCalendarGroup = module.prepareCalendarGroup;
  getVisiblePersonalTodos = module.getVisiblePersonalTodos;
  initCalendarGroupBar = module.initCalendarGroupBar;
  isCalendarGroupActive = module.isCalendarGroupActive;
}

const TABLE_NAME = 'work_calendar_todos';
const CATEGORY_TABLE_NAME = 'work_calendar_categories';
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const DEFAULT_CATEGORIES = [
  {
    name: '근무',
    slug: 'workday',
    color: '#e7f6ff',
    is_default: true,
    sort_order: 10,
  },
  {
    name: '휴무',
    slug: 'dayoff',
    color: '#eaffd7',
    is_default: true,
    sort_order: 20,
  },
  {
    name: '야간',
    slug: 'night',
    color: '#eadfff',
    is_default: true,
    sort_order: 30,
  },
  {
    name: '연차',
    slug: 'leave',
    color: '#fff6bf',
    is_default: true,
    sort_order: 40,
  },
  {
    name: '기타',
    slug: 'etc',
    color: '#eeeeee',
    is_default: true,
    sort_order: 50,
  },
];

const CATEGORY_COLOR_PRESETS = [
  '#eaffd7',
  '#d8fff2',
  '#e7f6ff',
  '#fff6bf',
  '#ffe3c2',
  '#ffe0ef',
  '#eadfff',
  '#eeeeee',
];

function pad(value) {
  return String(value).padStart(2, '0');
}

function toDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}`;
}

function isValidDateKey(value) {
  const matched = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) return false;
  const date = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]));
  return !Number.isNaN(date.getTime()) && toDateKey(date) === value;
}

function createHandledCalendarError(message) {
  const error = new Error(message);
  error.calendarUserHandled = true;
  return error;
}

function getTodayKey() {
  return toDateKey(new Date());
}

function getMonthTitle(date) {
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
}

function getReadableDate(dateKey) {
  const [year, month, day] = String(dateKey).split('-');
  return `${year}년 ${Number(month)}월 ${Number(day)}일`;
}

function parseDateKey(dateKey) {
  const [year, month, day] = String(dateKey).split('-').map(Number);

  if (!year || !month || !day) return null;

  return new Date(year, month - 1, day);
}

function addDays(dateKey, days) {
  const date = parseDateKey(dateKey);

  if (!date) return '';

  date.setDate(date.getDate() + Number(days || 0));
  return toDateKey(date);
}

function diffDays(startDateKey, endDateKey) {
  const start = parseDateKey(startDateKey);
  const end = parseDateKey(endDateKey);

  if (!start || !end) return 0;

  const oneDay = 24 * 60 * 60 * 1000;
  return Math.round((end - start) / oneDay);
}

function getDateKeysBetween(startDateKey, endDateKey) {
  const totalDays = diffDays(startDateKey, endDateKey);

  if (totalDays < 0) return [];

  return Array.from({ length: totalDays + 1 }, (_, index) =>
    addDays(startDateKey, index),
  );
}

function getMonthRange(date) {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);

  return {
    startKey: toDateKey(start),
    endKey: toDateKey(end),
  };
}

function getCalendarCells(viewDate) {
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDate = new Date(year, month, 1);
  const firstDay = firstDate.getDay();
  const startDate = new Date(year, month, 1 - firstDay);
  const cells = [];

  for (let index = 0; index < 42; index += 1) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + index);

    cells.push({
      date,
      dateKey: toDateKey(date),
      isCurrentMonth: date.getMonth() === month,
    });
  }

  return cells;
}

function normalizeCategoryName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 20);
}

function normalizeColor(color) {
  return normalizeCategoryColor(color);
}

function setWorkCategoryTimeInputValue(input, value, options = {}) {
  setCalendarTimeInputValue(input, value, {
    emptyLabel: options.emptyLabel,
  });

  if (
    options.isEnd &&
    isOvernightTimeRange(options.startTime, input?.dataset.time)
  ) {
    input.value = `${input.value} · 익일`;
    input.title = '다음 날 종료';
    return;
  }

  if (input) input.title = '';
}

function validateWorkCategoryTimes(startTime, endTime, endsNextDay) {
  const start = normalizeCalendarTime(startTime);
  const end = normalizeCalendarTime(endTime);
  const hasExplicitEndsNextDay =
    typeof endsNextDay !== 'undefined' && endsNextDay !== null;
  const nextDay = hasExplicitEndsNextDay
    ? endsNextDay === true || endsNextDay === 'true'
    : isOvernightTimeRange(start, end);

  if (end && !start) {
    alert('종료시간을 지정하려면 시작시간을 먼저 지정해줘.');
    return null;
  }
  if (nextDay && (!start || !end)) {
    alert('다음 날 종료를 지정하려면 시작시간과 종료시간을 모두 지정해줘.');
    return null;
  }
  if (!nextDay && isOvernightTimeRange(start, end)) {
    alert('종료시간이 시작시간보다 이르면 다음 날(익일)을 체크해줘.');
    return null;
  }

  return {
    startTime: start,
    endTime: end,
    endsNextDay: nextDay,
  };
}

function formatWorkTimeRange(todo, category) {
  const { startTime, endTime, endsNextDay } = resolveWorkCalendarTimeRange({
    todo,
    category,
  });
  if (!startTime) return '시간 미지정';

  const endLabel = endTime
    ? ` ~ ${formatCalendarTimeLabel(endTime)}${endsNextDay ? ' (익일)' : ''}`
    : '';
  return `${formatCalendarTimeLabel(startTime)}${endLabel}`;
}

function bindWorkCategoryTimeInput({
  input,
  getStartTime,
  onChange,
  isEnd = false,
  emptyLabel,
  ariaLabel,
}) {
  if (!input) return;

  input.addEventListener('click', () => {
    const startTime = normalizeCalendarTime(getStartTime?.());
    if (isEnd && !startTime) {
      alert('종료시간을 지정하려면 시작시간을 먼저 지정해줘.');
      return;
    }

    openCalendarTimePicker({
      anchorEl: input,
      initialTime: input.dataset.time,
      allowEmpty: true,
      ariaLabel,
      clearLabel: isEnd ? '종료시간 해제' : '시작시간 해제',
      onChange: (nextTime) => {
        onChange?.(normalizeCalendarTime(nextTime));
        setWorkCategoryTimeInputValue(input, nextTime, {
          emptyLabel,
          isEnd,
          startTime: getStartTime?.(),
        });
      },
    });
  });
}

function getCategoryTextColor(bgColor) {
  if (normalizeColor(bgColor) === 'transparent') return 'var(--color-text)';
  const color = normalizeColor(bgColor).replace('#', '');
  const r = parseInt(color.slice(0, 2), 16);
  const g = parseInt(color.slice(2, 4), 16);
  const b = parseInt(color.slice(4, 6), 16);
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;

  return brightness > 170 ? '#111111' : '#ffffff';
}

function getFallbackCategory(categories = []) {
  return (
    categories.find((category) => category.slug === 'etc') ||
    categories[0] ||
    DEFAULT_CATEGORIES[4]
  );
}

function getTodoCategorySelectValue(todo, categories = []) {
  const category = getCategoryByTodo(todo, categories);
  return category?.id || getFallbackCategory(categories)?.id || '';
}

function getCategoryByTodo(todo, categories = []) {
  return (
    categories.find((category) => category.id === todo.categoryId) ||
    categories.find((category) => category.slug === todo.type) ||
    getFallbackCategory(categories)
  );
}

function normalizeTodo(row) {
  return {
    id: row.id,
    userId: row.user_id,
    text: row.work_text,
    memo: row.memo || row.note || '',
    done: Boolean(row.is_done),
    createdAt: row.created_at || '',
    type: row.work_type || row.work_calendar_categories?.slug || 'etc',
    categoryId: row.category_id || row.work_calendar_categories?.id || null,
    date: row.work_date,
    startTime: normalizeCalendarTime(row.start_time),
    endTime: normalizeCalendarTime(row.end_time),
    endsNextDay: Boolean(row.ends_next_day),
    hasTimeOverride: Boolean(row.has_time_override),
  };
}

function groupTodosByDate(rows = []) {
  return rows.reduce((acc, row) => {
    const todo = normalizeTodo(row);

    if (!acc[todo.date]) {
      acc[todo.date] = [];
    }

    acc[todo.date].push(todo);
    return acc;
  }, {});
}

function sortCategories(categories = []) {
  return [...categories].sort((a, b) => {
    const sortA = Number(a.sort_order ?? 100);
    const sortB = Number(b.sort_order ?? 100);

    if (sortA !== sortB) return sortA - sortB;

    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);

  if (className) {
    el.className = className;
  }

  if (typeof text === 'string') {
    el.textContent = text;
  }

  return el;
}

function autoResizeTextarea(textarea) {
  if (!textarea) return;

  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight + 2}px`;
}

function appendTypeBadges(root, todos = [], categories = []) {
  const wrap = makeEl('div', 'work-calendar-day__badges');

  todos.forEach((todo) => {
    const category = getCategoryByTodo(todo, categories);
    const categoryName = String(category?.name || todo.text || '기타').trim();

    const badge = makeEl('span', 'work-calendar-day__badge', categoryName);

    badge.style.setProperty('--todo-category-color', category.color);
    badge.style.setProperty(
      '--todo-category-text',
      getCategoryTextColor(category.color),
    );
    badge.title = categoryName;

    wrap.append(badge);
  });

  if (wrap.children.length > 0) {
    appendCalendarDayMemo(wrap, todos);
    root.append(wrap);
  }
}

async function fetchUserCategories(userId) {
  if (!userId) return [];

  const { data, error } = await supabase
    .from(CATEGORY_TABLE_NAME)
    .select(
      'id, user_id, name, slug, color, start_time, end_time, ends_next_day, is_default, sort_order, created_at',
    )
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[work-calendar] fetchUserCategories error:', error.message);
    throw error;
  }

  return sortCategories(data || []);
}

async function ensureDefaultCategories(userId) {
  if (!userId) return [];

  const existing = await fetchUserCategories(userId);
  const existingSlugs = new Set(existing.map((item) => item.slug));

  const rowsToInsert = DEFAULT_CATEGORIES.filter(
    (category) => !existingSlugs.has(category.slug),
  ).map((category) => ({
    user_id: userId,
    name: category.name,
    slug: category.slug,
    color: category.color,
    is_default: category.is_default,
    sort_order: category.sort_order,
  }));

  if (rowsToInsert.length === 0) return existing;

  const { error: insertError } = await supabase
    .from(CATEGORY_TABLE_NAME)
    .insert(rowsToInsert);

  if (insertError) {
    console.error(
      '[work-calendar] ensureDefaultCategories insert error:',
      insertError.message,
    );
    throw insertError;
  }

  return fetchUserCategories(userId);
}

async function fetchUserTodos(userId, { startKey, endKey } = {}) {
  if (!userId) return {};

  const pageSize = 1000;
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase
      .from(TABLE_NAME)
      .select(
        `
        id,
        user_id,
        work_date,
        work_type,
        category_id,
        work_text,
        memo,
        start_time,
        end_time,
        ends_next_day,
        has_time_override,
        is_done,
        created_at,
        work_calendar_categories (
          id,
          name,
          slug,
          color,
          start_time,
          end_time,
          ends_next_day
        )
        `,
      )
      .eq('user_id', userId);

    if (startKey) query = query.gte('work_date', startKey);
    if (endKey) query = query.lte('work_date', endKey);

    const { data, error } = await query
      .order('work_date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) {
      console.error('[work-calendar] fetchUserTodos error:', error.message);
      throw error;
    }

    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return groupTodosByDate(rows);
  }
}

function fetchUserTodosInMonth(userId, viewDate) {
  return fetchUserTodos(userId, getMonthRange(viewDate));
}

async function insertTodo({
  userId,
  dateKey,
  memo,
  startTime,
  endTime,
  endsNextDay,
  category,
}) {
  const times = validateWorkCategoryTimes(startTime, endTime, endsNextDay);
  if (!times) throw createHandledCalendarError('Invalid work todo times.');
  const workText = String(category.name || '기타').trim();
  const { data, error } = await supabase
    .from(TABLE_NAME)
    .insert({
      user_id: userId,
      work_date: dateKey,
      work_type: category.slug || 'etc',
      category_id: category.id,
      work_text: workText,
      memo: memo || '',
      start_time: times.startTime || null,
      end_time: times.endTime || null,
      ends_next_day: times.endsNextDay,
      has_time_override: true,
      is_done: false,
    })
    .select(
      `
      id,
      user_id,
      work_date,
      work_type,
      category_id,
      work_text,
      memo,
      start_time,
      end_time,
      ends_next_day,
      has_time_override,
      is_done,
        created_at
    `,
    )
    .single();

  if (error) {
    console.error('[work-calendar] insertTodo error:', error.message);
    throw error;
  }

  return normalizeTodo(data);
}

function buildWorkRepeatRows({
  store,
  categories,
  patternStartKey,
  patternEndKey,
  repeatStartKey,
  repeatUntilKey,
}) {
  const pattern = getDateKeysBetween(patternStartKey, patternEndKey)
    .map((dateKey) => store[dateKey] || []);
  if (!pattern.some((todos) => todos.length)) return [];

  return getDateKeysBetween(repeatStartKey, repeatUntilKey).flatMap((dateKey, index) =>
    pattern[index % pattern.length].map((todo) => {
      const category = getCategoryByTodo(todo, categories);
      const times = resolveWorkCalendarTimeRange({ todo, category });
      return {
        work_date: dateKey,
        work_type: todo.type || category?.slug || 'etc',
        category_id: todo.categoryId || category?.id || null,
        work_text: String(category?.name || todo.text || '기타').trim(),
        memo: todo.memo || '',
        start_time: times.startTime || null,
        end_time: times.endTime || null,
        ends_next_day: times.endsNextDay,
      };
    }),
  );
}

async function saveRepeatTodos({ startDateKey, endDateKey, rows, overwrite }) {
  const { error } = await supabase.rpc('apply_work_calendar_repeat', {
    p_start_date: startDateKey,
    p_end_date: endDateKey,
    p_rows: rows,
    p_overwrite: overwrite,
  });
  if (error) throw error;
}

async function updateTodo({
  todoId,
  workText,
  memo,
  dateKey,
  startTime,
  endTime,
  endsNextDay,
  categoryId,
}) {
  const times = validateWorkCategoryTimes(startTime, endTime, endsNextDay);
  if (!times) throw createHandledCalendarError('Invalid work todo times.');

  const { error } = await supabase.rpc('update_work_calendar_todo', {
    p_todo_id: todoId,
    p_work_text: workText,
    p_memo: memo || '',
    p_work_date: dateKey,
    p_start_time: times.startTime || null,
    p_end_time: times.endTime || null,
    p_category_id: categoryId,
    p_ends_next_day: times.endsNextDay,
  });

  if (error) {
    console.error('[work-calendar] updateTodo error:', error.message);
    throw error;
  }
}

async function deleteTodoById(todoId) {
  const { error } = await supabase.from(TABLE_NAME).delete().eq('id', todoId);

  if (error) {
    console.error('[work-calendar] deleteTodoById error:', error.message);
    throw error;
  }
}

async function insertCategory({
  userId,
  name,
  color,
  startTime,
  endTime,
  sortOrder,
}) {
  const times = validateWorkCategoryTimes(startTime, endTime);
  if (!times) throw new Error('Invalid work category time range.');

  const { data, error } = await supabase
    .from(CATEGORY_TABLE_NAME)
    .insert({
      user_id: userId,
      name: normalizeCategoryName(name),
      slug: `custom-${crypto.randomUUID()}`,
      color: normalizeColor(color),
      start_time: times.startTime || null,
      end_time: times.endTime || null,
      ends_next_day: times.endsNextDay,
      is_default: false,
      sort_order: sortOrder || 100,
    })
    .select(
      'id, user_id, name, slug, color, start_time, end_time, ends_next_day, is_default, sort_order, created_at',
    )
    .single();

  if (error) {
    console.error('[work-calendar] insertCategory error:', error.message);
    throw error;
  }

  return data;
}

async function updateCategory({ categoryId, name, color, startTime, endTime }) {
  const times = validateWorkCategoryTimes(startTime, endTime);
  if (!times) throw new Error('Invalid work category time range.');

  const { data, error } = await supabase
    .from(CATEGORY_TABLE_NAME)
    .update({
      name: normalizeCategoryName(name),
      color: normalizeColor(color),
      start_time: times.startTime || null,
      end_time: times.endTime || null,
      ends_next_day: times.endsNextDay,
    })
    .eq('id', categoryId)
    .select(
      'id, user_id, name, slug, color, start_time, end_time, ends_next_day, is_default, sort_order, created_at',
    )
    .single();

  if (error) {
    console.error('[work-calendar] updateCategory error:', error.message);
    throw error;
  }

  return data;
}

async function moveTodosToCategory({ userId, fromCategoryId, toCategory }) {
  const { error } = await supabase
    .from(TABLE_NAME)
    .update({
      category_id: toCategory.id,
      work_type: toCategory.slug,
    })
    .eq('user_id', userId)
    .eq('category_id', fromCategoryId);

  if (error) {
    console.error('[work-calendar] moveTodosToCategory error:', error.message);
    throw error;
  }
}

async function deleteCategoryById(categoryId) {
  const { error } = await supabase
    .from(CATEGORY_TABLE_NAME)
    .delete()
    .eq('id', categoryId)
    .eq('is_default', false);

  if (error) {
    console.error('[work-calendar] deleteCategoryById error:', error.message);
    throw error;
  }
}

function renderCategorySelect(select, categories = [], preferredValue = '') {
  if (!select) return;

  const currentValue = preferredValue || select.value;
  select.innerHTML = '';

  categories.forEach((category) => {
    const option = document.createElement('option');
    option.value = category.id;
    option.textContent = category.name;
    select.append(option);
  });

  if (categories.some((category) => category.id === currentValue)) {
    select.value = currentValue;
    return;
  }

  const fallback = categories[0] || getFallbackCategory(categories);

  if (fallback?.id) {
    select.value = fallback.id;
  }
}

function renderCategoryPalette({ root, colorInput }) {
  if (!root || !colorInput) return;

  root.innerHTML = '';

  [...CATEGORY_COLOR_PRESETS, 'transparent'].forEach((color) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'work-category-palette__button';
    button.style.setProperty('--category-color', color);
    button.setAttribute('aria-label', color === 'transparent' ? '색 없음' : `${color} 색상 선택`);
    button.classList.toggle('calendar-category-color-none', color === 'transparent');
    button.title = color === 'transparent' ? '색 없음' : color;
    button.setAttribute('aria-pressed', String(normalizeColor(readCategoryColor(colorInput)) === color));

    if (normalizeColor(readCategoryColor(colorInput)) === normalizeColor(color)) {
      button.classList.add('is-active');
    }

    button.addEventListener('click', () => {
      setCategoryColor(colorInput, color);
      renderCategoryPalette({ root, colorInput });
    });

    root.append(button);
  });
}

function renderCategoryList({
  root,
  categories,
  onSave,
  onDelete,
  onReorder,
}) {
  if (!root) return;

  resetCategoryReorder(root);
  root.innerHTML = '';

  categories.forEach((category) => {
    const item = makeEl('li', 'work-category-list__item');
    const dot = makeEl('span', 'work-category-list__dot');
    const input = document.createElement('input');
    const times = makeEl('div', 'work-category-list__times');
    const startTimeInput = document.createElement('input');
    const endTimeInput = document.createElement('input');
    const color = document.createElement('input');
    const saveButton = makeEl('button', 'work-category-list__save', '저장');
    const deleteButton = makeEl('button', 'work-category-list__delete', '삭제');

    dot.style.setProperty('--category-color', category.color);

    input.className = 'work-category-list__input';
    input.type = 'text';
    input.maxLength = 20;
    input.value = category.name;
    input.setAttribute('aria-label', `${category.name} 이름`);

    startTimeInput.className = 'work-category-time-input';
    startTimeInput.type = 'text';
    startTimeInput.readOnly = true;
    startTimeInput.inputMode = 'none';
    startTimeInput.setAttribute('aria-label', `${category.name} 시작시간`);
    setWorkCategoryTimeInputValue(startTimeInput, category.start_time, {
      emptyLabel: '시작시간 지정',
    });

    endTimeInput.className = 'work-category-time-input';
    endTimeInput.type = 'text';
    endTimeInput.readOnly = true;
    endTimeInput.inputMode = 'none';
    endTimeInput.setAttribute('aria-label', `${category.name} 종료시간`);
    setWorkCategoryTimeInputValue(endTimeInput, category.end_time, {
      emptyLabel: '종료시간 지정',
      isEnd: true,
      startTime: category.start_time,
    });

    bindWorkCategoryTimeInput({
      input: startTimeInput,
      getStartTime: () => startTimeInput.dataset.time,
      emptyLabel: '시작시간 지정',
      ariaLabel: `${category.name} 시작시간 선택`,
      onChange: (nextTime) => {
        if (!nextTime) {
          setWorkCategoryTimeInputValue(endTimeInput, '', {
            emptyLabel: '종료시간 지정',
            isEnd: true,
          });
          return;
        }
        setWorkCategoryTimeInputValue(
          endTimeInput,
          endTimeInput.dataset.time,
          {
            emptyLabel: '종료시간 지정',
            isEnd: true,
            startTime: nextTime,
          },
        );
      },
    });
    bindWorkCategoryTimeInput({
      input: endTimeInput,
      getStartTime: () => startTimeInput.dataset.time,
      isEnd: true,
      emptyLabel: '종료시간 지정',
      ariaLabel: `${category.name} 종료시간 선택`,
    });
    times.append(startTimeInput, endTimeInput);

    color.className = 'work-category-list__color';
    color.type = 'color';
    initCategoryColorInput(color, category.color);
    color.setAttribute('aria-label', `${category.name} 색상`);

    saveButton.type = 'button';
    deleteButton.type = 'button';
    deleteButton.disabled = Boolean(category.is_default);

    saveButton.addEventListener('click', async () => {
      if (saveButton.disabled) return;
      saveButton.disabled = true;
      saveButton.textContent = '저장 중';
      try {
        await onSave?.({
          category,
          name: input.value,
          color: readCategoryColor(color),
          startTime: startTimeInput.dataset.time,
          endTime: endTimeInput.dataset.time,
        });
      } finally {
        if (saveButton.isConnected) {
          saveButton.disabled = false;
          saveButton.textContent = '저장';
        }
      }
    });

    deleteButton.addEventListener('click', () => {
      onDelete?.(category);
    });

    const actions = document.createElement('div');
    actions.className = 'calendar-category-actions';
    const noColorButton = createCategoryNoColorButton(color, {
      onChange: (nextColor) => dot.style.setProperty('--category-color', nextColor),
    });
    actions.append(noColorButton, saveButton, deleteButton);
    item.append(dot, input, times, color, actions);
    root.append(item);
  });
  enableCategoryReorder({ root, categories, onReorder });
}

function renderCalendarGrid({
  root,
  viewDate,
  selectedDateKey,
  store,
  categories,
  groupState,
  onSelect,
  onSelectEvent,
  isMini = false,
}) {
  if (!root) return;

  root.innerHTML = '';
  const isGroupMode = !isMini && isCalendarGroupActive(groupState);
  root.classList.toggle('is-calendar-group-mode', isGroupMode);

  const todayKey = getTodayKey();
  const cells = getCalendarCells(viewDate);

  if (!isGroupMode) {
    WEEKDAYS.forEach((weekday) => {
      root.append(makeEl('div', 'work-calendar-weekday', weekday));
    });

    cells.forEach((cell) => {
      const dateNumber = cell.date.getDate();
      const todos = getVisiblePersonalTodos(
        store[cell.dateKey] || [],
        cell.dateKey,
        groupState,
      );
      const dayButton = document.createElement('button');
      const number = makeEl(
        'span',
        'work-calendar-day__number',
        String(dateNumber),
      );

      dayButton.type = 'button';
      dayButton.className = 'work-calendar-day work-calendar-day--button';
      dayButton.dataset.date = cell.dateKey;
      dayButton.setAttribute(
        'aria-label',
        `${getReadableDate(cell.dateKey)} 선택`,
      );

      if (isMini) {
        dayButton.classList.add('work-calendar-day--mini');
      }

      if (!cell.isCurrentMonth) {
        dayButton.classList.add('is-muted');
      }

      if (cell.dateKey === todayKey) {
        dayButton.classList.add('work-calendar-day--today');
      }

      if (cell.dateKey === selectedDateKey) {
        dayButton.classList.add('work-calendar-day--selected');
      }

      dayButton.append(number);
      appendTypeBadges(dayButton, todos, categories);
      appendKoreanHolidayBadge(dayButton, cell.dateKey);

      dayButton.addEventListener('click', () => {
        onSelect?.(cell.dateKey);
      });

      root.append(dayButton);
    });
  }

  if (!isMini && isGroupMode) {
    appendCalendarGroupBoard(
      root,
      cells.map((cell) => ({
        dateKey: cell.dateKey,
        dateNumber: cell.date.getDate(),
        weekday: WEEKDAYS[cell.date.getDay()],
        isCurrentMonth: cell.isCurrentMonth,
      })),
      groupState,
      {
        selectedDateKey,
        onSelect,
        onSelectEvent,
      },
    );
  }
}

function renderTodoList({
  root,
  empty,
  selectedDateKey,
  store,
  categories,
  onOpenDetail,
  readonlyDetails = [],
  groupActive = false,
  selectedGroupId = '',
}) {
  if (!root) return;

  const todos = store[selectedDateKey] || [];
  root.innerHTML = '';

  if (empty) empty.hidden = todos.length > 0 || readonlyDetails.length > 0;

  todos.forEach((todo) => {
    const category = getCategoryByTodo(todo, categories);
    const item = makeEl('li', 'work-todo-item');
    const openButton = makeEl('button', 'work-todo-item__open');
    openButton.type = 'button';
    openButton.setAttribute('aria-label', `${category.name || '업무 일정'} 상세보기`);
    const body = createCalendarScheduleListContent({
      bodyClass: 'work-todo-item__body',
      categoryClass: 'work-todo-item__type',
      categoryName: category.name || todo.text || '업무',
      categoryColor: category.color,
      categoryTextColor: getCategoryTextColor(category.color),
      source: getEditableCalendarScheduleSource({
        todo,
        category,
        groupActive,
        selectedGroupId,
      }),
      timeLabel: formatWorkTimeRange(todo, category),
      title: todo.text || category.name || '업무',
      memo: todo.memo || todo.note,
    });
    openButton.append(body);
    openButton.addEventListener('click', () => onOpenDetail?.(todo, openButton));
    item.append(openButton);
    root.append(item);
  });

  readonlyDetails.forEach((detail) => {
    renderSharedPersonalReadonlyDetail({
      list: root,
      detail,
      itemClass: 'work-todo-item',
    });
  });
}

function renderPageCalendar(
  state,
  {
    monthLabel = document.getElementById('workCalendarMonthLabel'),
    grid = document.getElementById('workCalendarGrid'),
    selectedDate = document.getElementById('workSelectedDate'),
    viewDate = state.viewDate,
    updatePageLabels = true,
  } = {},
) {

  if (updatePageLabels && monthLabel) {
    monthLabel.textContent = getMonthTitle(viewDate);
  }

  if (updatePageLabels && selectedDate) {
    selectedDate.textContent = getReadableDate(state.selectedDateKey);
  }

  renderCalendarGrid({
    root: grid,
    viewDate,
    selectedDateKey: state.selectedDateKey,
    store: state.deletions.visibleStore(state.store),
    categories: state.categories,
    groupState: state.group?.state,
    onSelect: state.onSelect,
    onSelectEvent: state.onSelectGroupEvent,
  });
}

function renderPreviewSkeleton(root, message) {
  if (!root) return;

  root.innerHTML = '';
  root.append(makeEl('div', 'work-calendar-mini__empty', message));
}

async function renderPreviewCalendar(user) {
  const root = document.getElementById('workCalendarPreview');
  if (!root) return;

  if (!user?.id) {
    renderPreviewSkeleton(
      root,
      '로그인하면 내 계정 전용 업무 캘린더를 사용할 수 있습니다.',
    );
    renderPreviewSummary('work', { status: 'signed-out' });
    return;
  }

  const viewDate = new Date();
  const [categories, store] = await Promise.all([
    ensureDefaultCategories(user.id),
    fetchUserTodosInMonth(user.id, viewDate),
  ]);
  renderPreviewSummary('work', { store, todayKey: getTodayKey(), categories });
  const header = makeEl('div', 'work-calendar-mini__month');
  const title = makeEl('strong', '', getMonthTitle(viewDate));
  const desc = makeEl('span', '', '내 계정에 저장된 업무 일정만 표시됩니다.');
  const grid = makeEl('div', 'work-calendar-grid work-calendar-grid--mini');

  root.innerHTML = '';
  header.append(title, desc);
  root.append(header, grid);

  renderCalendarGrid({
    root: grid,
    viewDate,
    selectedDateKey: getTodayKey(),
    store,
    categories,
    onSelect: () => navigateSitePage('./calendar-work.html'),
    isMini: true,
  });
  compactPreviewCalendar(root, 'work');
}

function bindPreviewLinkLoginGuard() {
  const link = document.getElementById('workCalendarPreviewLink');
  if (!link) return;

  link.addEventListener('click', async (event) => {
    const user = await getCurrentUser();

    if (user?.id) return;

    event.preventDefault();

    showLoginRequiredPopup({
      title: '로그인이 필요해',
      message:
        '업무 캘린더는 계정별로 저장되기 때문에 로그인 후 사용할 수 있어.',
      confirmText: '로그인하러 가기',
      cancelText: '닫기',
    });

    saveRedirect(window.location.pathname + window.location.search);
    window.location.href = loginHref();
  });
}

async function initPageCalendar(loadingController, user, isCurrent) {
  const pageRoot = document.getElementById('workCalendarPage');
  if (!pageRoot) return;

  if (!user?.id) {
    showLoginRequiredPopup({
      title: '로그인이 필요해',
      message:
        '업무 캘린더는 계정별로 저장되기 때문에 로그인 후 사용할 수 있어.',
      confirmText: '로그인하러 가기',
      cancelText: '닫기',
    });

    saveRedirect(window.location.pathname + window.location.search);
    window.location.href = loginHref();
    return;
  }

  const prevBtn = document.getElementById('workCalendarPrevBtn');
  const nextBtn = document.getElementById('workCalendarNextBtn');
  const monthSwipeTarget = document.getElementById('workCalendarGrid');
  const form = document.getElementById('workTodoForm');
  const typeSelect = document.getElementById('workTodoType');
  const memoInput = document.getElementById('workTodoMemo');
  const addButton = document.getElementById('workTodoAddButton');
  const entrySheetOpen = document.getElementById('workEntrySheetOpen');
  const todoList = document.getElementById('workTodoList');
  const todoEmpty = document.getElementById('workTodoEmpty');

  const categoryToggle = document.getElementById('workCategoryToggle');
  const categoryPanel = document.getElementById('workCategoryPanel');
  const categoryClose = document.getElementById('workCategoryClose');
  const categoryForm = document.getElementById('workCategoryForm');
  const categoryNameInput = document.getElementById('workCategoryName');
  const categoryStartTimeInput = document.getElementById(
    'workCategoryStartTime',
  );
  const categoryEndTimeInput = document.getElementById('workCategoryEndTime');
  const categoryColorInput = document.getElementById('workCategoryColor');
  const categoryPalette = document.getElementById('workCategoryPalette');
  const categoryList = document.getElementById('workCategoryList');

  const repeatToggle = document.getElementById('workRepeatToggle');
  const repeatPanel = document.getElementById('workRepeatPanel');
  const repeatClose = document.getElementById('workRepeatClose');
  const repeatCancel = document.getElementById('workRepeatCancel');
  const repeatForm = document.getElementById('workRepeatForm');
  const repeatStartInput = document.getElementById('workRepeatStart');
  const repeatEndInput = document.getElementById('workRepeatEnd');
  const repeatUntilInput = document.getElementById('workRepeatUntil');
  const repeatOverwriteInput = document.getElementById('workRepeatOverwrite');
  const repeatButton = document.getElementById('workRepeatButton');
  const repeatMessage = document.getElementById('workRepeatMessage');

  if (!prevBtn || !nextBtn || !form || !typeSelect || !memoInput) {
    return;
  }

  const repeatSection = repeatToggle?.closest('.work-repeat');
  const pageHead = pageRoot.querySelector('.work-calendar-page__head');
  if (repeatSection && pageHead) {
    pageHead.append(repeatSection);
  }

  const todayKey = getTodayKey();

  const viewDate = new Date();
  const initialGroup = prepareCalendarGroup('work', viewDate);
  const [categories, store] = await Promise.all([
    ensureDefaultCategories(user.id),
    fetchUserTodos(user.id),
  ]);
  if (!isCurrent()) return;

  const deletions = createCalendarDeletionQueue({
    onChange: () => {
      if (pageRoot.isConnected) renderAll({ refreshWidgets: false });
    },
  });
  const state = {
    userId: user.id,
    viewDate,
    selectedDateKey: todayKey,
    categories,
    store,
    deletions,
    isAddingTodo: false,
    onSelect: null,
    onSelectGroupEvent: null,
    group: null,
  };
  let storeRevision = 0;
  async function reloadStoreForMode(isCurrentMode = () => pageRoot.isConnected) {
    while (isCurrentMode()) {
      const revision = storeRevision;
      const store = await fetchUserTodos(state.userId);
      // A save confirmed while this request was running. Read again before replacing it.
      if (revision !== storeRevision) continue;
      if (isCurrentMode()) state.store = store;
      return;
    }
  }

  function removeStoredTodo(todoId, dateKey) {
    const containsTodo = (key) => state.store[key]?.some((todo) => todo.id === todoId);
    const storedDateKey = containsTodo(dateKey)
      ? dateKey
      : Object.keys(state.store).find(containsTodo);
    if (!storedDateKey) return;
    const todos = state.store[storedDateKey].filter((todo) => todo.id !== todoId);
    if (todos.length) state.store[storedDateKey] = todos;
    else delete state.store[storedDateKey];
  }

  function storeSavedTodo(todo, previousDateKey) {
    if (previousDateKey) removeStoredTodo(todo.id, previousDateKey);
    const todos = (state.store[todo.date] || []).filter((item) => item.id !== todo.id);
    state.store[todo.date] = [...todos, todo].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
    storeRevision += 1;
  }

  function refreshGroupBackupNeeded(options) {
    void state.group?.refreshBackupNeeded?.(options);
  }

  function getCachedCategory(categoryId) {
    return (
      state.categories.find((item) => item.id === categoryId) ||
      getFallbackCategory(state.categories)
    );
  }

  async function refreshCategories(preferredValue = typeSelect.value) {
    state.categories = await fetchUserCategories(state.userId);
    renderCategorySelect(typeSelect, state.categories, preferredValue);
  }

  function setTodoAdding(isAdding) {
    state.isAddingTodo = isAdding;
    if (addButton) addButton.disabled = isAdding;
    if (entrySheetOpen) entrySheetOpen.disabled = isAdding;
  }

  function renderAll({ refreshWidgets = true } = {}) {
    const groupActive = isCalendarGroupActive(state.group?.state);
    const readonlyDetails = groupActive
      ? collectSharedPersonalReadonlyDetails({
          groupState: state.group.state,
          dateKey: state.selectedDateKey,
          calendarType: 'work',
          currentUserId: state.userId,
        })
      : [];

    form.hidden = false;
    setTodoAdding(state.isAddingTodo);
    renderCategorySelect(typeSelect, state.categories);
    renderPageCalendar(state);

    renderTodoList({
      root: todoList,
      empty: todoEmpty,
      selectedDateKey: state.selectedDateKey,
      store: deletions.visibleStore(state.store),
      categories: state.categories,
      onOpenDetail: openTodoDetail,
      readonlyDetails,
      groupActive,
      selectedGroupId: state.group?.state?.selectedGroup?.id || '',
    });

    renderCategoryList({
      root: categoryList,
      categories: state.categories,
      onSave: saveCategory,
      onDelete: removeCategory,
      onReorder: reorderCategories,
    });

    if (refreshWidgets) scheduleCalendarWidgetRefresh();
  }

  function selectDate(dateKey) {
    state.selectedDateKey = dateKey;

    if (repeatStartInput && !repeatStartInput.value) {
      repeatStartInput.value = dateKey;
    }

    if (repeatEndInput && !repeatEndInput.value) {
      repeatEndInput.value = dateKey;
    }

    const monthChanged = toDateKey(state.viewDate).slice(0, 7) !== dateKey.slice(0, 7);
    const [year, month] = dateKey.split('-').map(Number);
    state.viewDate = new Date(year, month - 1, 1);

    renderAll();
    if (monthChanged) {
      void state.group?.refresh?.()?.catch((error) => console.error('[work-calendar] month load failed:', error));
    }
    scheduleCalendarSelectionScroll({
      target: document.querySelector('.work-calendar-todo-panel'),
    });
  }

  function selectGroupEvent(event) {
    const dateKey = String(event?.event_date || '').slice(0, 10);
    if (!dateKey) return;
    selectDate(dateKey);
  }

  function setRepeatMessage(message = '') {
    if (!repeatMessage) return;

    repeatMessage.textContent = message;
  }

  let isApplyingRepeat = false;

  function setRepeatLoading(isLoading) {
    isApplyingRepeat = isLoading;
    if (!repeatButton) return;

    repeatButton.disabled = isLoading;
    repeatButton.textContent = isLoading ? '적용 중' : '반복 적용';
  }

  async function applyWorkRepeatPattern({
    patternStartKey,
    patternEndKey,
    repeatUntilKey,
    overwrite,
  }) {
    if (isApplyingRepeat) return;
    if (![patternStartKey, patternEndKey, repeatUntilKey].every(isValidDateKey)) {
      alert('반복근무 날짜를 모두 선택해줘.');
      return;
    }

    if (diffDays(patternStartKey, patternEndKey) < 0) {
      alert('패턴 종료일은 패턴 시작일보다 뒤여야 해.');
      return;
    }

    if (diffDays(patternEndKey, repeatUntilKey) <= 0) {
      alert('반복 적용 종료일은 패턴 종료일보다 뒤여야 해.');
      return;
    }

    const repeatStartKey = addDays(patternEndKey, 1);
    const rowsToInsert = buildWorkRepeatRows({
      store: deletions.visibleStore(state.store),
      categories: state.categories,
      patternStartKey,
      patternEndKey,
      repeatStartKey,
      repeatUntilKey,
    });

    if (rowsToInsert.length === 0) {
      alert('반복 적용할 근무가 없어.');
      return;
    }

    const confirmation = overwrite
      ? `선택한 기간의 기존 일정을 반복근무로 바꾸고 ${rowsToInsert.length}개를 등록할까?\n패턴에서 비어 있는 날은 적용 기간에도 비워져.`
      : `선택한 기간의 기존 일정을 유지하면서 반복근무 ${rowsToInsert.length}개를 추가할까?`;

    if (!window.confirm(confirmation)) return;

    setRepeatLoading(true);
    setRepeatMessage('반복근무를 적용하는 중이야.');

    let saved = false;
    let message;
    try {
      await saveRepeatTodos({
        startDateKey: repeatStartKey,
        endDateKey: repeatUntilKey,
        rows: rowsToInsert,
        overwrite,
      });
      saved = true;
      storeRevision += 1;
      state.group?.markBackupNeeded?.();
      scheduleCalendarWidgetRefresh();
      await reloadStoreForMode();
      renderAll();
      message = overwrite
        ? '기존 일정을 반복근무로 바꿨어.'
        : '기존 일정에 반복근무를 추가했어.';
    } catch (error) {
      console.error('[work-calendar] applyWorkRepeatPattern error:', error);
      if (saved) {
        message = '반복근무는 저장됐어. 새로고침해서 적용된 일정을 확인해줘.';
      } else if (error?.code === 'PGRST202') {
        message = '반복근무를 저장할 수 없는 상태야. 기존 일정은 그대로야.';
      } else if (/^2[23]/.test(error?.code || '') || error?.code === '42501') {
        message = '반복근무 저장에 실패했어. 기존 일정은 그대로야.';
      } else {
        message = '반복 적용 결과를 확인하지 못했어. 새로고침해서 일정을 확인해줘.';
      }
    } finally {
      setRepeatLoading(false);
    }
    setRepeatMessage(message);
    alert(message);
  }

  function deleteTodo(todoId, dateKey) {
    const todos = state.store[dateKey] || [];
    const target = todos.find((todo) => todo.id === todoId);

    if (!target || isReadonlySharedPersonalDetail(target, state.userId)) {
      return false;
    }

    return deletions.start(target, {
      request: () => deleteTodoById(todoId),
      commit: () => {
        removeStoredTodo(todoId, dateKey);
        storeRevision += 1;
        if (pageRoot.isConnected) {
          state.group?.markBackupNeeded?.();
          refreshGroupBackupNeeded({ keepConfirmed: true });
        }
        scheduleCalendarWidgetRefresh();
      },
      onError: () => alert('업무 일정 삭제에 실패해 다시 표시했어. 잠시 후 다시 시도해줘.'),
    });
  }

  async function saveTodoEdit(
    { id: todoId, date: sourceDateKey },
    { memo, category, dateKey, startTime, endTime, endsNextDay },
  ) {
    const todos = state.store[sourceDateKey] || [];
    const target = todos.find((todo) => todo.id === todoId);
    const fallback = getFallbackCategory(state.categories);
    const nextCategory = category || fallback;

    if (
      !target ||
      deletions.has(target) ||
      isReadonlySharedPersonalDetail(target, state.userId) ||
      !nextCategory?.id
    ) {
      alert('수정할 일정과 근무형태를 다시 확인해줘.');
      throw createHandledCalendarError('Work calendar todo or category missing.');
    }

    const nextMemo = String(memo || '').trim();
    const nextDateKey = String(dateKey || target.date || state.selectedDateKey);
    if (!isValidDateKey(nextDateKey)) {
      alert('올바른 날짜를 선택해줘.');
      throw new Error('Invalid work calendar date.');
    }
    const times = validateWorkCategoryTimes(
      startTime,
      endTime,
      endsNextDay,
    );
    if (!times) {
      throw createHandledCalendarError('Invalid work todo times.');
    }

    const payload = {
      todoId,
      workText: nextCategory.name || target.text || '',
      memo: nextMemo,
      dateKey: nextDateKey,
      startTime: times.startTime,
      endTime: times.endTime,
      endsNextDay: times.endsNextDay,
      categoryId: nextCategory.id,
    };
    try {
      await updateTodo(payload);
    } catch (error) {
      alert('일정 저장에 실패했어. 잠시 후 다시 시도해줘.');
      throw createHandledCalendarError('Work calendar save failed.');
    }
    if (!Object.values(state.store).some((todos) => todos.some((todo) => todo.id === todoId))) return;
    storeSavedTodo({
      ...target,
      text: payload.workText,
      memo: nextMemo,
      date: nextDateKey,
      type: nextCategory.slug,
      categoryId: nextCategory.id,
      startTime: times.startTime,
      endTime: times.endTime,
      endsNextDay: times.endsNextDay,
      hasTimeOverride: true,
    }, sourceDateKey);
    state.group?.markBackupNeeded?.();
    state.selectedDateKey = nextDateKey;
    const [year, month] = nextDateKey.split('-').map(Number);
    state.viewDate = new Date(year, month - 1, 1);
    renderAll();
    void state.group?.refresh?.()?.catch((error) => {
      console.error('[work-calendar] group refresh after edit failed:', error);
    });
    refreshGroupBackupNeeded({ keepConfirmed: true });
  }

  function openTodoDetail(todo, opener) {
    if (deletions.has(todo) || isReadonlySharedPersonalDetail(todo, state.userId)) return;
    const category = getCategoryByTodo(todo, state.categories);
    const times = resolveWorkCalendarTimeRange({ todo, category });
    openCalendarDetailSheet({
      calendarType: 'work',
      mode: 'edit',
      title: '업무 일정',
      opener,
      fields: getWorkEntryFields({
        categoryId: getTodoCategorySelectValue(todo, state.categories),
        memo: todo.memo || '',
        dateKey: todo.date || state.selectedDateKey,
        startTime: times.startTime,
        endTime: times.endTime,
        endsNextDay: times.endsNextDay,
      }),
      onSave: async (values) => {
        const nextCategory =
          state.categories.find((item) => item.id === values.categoryId) ||
          category ||
          getFallbackCategory(state.categories);
        await saveTodoEdit(todo, {
          memo: values.memo,
          category: nextCategory,
          dateKey: values.date,
          startTime: normalizeCalendarTime(values.workStart),
          endTime: normalizeCalendarTime(values.workEnd),
          endsNextDay: values.workEndsNextDay === 'true',
        });
      },
      onDelete: () => deleteTodo(todo.id, todo.date),
    });
  }

  function getWorkEntryFields({
    categoryId = '',
    memo = '',
    dateKey = state.selectedDateKey,
    startTime = '',
    endTime = '',
    endsNextDay = false,
  } = {}) {
    const normalizedStartTime = normalizeCalendarTime(startTime);
    const normalizedEndTime = normalizeCalendarTime(endTime);
    const fields = [];

    function getEndsNextDayField() {
      return fields.find((field) => field.key === 'workEndsNextDay');
    }

    function setEndsNextDay(nextValue) {
      const nextDayField = getEndsNextDayField();
      if (nextDayField?.input) {
        nextDayField.input.value = String(Boolean(nextValue));
      } else if (nextDayField) {
        nextDayField.value = String(Boolean(nextValue));
      }
      fields
        .find((field) => field.key === 'workEnd')
        ?.updateNextDayMarker?.();
    }

    function getEndsNextDay() {
      const nextDayField = getEndsNextDayField();
      const value = nextDayField?.input?.value ?? nextDayField?.value;
      return value === true || value === 'true';
    }

    function syncRequiredNextDay() {
      const startField = fields.find((field) => field.key === 'workStart');
      const endField = fields.find((field) => field.key === 'workEnd');
      const nextStartTime = normalizeCalendarTime(startField?.input?.value);
      const nextEndTime = normalizeCalendarTime(endField?.input?.value);

      if (!nextStartTime || !nextEndTime) {
        setEndsNextDay(false);
      } else if (isOvernightTimeRange(nextStartTime, nextEndTime)) {
        setEndsNextDay(true);
      }
    }

    fields.push(
      {
        key: 'workEndsNextDay',
        type: 'hidden',
        value: String(Boolean(endsNextDay)),
      },
      {
        key: 'categoryId',
        label: '카테고리',
        type: 'select',
        value: categoryId,
        options: state.categories.map((item) => ({
          value: item.id,
          label: item.name,
        })),
        onSettings: openCategoryModal,
        onChange: (nextCategoryId) => {
          const nextCategory = state.categories.find(
            (item) => item.id === nextCategoryId,
          );
          const startField = fields.find((field) => field.key === 'workStart');
          const endField = fields.find((field) => field.key === 'workEnd');
          const {
            startTime: nextStartTime,
            endTime: nextEndTime,
            endsNextDay: nextEndsNextDay,
          } = resolveWorkCalendarTimeRange({ category: nextCategory });

          if (startField?.input) {
            startField.input.value = nextStartTime;
          }
          if (endField?.input) {
            endField.input.value = nextEndTime;
          }
          setEndsNextDay(nextEndsNextDay);
        },
      },
      {
        key: 'date',
        label: '날짜',
        type: 'date',
        value: dateKey,
      },
      {
        key: 'workStart',
        label: '시작',
        type: 'calendar-time',
        value: normalizedStartTime,
        required: true,
        allowEmptyTime: true,
        timePlaceholder: '시작시간 지정',
        onChange: () => syncRequiredNextDay(),
      },
      {
        key: 'workEnd',
        label: '종료',
        type: 'calendar-time',
        value: normalizedEndTime,
        required: true,
        allowEmptyTime: true,
        allowNextDay: true,
        showNextDayMarker: true,
        getNextDay: () => getEndsNextDay(),
        onNextDayChange: (nextValue) => setEndsNextDay(nextValue),
        timePlaceholder: '종료시간 지정',
        onChange: () => syncRequiredNextDay(),
      },
      {
        key: 'memo',
        label: '메모',
        type: 'textarea',
        value: memo,
      },
    );

    return fields;
  }

  function openTodoCreate(opener) {
    const defaultCategory = state.categories[0] || getFallbackCategory(state.categories);
    const defaultTimes = resolveWorkCalendarTimeRange({
      category: defaultCategory,
    });

    openCalendarDetailSheet({
      calendarType: 'work',
      mode: 'create',
      title: '업무 일정 추가',
      submitLabel: '추가',
      submitDisabled: !defaultCategory?.id,
      opener,
      fields: getWorkEntryFields({
        categoryId: defaultCategory?.id || '',
        startTime: defaultTimes.startTime,
        endTime: defaultTimes.endTime,
        endsNextDay: defaultTimes.endsNextDay,
      }),
      onSave: async (values) => {
        await addTodo({
          categoryId: values.categoryId,
          memo: values.memo,
          dateKey: values.date,
          startTime: normalizeCalendarTime(values.workStart),
          endTime: normalizeCalendarTime(values.workEnd),
          endsNextDay: values.workEndsNextDay === 'true',
        });
      },
    });
  }

  function syncOpenCategorySelect(preferredValue = '') {
    const select = document.querySelector(
      ".calendar-entry-sheet[data-calendar-type='work'].is-open " +
        '.calendar-entry-sheet__category-actions select',
    );
    if (!select) return;

    renderCategorySelect(
      select,
      state.categories,
      preferredValue || select.value,
    );
  }

  async function reorderCategories(ids) {
    const selectedCategoryId = typeSelect.value;
    try {
      state.categories = await persistCategoryOrder({
        client: supabase,
        table: CATEGORY_TABLE_NAME,
        userId: state.userId,
        categories: state.categories,
        ids,
      });
    } catch (error) {
      try { state.categories = await fetchUserCategories(state.userId); }
      catch { /* Keep the last known order while offline. */ }
      renderCategorySelect(typeSelect, state.categories, selectedCategoryId);
      error.categoryOrder = state.categories.map((category) => String(category.id));
      throw error;
    }
    // Newly added entries follow the first category after a successful reorder.
    renderCategorySelect(typeSelect, state.categories, state.categories[0]?.id || '');
    syncReorderedCategorySelection({
      calendarType: 'work', categories: state.categories, renderSelect: renderCategorySelect,
    });
    scheduleCalendarWidgetRefresh();
    refreshGroupBackupNeeded();
  }

  async function saveCategory({
    category,
    name,
    color,
    startTime,
    endTime,
  }) {
    const safeName = normalizeCategoryName(name);
    const safeColor = normalizeColor(color);

    if (!safeName) {
      alert('카테고리 이름을 입력해줘.');
      throw createHandledCalendarError('Missing work category name.');
    }

    const duplicated = state.categories.some(
      (item) =>
        item.id !== category.id &&
        item.name.trim().toLowerCase() === safeName.toLowerCase(),
    );

    if (duplicated) {
      alert('이미 같은 이름의 카테고리가 있어.');
      throw createHandledCalendarError('Duplicated work category name.');
    }

    const times = validateWorkCategoryTimes(startTime, endTime);
    if (!times) {
      throw createHandledCalendarError('Invalid work category times.');
    }

    try {
      const updatedCategory = await updateCategory({
        categoryId: category.id,
        name: safeName,
        color: safeColor,
        startTime: times.startTime,
        endTime: times.endTime,
      });

      const selectedCategoryId = typeSelect.value;

      state.categories = state.categories.map((item) =>
        item.id === updatedCategory.id ? updatedCategory : item,
      );

      await refreshCategories(selectedCategoryId);
      renderAll();
    } catch (error) {
      alert('카테고리 수정에 실패했어. 잠시 후 다시 시도해줘.');
      throw error;
    } finally {
      refreshGroupBackupNeeded();
    }
  }

  async function removeCategory(category) {
    if (!category || category.is_default) {
      alert('기본 카테고리는 삭제할 수 없어.');
      return;
    }

    const fallback = getFallbackCategory(state.categories);

    if (!fallback?.id || fallback.id === category.id) {
      alert('삭제 후 이동할 기본 카테고리를 찾지 못했어.');
      return;
    }

    const ok = window.confirm(
      `"${category.name}" 카테고리를 삭제할까?\n이 카테고리를 쓰던 업무 일정은 "${fallback.name}" 카테고리로 이동돼.`,
    );

    if (!ok) return;

    try {
      await moveTodosToCategory({
        userId: state.userId,
        fromCategoryId: category.id,
        toCategory: fallback,
      });

      await deleteCategoryById(category.id);

      state.categories = state.categories.filter(
        (item) => item.id !== category.id,
      );

      Object.values(state.store).forEach((todos) => {
        todos.forEach((todo) => {
          if (todo.categoryId === category.id) {
            todo.categoryId = fallback.id;
            todo.type = fallback.slug;
          }
        });
      });

      renderAll();
    } catch (error) {
      alert('카테고리 삭제에 실패했어. 잠시 후 다시 시도해줘.');
    } finally {
      refreshGroupBackupNeeded();
    }
  }

  function openRepeatModal() {
    if (!repeatToggle || !repeatPanel) return;

    if (categoryPanel && !categoryPanel.hidden) {
      closeCategoryModal();
    }

    repeatPanel.hidden = false;
    repeatToggle.setAttribute('aria-expanded', 'true');
    document.body.classList.add('work-repeat-modal-open');

    window.setTimeout(() => {
      repeatStartInput?.focus();
    }, 0);
  }

  function closeRepeatModal({ restoreFocus = true } = {}) {
    if (!repeatToggle || !repeatPanel) return;

    repeatPanel.hidden = true;
    repeatToggle.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('work-repeat-modal-open');

    if (restoreFocus) {
      repeatToggle.focus();
    }
  }

  function openCategoryModal() {
    if (!categoryToggle || !categoryPanel) return;

    if (repeatPanel && !repeatPanel.hidden) {
      closeRepeatModal({ restoreFocus: false });
    }

    categoryPanel.hidden = false;
    categoryToggle.setAttribute('aria-expanded', 'true');
    document.body.classList.add('work-category-modal-open');

    window.setTimeout(() => {
      categoryNameInput?.focus();
    }, 0);
  }

  function closeCategoryModal() {
    if (!categoryToggle || !categoryPanel) return;

    categoryPanel.hidden = true;
    categoryToggle.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('work-category-modal-open');
    categoryToggle.focus();
  }

  state.onSelect = selectDate;
  state.onSelectGroupEvent = selectGroupEvent;

  state.group = await initCalendarGroupBar({
    calendarType: 'work',
    userId: user.id,
    userNickname: getNicknameValue(user),
    initialGroup,
    isCurrent,
    pageRoot,
    getViewDate: () => state.viewDate,
    onEnterGroup: (view) => Object.assign(state, view),
    renderAll,
    onModeChange: reloadStoreForMode,
    runCalendarLoad: loadingController?.runLatest,
  });
  if (!isCurrent()) return;

  async function changeMonth(offset) {
    state.viewDate = new Date(
      state.viewDate.getFullYear(),
      state.viewDate.getMonth() + offset,
      1,
    );

    renderPageCalendar(state);
    try {
      await state.group?.refresh?.({ reason: 'month-navigation' });
    } catch (error) {
      console.error('[work-calendar] month load failed:', error);
    }
  }

  const monthSwipe = enableCalendarMonthSwipe({
    target: monthSwipeTarget,
    onNavigate: changeMonth,
    createMonthPreview: (offset) => {
      const preview = monthSwipeTarget.cloneNode(false);
      const viewDate = new Date(
        state.viewDate.getFullYear(),
        state.viewDate.getMonth() + offset,
        1,
      );
      renderPageCalendar(state, {
        monthLabel: null,
        grid: preview,
        selectedDate: null,
        viewDate,
        updatePageLabels: false,
      });
      return preview;
    },
  });

  prevBtn.addEventListener('click', () => {
    void monthSwipe.navigate(-1);
  });

  nextBtn.addEventListener('click', () => {
    void monthSwipe.navigate(1);
  });

  async function addTodo({
    categoryId = '',
    memo = '',
    dateKey = state.selectedDateKey,
    startTime,
    endTime,
    endsNextDay,
  } = {}) {
    if (!isValidDateKey(dateKey)) {
      alert('올바른 날짜를 선택해줘.');
      throw new Error('Invalid work calendar date.');
    }
    const requestedTimes =
      typeof startTime === 'undefined' && typeof endTime === 'undefined'
        ? null
        : validateWorkCategoryTimes(startTime, endTime, endsNextDay);
    if (
      (typeof startTime !== 'undefined' || typeof endTime !== 'undefined') &&
      !requestedTimes
    ) {
      throw createHandledCalendarError('Invalid work todo times.');
    }
    if (state.isAddingTodo) {
      throw createHandledCalendarError('Work todo save in progress.');
    }

    const safeMemo = String(memo || '').trim();
    setTodoAdding(true);

    let nextTodo;
    try {
      const category = getCachedCategory(categoryId);

      if (!category?.id) {
        alert('근무형태를 선택해줘.');
        throw createHandledCalendarError('A work category is required.');
      }
      const times = requestedTimes || resolveWorkCalendarTimeRange({ category });

      nextTodo = await insertTodo({
        userId: state.userId,
        dateKey,
        memo: safeMemo,
        startTime: times.startTime,
        endTime: times.endTime,
        endsNextDay: times.endsNextDay,
        category,
      });
    } catch (error) {
      if (!error?.calendarUserHandled) {
        alert('업무 일정 추가에 실패했어. 잠시 후 다시 시도해줘.');
      }
      throw error;
    } finally {
      setTodoAdding(false);
    }

    storeSavedTodo(nextTodo);
    state.group?.markBackupNeeded?.();
    state.selectedDateKey = dateKey;
    const [year, month] = dateKey.split('-').map(Number);
    state.viewDate = new Date(year, month - 1, 1);
    memoInput.value = '';
    autoResizeTextarea(memoInput);

    renderAll();
    void state.group?.refresh?.()?.catch((error) => {
      console.error('[work-calendar] group refresh after add failed:', error);
    });
    return nextTodo;
  }

  entrySheetOpen?.addEventListener('click', () => {
    openTodoCreate(entrySheetOpen);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    try {
      await addTodo({
        categoryId: typeSelect.value,
        memo: memoInput.value,
      });
    } catch {
      // addTodo에서 사용자 안내와 상태 복원을 처리한다.
    }
  });

  memoInput.addEventListener('input', () => {
    autoResizeTextarea(memoInput);
  });

  repeatForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    await applyWorkRepeatPattern({
      patternStartKey: repeatStartInput?.value || '',
      patternEndKey: repeatEndInput?.value || '',
      repeatUntilKey: repeatUntilInput?.value || '',
      overwrite: repeatOverwriteInput?.checked === true,
    });
  });

  if (repeatToggle && repeatPanel) {
    repeatToggle.addEventListener('click', () => {
      if (repeatPanel.hidden) {
        openRepeatModal();
        return;
      }

      closeRepeatModal();
    });

    repeatPanel.addEventListener('click', (event) => {
      if (event.target !== repeatPanel) return;
      closeRepeatModal();
    });
  }

  repeatClose?.addEventListener('click', () => {
    closeRepeatModal();
  });

  repeatCancel?.addEventListener('click', () => {
    closeRepeatModal();
  });

  if (categoryToggle && categoryPanel) {
    categoryToggle.addEventListener('click', () => {
      if (categoryPanel.hidden) {
        openCategoryModal();
        return;
      }

      closeCategoryModal();
    });

    categoryPanel.addEventListener('click', (event) => {
      if (event.target !== categoryPanel) return;
      closeCategoryModal();
    });
  }

  categoryClose?.addEventListener('click', () => {
    closeCategoryModal();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;

    if (repeatPanel && !repeatPanel.hidden) {
      closeRepeatModal();
      return;
    }

    if (categoryPanel && !categoryPanel.hidden) {
      closeCategoryModal();
    }
  });

  if (categoryPalette && categoryColorInput) {
    initCategoryColorInput(categoryColorInput);
    renderCategoryPalette({
      root: categoryPalette,
      colorInput: categoryColorInput,
    });

    categoryColorInput.addEventListener('input', () => {
      renderCategoryPalette({
        root: categoryPalette,
        colorInput: categoryColorInput,
      });
    });
  }

  if (categoryStartTimeInput && categoryEndTimeInput) {
    setWorkCategoryTimeInputValue(categoryStartTimeInput, '', {
      emptyLabel: '시작시간 지정',
    });
    setWorkCategoryTimeInputValue(categoryEndTimeInput, '', {
      emptyLabel: '종료시간 지정',
      isEnd: true,
    });

    bindWorkCategoryTimeInput({
      input: categoryStartTimeInput,
      getStartTime: () => categoryStartTimeInput.dataset.time,
      emptyLabel: '시작시간 지정',
      ariaLabel: '새 업무 카테고리 시작시간 선택',
      onChange: (nextTime) => {
        if (!nextTime) {
          setWorkCategoryTimeInputValue(categoryEndTimeInput, '', {
            emptyLabel: '종료시간 지정',
            isEnd: true,
          });
          return;
        }
        setWorkCategoryTimeInputValue(
          categoryEndTimeInput,
          categoryEndTimeInput.dataset.time,
          {
            emptyLabel: '종료시간 지정',
            isEnd: true,
            startTime: nextTime,
          },
        );
      },
    });
    bindWorkCategoryTimeInput({
      input: categoryEndTimeInput,
      getStartTime: () => categoryStartTimeInput.dataset.time,
      isEnd: true,
      emptyLabel: '종료시간 지정',
      ariaLabel: '새 업무 카테고리 종료시간 선택',
    });
  }

  if (categoryForm && categoryNameInput && categoryColorInput) {
    let isAddingCategory = false;
    categoryForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isAddingCategory) return;

      const name = normalizeCategoryName(categoryNameInput.value);
      const color = normalizeColor(readCategoryColor(categoryColorInput));
      const times = validateWorkCategoryTimes(
        categoryStartTimeInput?.dataset.time,
        categoryEndTimeInput?.dataset.time,
      );

      if (!name) {
        categoryNameInput.focus();
        return;
      }
      if (!times) return;

      const duplicated = state.categories.some(
        (category) => category.name.trim().toLowerCase() === name.toLowerCase(),
      );

      if (duplicated) {
        alert('이미 같은 이름의 카테고리가 있어.');
        categoryNameInput.focus();
        return;
      }

      const submitButton = categoryForm.querySelector('[type="submit"]');
      isAddingCategory = true;
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = '추가 중';
      }

      try {
        const nextCategory = await insertCategory({
          userId: state.userId,
          name,
          color,
          startTime: times.startTime,
          endTime: times.endTime,
          sortOrder: nextCategorySortOrder(state.categories),
        });

        state.categories = sortCategories([...state.categories, nextCategory]);
        typeSelect.value = nextCategory.id;
        categoryNameInput.value = '';
        setCategoryColor(categoryColorInput, '#eaffd7');
        setWorkCategoryTimeInputValue(categoryStartTimeInput, '', {
          emptyLabel: '시작시간 지정',
        });
        setWorkCategoryTimeInputValue(categoryEndTimeInput, '', {
          emptyLabel: '종료시간 지정',
          isEnd: true,
        });

        renderAll();
        syncOpenCategorySelect(nextCategory.id);

        renderCategoryPalette({
          root: categoryPalette,
          colorInput: categoryColorInput,
        });
      } catch (error) {
        alert('카테고리 추가에 실패했어. 이름 중복 여부를 확인해줘.');
      } finally {
        refreshGroupBackupNeeded();
        isAddingCategory = false;
        if (submitButton?.isConnected) {
          submitButton.disabled = false;
          submitButton.textContent = '추가';
        }
      }
    });
  }

  renderAll();
}

export async function initWorkCalendar() {
  const previewRoot = document.getElementById('workCalendarPreview');
  const pageRoot = document.getElementById('workCalendarPage');
  const loadingRegion = document.getElementById('workCalendarLoadingRegion');

  if (!previewRoot && !pageRoot) return;

  bindPreviewLinkLoginGuard();
  const loadingController = loadingRegion
    ? createCalendarLoadingController({ root: loadingRegion })
    : null;

  const initialize = async ({ isCurrent = () => true } = {}) => {
    const [user] = await Promise.all([getCurrentUser(), loadCalendarGroupsModule()]);
    if (!isCurrent()) return;

    await Promise.all([
      renderPreviewCalendar(user),
      initPageCalendar(loadingController, user, isCurrent),
    ]);
  };

  try {
    if (loadingController) {
      await loadingController.runLatest(initialize, {
        key: 'work:initial-load',
      });
    } else {
      await initialize();
    }
  } catch (error) {
    console.error('[work-calendar] init failed:', error);
    if (previewRoot) {
      previewRoot.replaceChildren();
      const message = document.createElement('p');
      message.className = 'work-calendar-mini__empty';
      message.textContent = '캘린더를 불러오지 못했어요. 새로고침 후 다시 확인해줘.';
      previewRoot.append(message);
      renderPreviewSummary('work', { status: 'error' });
    }

    if (pageRoot) {
      alert('업무 캘린더를 불러오지 못했어. 잠시 후 다시 시도해줘.');
    }
  }
}
