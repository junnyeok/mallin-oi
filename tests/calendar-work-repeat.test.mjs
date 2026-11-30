import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [workSchema, workTimeMigration, repeatMigration] = await Promise.all([
  readFile(new URL('../supabase-SQLEditor/calendar-work.sql', import.meta.url), 'utf8'),
  readFile(new URL('../supabase/migrations/20260827000000_work_calendar_explicit_next_day.sql', import.meta.url), 'utf8'),
  readFile(new URL('../supabase/migrations/20261130000000_work_calendar_repeat_atomic.sql', import.meta.url), 'utf8'),
]);

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (process.env.PGLITE_MODULE_PATH || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}

const databaseTest = {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for local PostgreSQL validation',
};

const ownerId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';
const ownerCategory = '00000000-0000-4000-8000-000000000101';
const otherCategory = '00000000-0000-4000-8000-000000000102';
const startDate = '2026-12-01';
const endDate = '2026-12-03';

function repeatRows() {
  return [
    {
      work_date: startDate,
      work_type: 'night',
      category_id: ownerCategory,
      work_text: '야간',
      memo: '반복 메모',
      start_time: '18:00',
      end_time: '20:00',
      ends_next_day: true,
    },
    {
      work_date: endDate,
      work_type: 'legacy',
      category_id: null,
      work_text: '카테고리 삭제 전 일정',
      memo: '',
      start_time: null,
      end_time: null,
      ends_next_day: false,
    },
  ];
}

async function setupDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create schema auth;
    create role anon;
    create role authenticated;
    grant usage on schema auth to anon, authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table auth.users(id uuid primary key);
    create table public.calendar_groups(id uuid primary key);
  `);
  await db.exec(workSchema);
  await db.exec(workTimeMigration);
  await db.exec(`
    create unique index work_calendar_todos_user_date_uidx
      on public.work_calendar_todos(user_id, work_date);
    grant select on public.work_calendar_categories to authenticated;
    grant select, insert, update, delete on public.work_calendar_todos to authenticated;
    insert into auth.users values ('${ownerId}'), ('${otherId}');
    insert into public.work_calendar_categories(id, user_id, name, slug) values
      ('${ownerCategory}', '${ownerId}', '야간', 'night'),
      ('${otherCategory}', '${otherId}', '다른 회원 근무', 'other');
    insert into public.work_calendar_todos(user_id, work_date, work_text, is_done) values
      ('${ownerId}', '2026-11-30', '원본 기간', true),
      ('${ownerId}', '${startDate}', '대체할 일정', true),
      ('${ownerId}', '2026-12-02', '빈 패턴 날짜의 기존 일정', true),
      ('${ownerId}', '2026-12-04', '적용 기간 이후', true),
      ('${otherId}', '${startDate}', '다른 회원 일정', true),
      ('${otherId}', '2026-12-02', '다른 회원의 빈 패턴 날짜 일정', true);
  `);
  await db.exec(repeatMigration);
  return db;
}

async function useOwnerRole(db) {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [ownerId]);
}

function replaceRepeat(db, rows = repeatRows(), start = startDate, end = endDate) {
  return db.query('select public.replace_work_calendar_repeat($1::date, $2::date, $3::jsonb)', [start, end, JSON.stringify(rows)]);
}

async function readTodos(db) {
  const { rows } = await db.query(`
    select id, user_id, work_date::text, work_type, category_id, work_text, memo,
           start_time::text, end_time::text, ends_next_day, has_time_override, is_done
    from public.work_calendar_todos
    order by user_id, work_date
  `);
  return rows;
}

test('업무 반복근무는 적용 범위를 교체하고 빈 패턴 날짜를 비우며 다른 계정을 보존한다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  const initialRows = await readTodos(db);
  await useOwnerRole(db);
  await replaceRepeat(db);
  await db.exec('reset role');

  const savedRows = await readTodos(db);
  const inTarget = (row) => row.user_id === ownerId && row.work_date >= startDate && row.work_date <= endDate;
  assert.deepEqual(savedRows.filter(row => !inTarget(row)), initialRows.filter(row => !inTarget(row)));
  assert.deepEqual(savedRows.filter(inTarget).map(({ id, user_id, ...row }) => row), [
    {
      ...repeatRows()[0],
      start_time: '18:00:00',
      end_time: '20:00:00',
      has_time_override: true,
      is_done: false,
    },
    { ...repeatRows()[1], has_time_override: true, is_done: false },
  ]);
});

test('업무 반복근무 삽입 중 오류가 나면 기존 일정 전체를 유지하고 재시도할 수 있다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  const initialRows = await readTodos(db);
  await db.exec(`
    create function public.fail_repeat_insert() returns trigger language plpgsql as $$
    begin
      if new.work_date = '${endDate}' then
        raise exception 'forced repeat insert failure';
      end if;
      return new;
    end;
    $$;
    create trigger fail_repeat_insert after insert on public.work_calendar_todos
      for each row execute function public.fail_repeat_insert();
  `);
  await useOwnerRole(db);
  await assert.rejects(replaceRepeat(db), /forced repeat insert failure/);
  await db.exec('reset role');
  assert.deepEqual(await readTodos(db), initialRows);

  await db.exec('drop trigger fail_repeat_insert on public.work_calendar_todos');
  await useOwnerRole(db);
  await replaceRepeat(db);
  await replaceRepeat(db);
  const saved = await readTodos(db);
  assert.deepEqual(saved.map(row => row.work_date), ['2026-11-30', startDate, endDate, '2026-12-04']);
});

test('업무 반복근무는 잘못된 범위·중복 날짜·다른 계정 카테고리·비로그인 요청을 거부한다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  const initialRows = await readTodos(db);
  await db.exec('set role anon');
  await assert.rejects(replaceRepeat(db), /permission denied for function/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(replaceRepeat(db));

  await useOwnerRole(db);
  const [first, second] = repeatRows();
  await assert.rejects(replaceRepeat(db, [first, second], endDate, startDate));
  await assert.rejects(replaceRepeat(db, [first, { ...second, work_date: '2026-12-04' }]));
  await assert.rejects(replaceRepeat(db, [first, { ...second, work_date: first.work_date }]));
  await assert.rejects(replaceRepeat(db, [first, { ...second, category_id: otherCategory }]));

  await db.exec('reset role');
  assert.deepEqual(await readTodos(db), initialRows);
});
