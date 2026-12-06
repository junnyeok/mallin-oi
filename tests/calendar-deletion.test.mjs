import assert from 'node:assert/strict';
import test from 'node:test';

import { createCalendarDeletionQueue } from '../assets/js/modules/calendar-deletion.js';

function makeRequest() {
  const { promise, resolve, reject } = Promise.withResolvers();
  return { request: () => promise, resolve, reject };
}

test('삭제 확인 즉시 화면에서만 숨기고 서버 응답 후 저장 목록을 갱신한다', async () => {
  const target = { id: 'selected' };
  const other = { id: 'other' };
  const dateKey = '2026-12-06';
  const store = { [dateKey]: [target, other] };
  const renders = [];
  const queue = createCalendarDeletionQueue({
    onChange: () => renders.push(queue.visibleStore(store)[dateKey]),
  });
  const write = makeRequest();
  const operation = {
    request: write.request,
    commit: () => { store[dateKey] = store[dateKey].filter((item) => item.id !== target.id); },
    onError: assert.fail,
  };

  assert.equal(queue.start(target, operation), true);
  assert.equal(queue.start(target, operation), false);
  assert.deepEqual(renders, [[other]]);
  assert.deepEqual(store[dateKey], [target, other]);

  write.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(renders, [[other], [other]]);
  assert.deepEqual(store[dateKey], [other]);
  assert.equal(queue.has(target), false);
});

test('기간 일정 삭제 중에 다시 읽은 데이터도 숨기며 실패한 기간만 복원한다', async () => {
  const first = { id: 'first', eventRangeId: 'range' };
  const second = { id: 'second', eventRangeId: 'range' };
  const other = { id: 'other' };
  const firstDate = '2026-12-06';
  const secondDate = '2026-12-07';
  let store = { [firstDate]: [first, other], [secondDate]: [second] };
  const errors = [];
  const rangeWrite = makeRequest();
  const singleWrite = makeRequest();
  const queue = createCalendarDeletionQueue({
    getKey: (todo) => todo.eventRangeId || todo.id,
    onChange: () => {},
  });
  assert.equal(queue.start(first, { request: rangeWrite.request, commit: assert.fail, onError: (error) => errors.push(error) }), true);
  assert.equal(queue.has(second), true);
  assert.equal(queue.start(other, {
    request: singleWrite.request,
    commit: () => { store[firstDate] = store[firstDate].filter((item) => item.id !== other.id); },
    onError: assert.fail,
  }), true);
  const updatedSecond = { ...second, memo: '재조회한 최신 일정' };
  store = { ...store, [secondDate]: [updatedSecond] };
  assert.deepEqual(queue.visibleStore(store), {});

  singleWrite.resolve();
  await new Promise(setImmediate);
  const failure = new Error('삭제 요청 실패');
  rangeWrite.reject(failure);
  await new Promise(setImmediate);
  assert.deepEqual(errors, [failure]);
  assert.deepEqual(queue.visibleStore(store), { [firstDate]: [first], [secondDate]: [updatedSecond] });
});
