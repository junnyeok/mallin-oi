import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [workSchema, workTimeMigration, repeatMigration] = await Promise.all([
  readFile(new URL('../supabase-SQLEditor/calendar-work.sql', import.meta.url), 'utf8'),
  readFile(new URL('../supabase/migrations/20260827000000_work_calendar_explicit_next_day.sql', import.meta.url), 'utf8'),
  readFile(new URL('../supabase/migrations/20261130000000_work_calendar_repeat_atomic.sql', import.meta.url), 'utf8'),
]);
const multipleWorkMigration = '20261204000000_work_calendar_multiple_schedules.sql';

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
    create table public.calendar_groups(
      id uuid primary key,
      allow_study boolean not null default true,
      allow_work boolean not null default true,
      allow_event boolean not null default true
    );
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
    order by user_id, work_date, id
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

function readMigration(name) {
  return readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
}

async function enableMultipleWorkSchedules(db) {
  const [basePaste, categoryTargets, scheduleConflicts, multipleSchedules] = await Promise.all([
    readMigration('20260731010000_calendar_category_merge_paste.sql'),
    readMigration('20260731020000_calendar_category_merge_paste_lint_fix.sql'),
    readMigration('20260803000000_calendar_paste_schedule_conflicts.sql'),
    readMigration(multipleWorkMigration),
  ]);
  await db.exec(`
    create table public.calendar_group_members (
      group_id uuid not null,
      user_id uuid not null,
      status text not null default 'active'
    );
    create table public.calendar_group_shared_events (
      group_id uuid not null,
      user_id uuid not null,
      calendar_type text not null default 'work',
      event_date date not null,
      title text not null,
      memo text not null default '',
      color text,
      payload jsonb not null default '{}'::jsonb,
      backed_up_at timestamptz not null default now(),
      created_at timestamptz not null default now()
    );
  `);
  await db.exec(basePaste);
  await db.exec(categoryTargets);
  await db.exec(scheduleConflicts);
  await db.exec(multipleSchedules);
}

function applyRepeat(db, overwrite, rows = repeatRows()) {
  return db.query('select public.apply_work_calendar_repeat($1::date, $2::date, $3::jsonb, $4::boolean)', [
    startDate, endDate, JSON.stringify(rows), overwrite,
  ]);
}

function editTodo(db, id, categoryId = ownerCategory) {
  return db.query(`
    select public.update_work_calendar_todo($1, '이동한 일정', '수정 메모', $2, '18:00', '20:00', $3, true)
  `, [id, startDate, categoryId]);
}

test('업무 다중 일정 전환은 기존 행을 보존하고 등록과 날짜 이동을 개별 일정 단위로 처리한다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  const initialRows = await readTodos(db);
  await enableMultipleWorkSchedules(db);
  await db.exec(await readMigration(multipleWorkMigration));
  assert.deepEqual(await readTodos(db), initialRows);

  const moved = initialRows.find(row => row.work_text === '원본 기간');
  const other = initialRows.find(row => row.user_id === otherId);
  await db.exec('set role anon');
  await assert.rejects(editTodo(db, moved.id), /permission denied for function/);
  await useOwnerRole(db);
  await assert.rejects(editTodo(db, other.id), /본인 소유의 일정/);
  await assert.rejects(editTodo(db, moved.id, otherCategory), /사용할 수 없는 카테고리/);
  await db.query('insert into public.work_calendar_todos(user_id, work_date, work_text) values ($1, $2, $3)', [
    ownerId, startDate, '같은 날짜의 새 일정',
  ]);
  await editTodo(db, moved.id);
  const saved = await readTodos(db);
  assert.equal(saved.filter(row => row.work_date === startDate).length, 3);
  assert.deepEqual(saved.find(row => row.id === moved.id), {
    ...moved,
    work_date: startDate,
    work_type: 'night',
    category_id: ownerCategory,
    work_text: '이동한 일정',
    memo: '수정 메모',
    start_time: '18:00:00',
    end_time: '20:00:00',
    ends_next_day: true,
    has_time_override: true,
  });
});

