import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261220010000_post_bookmarks.sql', import.meta.url), 'utf8');
const editor = await readFile(new URL('../supabase-SQLEditor/20261220-post-bookmarks.sql', import.meta.url), 'utf8');
const backup = await readFile(new URL('../supabase-SQLEditor/99_all_backup.sql', import.meta.url), 'utf8');

test('게시글 북마크 SQL 사본은 마이그레이션과 일치한다', () => {
  assert.equal(editor, migration);
  assert.ok(backup.includes(migration));
});

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}

test('회원별 게시글 저장 권한, 중복 저장, 비밀글 제한 및 원본 삭제 연동', {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for local PostgreSQL validation',
}, async () => {
  const db = new PGlite();
  const owner = '00000000-0000-4000-8000-000000000001';
  const other = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function public.account_mfa_legacy_access() returns boolean language sql as
        $$ select current_setting('request.mfa', true) = 'off' $$;
      create function public.account_mfa_verified(boolean) returns boolean language sql as
        $$ select current_setting('request.mfa', true) = 'verified' $$;
      create table auth.users(id uuid primary key);
      create table public.posts (
        id bigint primary key,
        author_id uuid not null references auth.users(id) on delete cascade,
        is_private boolean not null,
        body text not null default ''
      );
      alter table public.posts enable row level security;
      grant select on public.posts to authenticated;
      create policy posts_owner_only on public.posts for select to authenticated using (auth.uid() = author_id);
      create view public.posts_public_list as select id, author_id, is_private from public.posts;
      grant select on public.posts_public_list to anon, authenticated;
    `);
    await db.query('insert into auth.users values ($1), ($2)', [owner, other]);
    await db.query("insert into public.posts values (1, $1, false, ''), (2, $1, true, 'private'), (3, $1, false, 'public body')", [other]);
    await db.exec(migration);
    await db.exec(migration);

    const signIn = async (id, mfa = 'off') => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.mfa', $2, false)", [id, mfa]);
    };
    const ids = async () => (await db.query('select post_id::int as id from public.post_bookmarks order by post_id')).rows.map(row => row.id);

    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.post_bookmarks'), /permission denied/i);
    await assert.rejects(db.query('insert into public.post_bookmarks (post_id) values (1)'), /permission denied/i);

    await signIn(owner);
    assert.deepEqual((await db.query('select id from public.posts')).rows, []);
    // Contentless posts and posts by others are bookmarkable without copying the body.
    await db.query('insert into public.post_bookmarks (post_id) values (1)');
    await db.query('insert into public.post_bookmarks (user_id, post_id) values ($1, 1) on conflict (user_id, post_id) do nothing', [owner]);
    assert.deepEqual(await ids(), [1]);
    assert.ok((await db.query('select saved_at from public.post_bookmarks')).rows[0].saved_at);
    await assert.rejects(db.query('insert into public.post_bookmarks (user_id, post_id) values ($1, 3)', [other]), /row-level security/i);
    await assert.rejects(db.query('insert into public.post_bookmarks (post_id) values (2)'), /row-level security/i);
    await assert.rejects(db.query('insert into public.post_bookmarks (post_id) values (99)'), /row-level security/i);
    await assert.rejects(db.query('insert into public.post_bookmarks (post_id, saved_at) values (3, now())'), /permission denied/i);
    await assert.rejects(db.query('update public.post_bookmarks set post_id = 3'), /permission denied/i);

    await signIn(other);
    assert.deepEqual(await ids(), []);
    await db.query('insert into public.post_bookmarks (post_id) values (1), (3)');
    await db.query('delete from public.post_bookmarks where user_id = $1', [owner]);
    assert.deepEqual(await ids(), [1, 3]);

    await signIn(owner, 'pending');
    assert.deepEqual(await ids(), []);
    await assert.rejects(db.query('insert into public.post_bookmarks (post_id) values (3)'), /row-level security/i);
    await signIn(owner, 'verified');
    assert.deepEqual(await ids(), [1]);
    await db.query('delete from public.post_bookmarks where post_id = 1');
    assert.deepEqual(await ids(), []);
    await db.query('insert into public.post_bookmarks (post_id) values (1)');

    await db.exec('reset role');
    await db.exec(migration);
    assert.equal((await db.query('select count(*)::int as count from public.post_bookmarks')).rows[0].count, 3);
    await db.query('delete from public.posts where id = 1');
    await signIn(other);
    assert.deepEqual(await ids(), [3]);
    await db.exec('reset role');
    await db.query('delete from auth.users where id = $1', [other]);
    assert.equal((await db.query('select count(*)::int as count from public.post_bookmarks')).rows[0].count, 0);
  } finally {
    await db.close();
  }
});
