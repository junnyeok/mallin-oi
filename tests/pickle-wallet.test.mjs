import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatPickleChange,
  formatPickleNumber,
  getSeoulDateKey,
  getSeoulDayRange,
  loadPickleWallet,
  summarizeTodayPickles,
} from '../assets/js/modules/pickle-wallet.js';

test('오늘의 피클 내역은 자정 기준 한국 시간 범위로 조회한다', () => {
  const now = new Date('2026-12-19T15:01:00Z');
  assert.equal(getSeoulDateKey(now), '2026-12-20');
  assert.deepEqual(getSeoulDayRange(now), {
    dateKey: '2026-12-20',
    start: '2026-12-19T15:00:00.000Z',
    end: '2026-12-20T15:00:00.000Z',
  });
});

test('지급일에 실제로 기록된 보너스를 적립액에 포함하고 출석·작성 보상 기준일도 유지한다', () => {
  const entries = [
    { amount: 100, reason_code: 'weekly_attendance_bonus', awarded_on: '2026-12-14' },
    { amount: 10, reason_code: 'attendance', awarded_on: '2026-12-20' },
    { amount: 100, reason_code: 'post_create', awarded_on: '2026-12-20' },
    { amount: 50, reason_code: 'event_grant', awarded_on: '2026-12-20' },
    { amount: -729, reason_code: 'store_purchase', awarded_on: '2026-12-20' },
  ];
  assert.deepEqual(summarizeTodayPickles(entries, '2026-12-20'), {
    earned: 260, spent: 729, attendanceDone: true, postCount: 1,
  });
  assert.equal(formatPickleNumber(6871), '6,871');
  assert.equal(formatPickleChange(260), '+260');
  assert.equal(formatPickleChange(-729), '−729');
  assert.equal(formatPickleNumber(null), '—');
  assert.equal(formatPickleChange(undefined), '—');
});

test('보유 피클은 프로필 잔액을 사용하고 오늘 기록이 많아도 페이지를 이어서 합산한다', async () => {
  const pages = [];
  const rows = Array.from({ length: 501 }, (_, index) => ({ id: index + 1, amount: index === 500 ? -729 : 1 }));
  const client = {
    from(table) {
      if (table === 'profiles') return {
        select(fields) { assert.equal(fields, 'pickles'); return this; },
        eq(column, value) { assert.equal(column, 'id'); assert.equal(value, 'member'); return this; },
        async maybeSingle() { return { data: { pickles: 6871 }, error: null }; },
      };
      assert.equal(table, 'pickle_ledger');
      return {
        select() { return this; },
        eq(column, value) { assert.equal(column, 'user_id'); assert.equal(value, 'member'); return this; },
        gte(column, value) { assert.equal(column, 'created_at'); assert.equal(value, '2026-12-19T15:00:00.000Z'); return this; },
        lt(column, value) { assert.equal(column, 'created_at'); assert.equal(value, '2026-12-20T15:00:00.000Z'); return this; },
        order(column) { assert.equal(column, 'id'); return this; },
        async range(start, end) { pages.push([start, end]); return { data: rows.slice(start, end + 1), error: null }; },
      };
    },
  };
  const result = await loadPickleWallet(client, 'member', new Date('2026-12-20T00:00:00Z'));
  assert.equal(result.balance, 6871);
  assert.deepEqual(pages, [[0, 499], [500, 999]]);
  assert.deepEqual(result.today, { earned: 500, spent: 729, attendanceDone: false, postCount: 0 });
});