test('업무 다중 반복근무는 추가 모드에서 기존 일정을 유지하며 덮어쓰기 실패 시 전부 복구한다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  await enableMultipleWorkSchedules(db);
  const initialRows = await readTodos(db);
  const [first, second] = repeatRows();
  const repeatedRows = [first, { ...second, work_date: first.work_date }, second];

  await db.exec('set role anon');
  await assert.rejects(applyRepeat(db, false), /permission denied for function/);
  await db.exec('set role authenticated');
  await assert.rejects(applyRepeat(db, false), /로그인이 필요합니다/);
  await useOwnerRole(db);
  await assert.rejects(applyRepeat(db, null), /덮어쓰기 여부/);
  await assert.rejects(applyRepeat(db, true, [first, { ...second, category_id: otherCategory }]), /날짜 또는 카테고리/);
  await applyRepeat(db, false, repeatedRows);
  await db.exec('reset role');
  const appended = await readTodos(db);
  assert.equal(appended.length, initialRows.length + repeatedRows.length);
  assert.deepEqual(appended.filter(row => initialRows.some(previous => previous.id === row.id)), initialRows);
  assert.equal(appended.filter(row => row.user_id === ownerId && row.work_date === startDate).length, 3);

  await useOwnerRole(db);
  await assert.rejects(applyRepeat(db, true, [first, { ...second, work_text: '' }]), /work_calendar_todos_text_check/);
  await db.exec('reset role');
  assert.deepEqual(await readTodos(db), appended);

  await useOwnerRole(db);
  await applyRepeat(db, true, repeatedRows);
  await db.exec('reset role');
  const saved = await readTodos(db);
  const inTarget = row => row.user_id === ownerId && row.work_date >= startDate && row.work_date <= endDate;
  assert.deepEqual(saved.filter(row => !inTarget(row)), initialRows.filter(row => !inTarget(row)));
  assert.deepEqual(saved.filter(inTarget).map(row => row.work_date), [startDate, startDate, endDate]);
});

test('그룹 업무 붙여넣기는 하루에 여러 백업 일정을 추가하거나 교체하고 같은 요청은 한 번 처리한다', databaseTest, async (t) => {
  const db = await setupDatabase(t);
  await enableMultipleWorkSchedules(db);
  const groupId = '00000000-0000-4000-8000-000000000201';
  const mergeId = '00000000-0000-4000-8000-000000000301';
  const overwriteId = '00000000-0000-4000-8000-000000000302';
  await db.query('insert into public.calendar_groups(id) values ($1)', [groupId]);
  await db.query('insert into public.calendar_group_members(group_id, user_id) values ($1, $2), ($1, $3)', [groupId, ownerId, otherId]);
  await db.query(`
    insert into public.calendar_group_shared_events(group_id, user_id, event_date, title, payload) values
      ($1, $2, $3, '다른 회원 첫 일정', '{"categoryName":"그룹근무"}'),
      ($1, $2, $3, '다른 회원 둘째 일정', '{"categoryName":"그룹근무"}')
  `, [groupId, otherId, startDate]);
  await useOwnerRole(db);

  const paste = async (action, operationId, resolutions = []) => {
    const { rows: [result] } = await db.query(`
      select inserted_count, overwritten_count, retained_count, conflict_date_count
      from public.paste_group_calendar_backup_to_my_calendar($1, 'work', $2, $3::text, $4, $5, $6, $7)
    `, [groupId, otherId, action, startDate, endDate, operationId, JSON.stringify(resolutions)]);
    return result;
  };
  const merged = { inserted_count: 2, overwritten_count: 0, retained_count: 1, conflict_date_count: 1 };
  assert.deepEqual(await paste('merge', mergeId), merged);
  assert.deepEqual(await paste('merge', mergeId), merged);
  assert.equal((await readTodos(db)).filter(row => row.work_date === startDate).length, 3);

  assert.deepEqual(await paste('overwrite', overwriteId, [{ sourceCategoryKey: 'legacy:그룹근무', action: 'keep' }]), {
    inserted_count: 2, overwritten_count: 3, retained_count: 0, conflict_date_count: 1,
  });
  const saved = await readTodos(db);
  assert.deepEqual(saved.filter(row => row.work_date === startDate).map(row => row.work_text).sort(), [
    '다른 회원 둘째 일정', '다른 회원 첫 일정',
  ]);
  assert.ok(saved.some(row => row.work_text === '빈 패턴 날짜의 기존 일정'));
});
