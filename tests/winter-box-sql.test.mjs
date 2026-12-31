import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
}

const migration = new URL('../supabase/migrations/20261231120000_winter_edition_box.sql', import.meta.url);

test('겨울 박스 구매는 인증 보호와 재시도를 유지하며 피클, 스킨, 내역을 한 번에 처리한다', {
  skip: !PGlite && 'Set PGLITE_MODULE_PATH or install @electric-sql/pglite for PostgreSQL validation',
}, async () => {
  const db = new PGlite();
  try {
    const member = randomUUID();
    const other = randomUUID();
    const unknown = randomUUID();
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('fixture.uid', true), '')::uuid $$;
      create function public.require_account_mfa() returns void language plpgsql stable as $$
      begin
        if current_setting('fixture.mfa', true) is distinct from 'on' then
          raise exception 'MFA_REQUIRED';
        end if;
      end
      $$;
      create function public.seoul_today() returns date language sql stable as $$ select current_date $$;
      create table public.profiles (id uuid primary key, pickles integer not null check (pickles >= 0));
      create table public.user_character_skins (
        user_id uuid not null references public.profiles(id),
        character_code text not null,
        skin_code text not null,
        skin_name text not null,
        image_path text not null,
        display_order integer not null,
        acquired_reason text not null,
        unique(user_id, skin_code)
      );
      create table public.pickle_ledger (
        user_id uuid not null,
        amount integer not null,
        reason_code text not null check (reason_code = 'store_purchase'),
        reason_label text not null,
        description text not null,
        awarded_on date not null
      );
      grant usage on schema auth to authenticated;
    `);
    await db.query('insert into public.profiles values ($1, 11000), ($2, 999)', [member, other]);
    const sql = await readFile(migration, 'utf8');
    await db.exec(sql);

    const status = async () => (await db.query('select * from public.get_winter_box_status()')).rows[0];
    const buy = async (request = randomUUID()) => (
      await db.query('select * from public.purchase_winter_box($1)', [request])
    ).rows[0];
    const signIn = async (user) => {
      await db.query('select set_config(\'fixture.uid\', $1, false)', [user]);
    };

    await db.exec('set role anon');
    await assert.rejects(status, /permission denied/);
    await assert.rejects(buy(), /permission denied/);

    await db.exec('set role authenticated');
    await assert.rejects(status, /AUTH_REQUIRED/);
    await signIn(member);
    await assert.rejects(buy(), /MFA_REQUIRED/);
    await db.exec("select set_config('fixture.mfa', 'on', false)");
    assert.deepEqual(await status(), { balance: 11000, owned_codes: [] });
    await assert.rejects(buy(null), /REQUEST_ID_REQUIRED/);

    await signIn(unknown);
    await assert.rejects(status, /PROFILE_NOT_FOUND/);
    await assert.rejects(buy(), /PROFILE_NOT_FOUND/);

    await signIn(other);
    const otherRequest = randomUUID();
    await assert.rejects(buy(otherRequest), /NOT_ENOUGH_PICKLES/);
    assert.deepEqual(await status(), { balance: 999, owned_codes: [] });

    await signIn(member);
    const owned = new Set();
    const firstRequest = randomUUID();
    const first = await buy(firstRequest);
    owned.add(first.reward_code);
    assert.deepEqual(first, {
      balance: 10000, owned_codes: [first.reward_code], reward_code: first.reward_code,
    });
    assert.deepEqual(await buy(firstRequest), first);
    for (let i = 1; i < 11; i++) {
      const purchase = await buy();
      assert.ok(!owned.has(purchase.reward_code));
      owned.add(purchase.reward_code);
      assert.equal(purchase.balance, 11000 - (i + 1) * 1000);
      assert.deepEqual(new Set(purchase.owned_codes), owned);
    }
    await assert.rejects(buy(), /ALL_COLLECTED/);
    const retry = await buy(firstRequest);
    assert.equal(retry.reward_code, first.reward_code);
    assert.equal(retry.balance, 0);
    assert.deepEqual(new Set(retry.owned_codes), owned);

    await signIn(other);
    await assert.rejects(buy(firstRequest), /NOT_ENOUGH_PICKLES/);
    await db.exec('reset role');
    await db.exec(sql);
    const inventory = await db.query(`
      select skins.skin_code
      from public.user_character_skins skins
      join private.winter_box_rewards() rewards using (skin_code, character_code, skin_name)
      where skins.user_id = $1
        and skins.image_path = './images/skins/' || skins.skin_code || '.png'
        and skins.acquired_reason = 'store_purchase'
    `, [member]);
    assert.deepEqual(new Set(inventory.rows.map(row => row.skin_code)), owned);
    assert.deepEqual((await db.query(`
      select count(*)::integer as entries, sum(amount)::integer as amount
      from public.pickle_ledger
      where user_id = $1 and reason_code = 'store_purchase'
        and description like '겨울 에디션 랜덤 박스 구매 · %'
    `, [member])).rows[0], { entries: 11, amount: -11000 });
    assert.equal((await db.query('select reward_code from private.winter_box_receipts where user_id = $1', [member])).rows.length, 11);

    await db.query('update public.profiles set pickles = 1000 where id = $1', [other]);
    await db.exec("alter table public.pickle_ledger add check (reason_label <> '상점 구매') not valid");
    await db.exec('set role authenticated');
    await signIn(other);
    await assert.rejects(buy(otherRequest), /violates check constraint/);
    assert.deepEqual(await status(), { balance: 1000, owned_codes: [] });
    await db.exec('reset role');
    assert.equal((await db.query('select reward_code from private.winter_box_receipts where user_id = $1', [other])).rows.length, 0);
    assert.equal((await db.query('select amount from public.pickle_ledger where user_id = $1', [other])).rows.length, 0);
  } finally {
    await db.close();
  }
});
