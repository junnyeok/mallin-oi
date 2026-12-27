import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [recipient, sender, other] = Array.from({ length: 3 }, () => randomUUID());

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const path of [
    './fixtures/site-chat.sql',
    './fixtures/site-notifications.sql',
    '../supabase/migrations/20261227000000_site_chat.sql',
    '../supabase/migrations/20261227120000_site_general_notifications.sql',
  ]) await db.exec(await sql(path));
  for (const id of [recipient, sender, other]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles (id,nickname) values ($1,$2)', [id, '회원']);
  }
  const as = (user, query, args = []) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    await tx.exec('set local role authenticated');
    return (await tx.query(query, args)).rows[0].result;
  });
  const feed = (user, offset = 0, limit = 10, unread = false) => as(user,
    'select public.get_my_notifications_current($1,$2,$3) as result', [offset, limit, unread]);
  async function add(user, kind, count, { read = true, prefix = kind } = {}) {
    await db.query(`
      insert into public.user_notifications
        (recipient_user_id, actor_user_id, notification_type, title, is_read, created_at, read_at)
      select $1,$2,$3,$4 || n,$5,
        timestamptz '2026-01-01 00:00+00' + n * interval '1 minute',
        case when $5 then timestamptz '2026-01-02 00:00+00' - n * interval '1 minute' end
      from generate_series(1,$6::int) n
    `, [user, sender, kind, prefix, read, count]);
  }
  return { db, add, as, feed };
}

test('general notification totals and pages exclude chat before pagination', async (t) => {
  const { add, as, feed } = await setup(t);
  await add(recipient, 'post_reaction_like', 2, { read: false });
  await add(recipient, 'admin_announcement', 3);
  await add(recipient, 'chat_message', 18, { read: false });
  await add(other, 'post_comment', 2, { read: false });

  const first = await feed(recipient, 0, 2);
  const second = await feed(recipient, 2, 2);
  const third = await feed(recipient, 4, 2);
  for (const items of [first, second, third]) assert.equal(items.count, 5);
  assert.deepEqual([first.items.length, second.items.length, third.items.length], [2, 2, 1]);
  assert.ok([first, second, third].flatMap(({ items }) => items).every((row) => row.notification_type !== 'chat_message'));
  assert.equal((await feed(recipient, 0, 5, true)).count, 2);
  assert.equal((await feed(other)).count, 2);
  assert.equal(await as(recipient,
    "select count(*) as result from public.user_notifications where notification_type='chat_message'"), 18);
});

test('cleanup brings 721 general notifications down to 100 starting with oldest read entries', async (t) => {
  const { db, add, feed } = await setup(t);
  await add(recipient, 'post_reaction_like', 718, { prefix: '읽은 일반 ' });
  await add(recipient, 'post_comment', 3, { prefix: '안 읽은 일반 ', read: false });
  await add(recipient, 'chat_message', 12);
  await add(other, 'admin_announcement', 12);

  assert.equal((await feed(recipient)).count, 721);
  assert.equal((await db.query('select private.general_notification_maintenance() as removed')).rows[0].removed, 621);
  const result = await feed(recipient, 0, 100);
  assert.equal(result.count, 100);
  assert.equal(result.items.length, 100);
  assert.deepEqual(result.items.filter((item) => !item.is_read).map((item) => item.title).sort(),
    ['안 읽은 일반 1', '안 읽은 일반 2', '안 읽은 일반 3']);
  assert.deepEqual(result.items.filter((item) => item.is_read).map((item) => item.title),
    Array.from({ length: 97 }, (_, i) => '읽은 일반 ' + (718 - i)));
  assert.equal((await feed(other)).count, 12);
  assert.equal((await db.query("select count(*) as count from public.user_notifications where notification_type='chat_message'")).rows[0].count, 12);
  assert.equal((await db.query('select private.general_notification_maintenance() as removed')).rows[0].removed, 0);
});

test('over 100 unread general notifications remain available after cleanup', async (t) => {
  const { db, add, feed, as } = await setup(t);
  await add(recipient, 'post_comment', 103, { read: false });
  await add(recipient, 'admin_announcement', 8);
  assert.equal((await db.query('select private.general_notification_maintenance() as removed')).rows[0].removed, 8);
  assert.equal((await feed(recipient)).count, 103);
  assert.equal((await feed(recipient, 0, 10, true)).count, 103);
  await assert.rejects(as(recipient, 'select private.general_notification_maintenance() as result'), { code: '42501' });
});
