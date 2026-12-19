import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationPath = 'supabase/migrations/20261220000000_christmas_bgm.sql';
const editorPath = 'supabase-SQLEditor/20261220-christmas-bgm.sql';
const itemId = 'bgm-cristmas-01';
const [migration, editor, canonical, backup, featuredSource] = await Promise.all([
  readFile(migrationPath, 'utf8'),
  readFile(editorPath, 'utf8'),
  readFile('supabase-SQLEditor/store-item_purchase-functions.sql', 'utf8'),
  readFile('supabase-SQLEditor/99_all_backup.sql', 'utf8'),
  readFile('supabase-SQLEditor/20260721-profile-featured-bgm.sql', 'utf8'),
]);

const canonicalFunction = canonical.match(
  /create or replace function public\.purchase_store_item\(p_item_id text\)[\s\S]*?\n\$\$;/,
)[0];
const featuredFunction = featuredSource.match(
  /create or replace function public\.set_my_profile_featured_bgm\(p_item_id text\)[\s\S]*?\n\$\$;/,
)[0];
const additions = Array.from(
  migration.match(/purchase_additions constant text\[\] := array\[([\s\S]*?)\n  \];/)[1]
    .matchAll(/\$(\w+)\$([\s\S]*?)\$\1\$/g),
  match => match[2],
);

test('크리스마스 BGM SQL은 기존 기준본과 일치하고 모든 구매를 629피클로 처리한다', () => {
  assert.equal(migration, editor);
  assert.ok(backup.includes(migration));
  assert.equal(additions.length, 5);
  for (const addition of additions) {
    assert.equal(canonicalFunction.split(addition).length, 2);
  }
  for (const sql of [migration, canonical]) {
    assert.match(sql, /p_item_id = 'bgm-cristmas-01' then\s+v_price := 629;\s+v_name := '크리스마스가 왔오이';\s+v_category := 'bgm';/);
    assert.match(sql, /p_item_id = 'bgm-cristmas-01' then\s+v_can_bypass_store_balance := false;/);
    assert.match(sql, /p_item_id = 'bgm-cristmas-01' then\s+v_is_auto_topup_admin := false;/);
    assert.match(sql, /p_item_id = 'bgm-cristmas-01' then\s+null;/);
    assert.ok(sql.includes('크리스마스가 왔오이 구매가 완료됐어. 629피클이 차감됐고'));
  }
  assert.match(migration, /CHRISTMAS_BGM_PURCHASE_ANCHOR_MISMATCH/);
  assert.match(migration, /CHRISTMAS_BGM_SECURITY_MISMATCH/);
  assert.doesNotMatch(migration, /drop\s+(?:table|function)|delete\s+from|insert into supabase_migrations/i);
});

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}

