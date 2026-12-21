import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationPath = 'supabase/migrations/20261221020000_monthly_post_awards.sql';
const previousPath = 'supabase/migrations/20260728020000_career_monthly_awards.sql';
const [migration, editor, backup, previous] = await Promise.all([
  readFile(migrationPath, 'utf8'),
  readFile('supabase-SQLEditor/20261221-monthly-post-awards.sql', 'utf8'),
  readFile('supabase-SQLEditor/99_all_backup.sql', 'utf8'),
  readFile(previousPath, 'utf8'),
]);
const previousSchema = previous.slice(
  previous.indexOf('alter table public.pickle_ledger'),
  previous.indexOf('do $schedule_career_monthly_awards$'),
);

test('monthly post migration follows the original award transaction and preserves the cron job', () => {
  assert.equal(migration, editor);
  assert.ok(backup.includes(migration));
  assert.match(migration, /begin;[\s\S]*commit;/i);
  assert.doesNotMatch(migration, /cron\.(schedule|unschedule)|create table/i);
  const start = previous.indexOf('create or replace function public.get_career_monthly_best(');
  const end = previous.indexOf('create or replace function public.run_due_career_monthly_awards()', start);
  const expected = previous.slice(start, end)
    .replace("where post.category = 'career'\n      and not coalesce(post.is_private, false)", 'where not coalesce(post.is_private, false)')
    .replaceAll('매달 베스트 이력', '매달 베스트 게시글');
  assert.ok(migration.includes(expected));
  assert.match(previous, /'\*\/5 3-14 28-31 \* \*'/);
  assert.match(previous, /v_today <> v_last_day or v_seoul_now::time < time '12:00:00'/);
});

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}
const localPostgres = {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for local PostgreSQL validation',
};

const member = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const read = async (db, query, params = []) => (await db.query(query, params)).rows;

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
    as $$select nullif(current_setting('test.uid', true),'')::uuid$$;
    create table public.profiles (
      id uuid primary key references auth.users(id),
      pickles integer not null default 0,
      updated_at timestamptz default now()
    );
    create table public.posts (
      id bigint primary key,
      title text not null,
      category text not null check (category in ('study','work','event','career')),
      author_id uuid not null references auth.users(id),
      author_nickname text not null,
      is_private boolean not null default false,
      views integer not null default 0,
      created_at timestamptz not null,
      media_items jsonb not null default '[]'
    );
    create table public.post_reactions (
      post_id bigint not null references public.posts(id) on delete cascade,
      reaction_type text not null check (reaction_type in ('like','dislike'))
    );
    create table public.post_comments (
      id bigint generated always as identity primary key,
      post_id bigint not null references public.posts(id) on delete cascade
    );
    create table public.pickle_ledger (
      id bigint generated always as identity primary key,
      user_id uuid not null references auth.users(id),
      amount integer not null,
      reason_code text not null,
      reason_label text not null,
      description text not null,
      source_post_id bigint,
      source_comment_id bigint,
      awarded_on date
    );
    grant usage on schema auth to authenticated;
  `);
  await db.exec(previousSchema);
  for (let n = 1; n <= 5; n++) {
    await db.query('insert into auth.users values ($1)', [member(n)]);
    if (n !== 5) await db.query('insert into public.profiles(id) values ($1)', [member(n)]);
  }
  return db;
}

async function post(db, { id, user = 1, category, views = 0, created = '2026-12-15T00:00:00Z', privatePost = false }) {
  const values = [id, 'Post ' + id, member(user), 'Member ' + user, views, created, privatePost];
  if (category === undefined) {
    await db.query(`
      insert into public.posts(id,title,author_id,author_nickname,views,created_at,is_private)
      values($1,$2,$3,$4,$5,$6,$7)
    `, values);
  } else {
    await db.query(`
      insert into public.posts(id,title,author_id,author_nickname,views,created_at,is_private,category)
      values($1,$2,$3,$4,$5,$6,$7,$8)
    `, [...values, category]);
  }
}

async function payout(db, month) {
  const [row] = await read(db, 'select public.execute_career_monthly_awards($1) as count', [month]);
  return Number(row.count);
}

async function awardedState(db) {
  return {
    awards: await read(db, 'select * from public.career_monthly_awards order by award_month, rank_no'),
    runs: await read(db, 'select * from public.career_monthly_award_runs order by award_month'),
    ledger: await read(db, 'select * from public.pickle_ledger order by id'),
    balances: await read(db, 'select * from public.profiles order by id'),
  };
}

async function asMember(db, user, query, params) {
  await db.query("select set_config('test.uid',$1,false)", [member(user)]);
  await db.exec('set role authenticated');
  try {
    return await read(db, query, params);
  } finally {
    await db.exec('reset role');
  }
}

test('completed historical awards remain byte-for-byte identical and retry does not pay again', localPostgres, async t => {
  const db = await fixture(t);
  const created = '2026-11-15T00:00:00Z';
  await post(db, { id: 1, category: 'career', user: 1, views: 40, created });
  await post(db, { id: 2, category: 'career', user: 2, views: 30, created });
  await post(db, { id: 3, category: 'career', user: 3, views: 20, created });
  await post(db, { id: 4, category: 'study', user: 4, views: 500, created });
  assert.equal(await payout(db, '2026-11-01'), 3);
  const before = await awardedState(db);
  assert.deepEqual(before.ledger.map(row => row.reason_label), Array(3).fill('매달 베스트 이력 시상'));
  const categories = await read(db, 'select id,category from public.posts order by id');
  const [runnerBefore] = await read(db, "select pg_get_functiondef('public.run_due_career_monthly_awards()'::regprocedure) as definition");

  await db.exec(migration);
  await db.exec(migration);
  assert.equal(await payout(db, '2026-11-15'), 3);
  assert.deepEqual(await awardedState(db), before);
  assert.deepEqual(await read(db, 'select id,category from public.posts order by id'), categories);
  const [runnerAfter] = await read(db, "select pg_get_functiondef('public.run_due_career_monthly_awards()'::regprocedure) as definition");
  assert.equal(runnerAfter.definition, runnerBefore.definition);

  // Both old and new app clients still understand the existing pending/ack RPC payload.
  const pending = await asMember(db, 1, 'select * from public.get_my_pending_career_awards()');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].reward_amount, 1000);
  const [foreignAck] = await asMember(db, 2, 'select * from public.acknowledge_my_career_award($1,$2)', ['2026-11-01', 1]);
  assert.equal(foreignAck.ok, false);
  const [ack] = await asMember(db, 1, 'select * from public.acknowledge_my_career_award($1,$2)', ['2026-11-01', 1]);
  assert.equal(ack.ok, true);
  const [repeatAck] = await asMember(db, 1, 'select * from public.acknowledge_my_career_award($1,$2)', ['2026-11-01', 1]);
  assert.equal(repeatAck.already_acknowledged, true);
  assert.deepEqual((await awardedState(db)).ledger, before.ledger);
});

test('all public categories count in monthly rank and only the top three receive fixed rewards', localPostgres, async t => {
  const db = await fixture(t);
  await db.exec(migration);
  // Seoul midnight on Dec 1 belongs to December, while Seoul midnight on Jan 1 does not.
  await post(db, { id: 10, user: 1, category: 'study', views: 25, created: '2026-11-30T15:00:00Z' });
  await post(db, { id: 11, user: 2, category: 'work', views: 37 });
  await post(db, { id: 12, user: 3, category: 'event', views: 30 });
  await post(db, { id: 13, user: 4, category: 'career', views: 28 });
  await post(db, { id: 14, user: 1, views: 40 }); // Default category of new uncategorized posts.
  await post(db, { id: 15, user: 4, category: 'general', views: 1000, privatePost: true });
  await post(db, { id: 16, user: 4, category: 'work', views: 1000, created: '2026-11-30T14:59:59Z' });
  await post(db, { id: 17, user: 4, category: 'event', views: 1000, created: '2026-12-31T15:00:00Z' });
  await post(db, { id: 18, user: 5, category: 'career', views: 1000 }); // User has no profile.
  const [general] = await read(db, 'select category from public.posts where id=14');
  assert.equal(general.category, 'general');
  await assert.rejects(post(db, { id: 19, category: 'invalid' }), /posts_category_check/);

  await db.exec(`
    insert into public.post_reactions values (11,'like'),(11,'dislike'),(11,'like'),(12,'like');
    insert into public.post_comments(post_id) values (11),(11),(12),(12);
  `);

  await db.exec('set role anon');
  try {
    const ranked = await read(db, 'select * from public.get_career_monthly_best($1,10)', ['2026-12-21']);
    assert.deepEqual(
      ranked.map(row => [Number(row.rank_no), Number(row.post_id), Number(row.score)]),
      [[1, 11, 42], [2, 14, 40], [3, 12, 33], [4, 13, 28], [5, 10, 25]],
    );
    assert.deepEqual(
      [ranked[0].views, Number(ranked[0].likes_count), Number(ranked[0].fresh_count), Number(ranked[0].comment_count)],
      [37, 2, 1, 2],
    );
  } finally {
    await db.exec('reset role');
  }
  assert.equal(await payout(db, '2026-12-01'), 3);
  const paid = await awardedState(db);
  assert.deepEqual(paid.awards.map(row => [Number(row.post_id), row.reward_amount]), [[11, 1000], [14, 500], [12, 250]]);
  assert.deepEqual(paid.balances.map(row => row.pickles), [500, 1000, 250, 0]);
  assert.deepEqual(paid.ledger.map(row => row.reason_code), Array(3).fill('career_monthly_award'));
  assert.deepEqual(paid.ledger.map(row => row.reason_label), Array(3).fill('매달 베스트 게시글 시상'));
  assert.ok(paid.ledger.every(row => row.description.includes('매달 베스트 게시글')));
  await post(db, { id: 20, user: 4, category: 'general', views: 9999 });
  await db.exec(migration);
  assert.equal(await payout(db, '2026-12-31'), 3);
  assert.deepEqual(await awardedState(db), paid);
  await db.exec('set role authenticated');
  try {
    await assert.rejects(payout(db, '2027-01-01'), /permission denied/);
    await assert.rejects(read(db, 'select * from public.run_due_career_monthly_awards()'), /permission denied/);
  } finally {
    await db.exec('reset role');
  }
});

test('a completed zero-award month stays closed when a late post appears', localPostgres, async t => {
  const db = await fixture(t);
  assert.equal(await payout(db, '2026-10-01'), 0);
  await db.exec(migration);
  await post(db, { id: 1, category: 'general', created: '2026-10-25T00:00:00Z', views: 1000 });
  assert.equal(await payout(db, '2026-10-01'), 0);
  const state = await awardedState(db);
  assert.equal(state.ledger.length, 0);
  assert.equal(state.awards.length, 0);
  assert.deepEqual(state.balances.map(row => row.pickles), [0, 0, 0, 0]);
});