test('격리 DB에서 실제 구매·내역·대표 BGM·권한과 재실행을 검증한다', {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for local PostgreSQL validation',
}, async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (
        id uuid primary key, pickles integer not null, updated_at timestamptz,
        equipped_character_effect_item_id text, profile_featured_bgm_item_id text
      );
      create table public.user_store_items (
        user_id uuid, item_id text, item_name text, item_category text, purchase_price integer,
        unique(user_id, item_id)
      );
      create table public.pickle_ledger (
        user_id uuid, amount integer, reason_code text, reason_label text,
        description text, awarded_on date
      );
      create table public.store_purchase_test_permissions (
        user_id uuid, can_bypass_store_balance boolean
      );
      create table public.user_characters (user_id uuid, character_code text);
      create function public.seoul_today() returns date language sql as
        $$ select (now() at time zone 'Asia/Seoul')::date $$;
      create function public.is_auto_topup_admin_user(uuid) returns boolean language sql as $$ select true $$;
      create function public.ensure_user_pickles(uuid, integer, text, text, text) returns void language plpgsql as
        $$ begin raise exception 'UNEXPECTED_CHRISTMAS_BGM_AUTO_TOPUP'; end $$;
    `);
    const baseline = additions.reduce((source, addition) => source.replace(addition, ''), canonicalFunction);
    await db.exec(baseline);
    await db.exec(featuredFunction);
    await db.exec(`
      revoke all on function public.purchase_store_item(text) from public, anon;
      grant execute on function public.purchase_store_item(text) to authenticated;
      revoke all on function public.set_my_profile_featured_bgm(text) from public, anon;
      grant execute on function public.set_my_profile_featured_bgm(text) to authenticated;
    `);
    const definition = async (name) => (await db.query(
      'select pg_get_functiondef($1::regprocedure) as definition', [name],
    )).rows[0].definition;
    const purchaseName = 'public.purchase_store_item(text)';
    const featuredName = 'public.set_my_profile_featured_bgm(text)';
    const before = await definition(purchaseName);
    const featuredBefore = await definition(featuredName);
    await db.exec(migration);
    const after = await definition(purchaseName);
    assert.ok(after.includes(itemId));
    assert.equal(additions.reduce((source, addition) => source.replace(addition, ''), after), before);
    assert.equal(await definition(featuredName), featuredBefore);
    await db.exec(migration);
    assert.equal(await definition(purchaseName), after);
    const permissions = (await db.query(`
      select has_function_privilege('anon', 'public.purchase_store_item(text)', 'execute') as anon,
        has_function_privilege('authenticated', 'public.purchase_store_item(text)', 'execute') as authenticated
    `)).rows[0];
    assert.deepEqual(permissions, { anon: false, authenticated: true });

    const owner = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    await db.query(
      'insert into public.profiles (id, pickles) values ($1, 1000), ($2, 100)', [owner, other],
    );
    await db.query(
      'insert into public.store_purchase_test_permissions values ($1, true), ($2, true)', [owner, other],
    );
    const authenticate = async (id) => db.query('select set_config(\'request.jwt.claim.sub\', $1, false)', [id]);
    const purchase = async () => (await db.query('select * from public.purchase_store_item($1)', [itemId])).rows[0];
    const featured = async () => (await db.query('select * from public.set_my_profile_featured_bgm($1)', [itemId])).rows[0];
    await authenticate('');
    assert.equal((await purchase()).success, false);
    await authenticate(owner);
    assert.equal((await featured()).success, false);
    const result = await purchase();
    assert.equal(result.success, true);
    assert.equal(result.balance, 371);
    assert.match(result.message, /629피클이 차감/);
    assert.deepEqual((await db.query(
      'select user_id, item_id, item_name, item_category, purchase_price from public.user_store_items',
    )).rows, [{
      user_id: owner, item_id: itemId, item_name: '크리스마스가 왔오이', item_category: 'bgm', purchase_price: 629,
    }]);
    assert.deepEqual((await db.query(
      'select user_id, amount, reason_code, reason_label, description from public.pickle_ledger',
    )).rows, [{
      user_id: owner, amount: -629, reason_code: 'store_purchase',
      reason_label: '상점 구매', description: '크리스마스가 왔오이 구매',
    }]);
    assert.equal((await featured()).success, true);
    assert.equal((await db.query('select profile_featured_bgm_item_id from public.profiles where id = $1', [owner])).rows[0].profile_featured_bgm_item_id, itemId);
    const duplicate = await purchase();
    assert.equal(duplicate.success, false);
    assert.equal(duplicate.balance, 371);
    await authenticate(other);
    assert.equal((await featured()).success, false);
    const insufficient = await purchase();
    assert.equal(insufficient.success, false);
    assert.equal(insufficient.balance, 100);
    assert.equal((await db.query('select count(*)::integer as count from public.user_store_items')).rows[0].count, 1);
    assert.equal((await db.query('select count(*)::integer as count from public.pickle_ledger')).rows[0].count, 1);
  } finally {
    await db.close();
  }
});
