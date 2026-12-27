import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const cleanup = await sql('../supabase/migrations/20261227010000_site_chat_notification_cleanup.sql');
const [alice, bob, carol] = [randomUUID(), randomUUID(), randomUUID()];

async function setup(t, { push = false } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await sql('./fixtures/site-chat.sql'));
  await db.exec(`
    grant update (is_read, read_at) on public.user_notifications to authenticated;
    create policy update_own on public.user_notifications for update to authenticated
      using (recipient_user_id = auth.uid()) with check (recipient_user_id = auth.uid());
  `);
  for (const id of [alice, bob, carol]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles (id, nickname) values ($1, $2)', [id, id.slice(0, 8)]);
  }
  if (push) {
    await db.exec(`
      create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create table public.posts (id bigint primary key, title text, is_private boolean);
      create table public.post_comments (id bigint primary key, post_id bigint, author_id uuid, body text);
    `);
    for (const name of [
      '20261129000000_mallinoi_native_push',
      '20261202020000_mallinoi_push_all_notifications',
      '20261208000000_mallinoi_push_public_post_previews',
    ]) await db.exec(await sql(`../supabase/migrations/${name}.sql`));
  }
  await db.exec(await sql('../supabase/migrations/20261227000000_site_chat.sql'));
  const as = (user, query, args = []) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await tx.exec('set local role authenticated');
    return (await tx.query(query, args)).rows;
  });
  const send = (room, count) => as(alice, `
    select public.chat_send($1, 'chat ' || n, gen_random_uuid()) as id
    from generate_series(1, $2) n`, [room, count]);
  const alerts = (user, room) => as(user, `
    select (metadata->>'chat_message_id')::bigint as id, is_read
    from public.user_notifications where notification_type = 'chat_message' and action_url = $1
    order by id`, ['/chat.html?room=' + room]);
  const [{ room }] = await as(alice, 'select public.chat_create($1) as room', [[bob, carol]]);
  return { db, as, send, alerts, room };
}

test('bulk chat reads keep only the newest read alert and preserve unread push delivery', async (t) => {
  const { db, as, room, send, alerts } = await setup(t, { push: true });
  await db.exec(cleanup);
  const session = randomUUID();
  await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [session, bob]);
  await db.query(`
    insert into private.mallinoi_push_installations
      (id, secret_hash, platform, token, environment, user_id, session_id, enabled, expires_at)
    values (gen_random_uuid(), 'test'::bytea, 'ios', repeat('a', 64), 'production', $1, $2, true, now() + interval '1 day')
  `, [bob, session]);
  const sent = await send(room, 100);
  assert.equal((await alerts(bob, room)).length, 100);
  await as(bob, 'select public.chat_read($1, $2)', [room, sent[97].id]);
  assert.deepEqual(await alerts(bob, room), [
    { ...sent[97], is_read: true }, { ...sent[98], is_read: false }, { ...sent[99], is_read: false },
  ]);
  assert.equal((await as(bob, 'select public.chat_unread() as unread'))[0].unread, 2);
  assert.equal((await alerts(carol, room)).length, 100);
  const pushes = await db.query('select path from public.claim_mallinoi_push_deliveries()');
  assert.deepEqual(pushes.rows, [{ path: '/notifications.html' }, { path: '/notifications.html' }]);
  await as(bob, 'select public.chat_read($1, $2)', [room, sent[99].id]);
  assert.deepEqual(await alerts(bob, room), [{ ...sent[99], is_read: true }]);
  assert.equal((await db.query('select count(*) from private.chat_messages')).rows[0].count, 100);
});

test('out-of-order bell reads and read-all are scoped to the recipient and room, leaving messages unread', async (t) => {
  const { db, as, room, send, alerts } = await setup(t);
  await db.exec(cleanup);
  const [{ direct }] = await as(alice, 'select public.chat_create($1) as direct', [[bob]]);
  const groupSent = await send(room, 3);
  const directSent = await send(direct, 4);
  for (const { id } of groupSent.slice(1).reverse()) {
    await as(bob, "update public.user_notifications set is_read = true where metadata->>'chat_message_id' = $1", [String(id)]);
  }
  assert.deepEqual(await alerts(bob, room), [
    { ...groupSent[0], is_read: false }, { ...groupSent[2], is_read: true },
  ]);
  await as(bob, 'update public.user_notifications set is_read = true, read_at = now() where not is_read');
  assert.deepEqual(await alerts(bob, room), [{ ...groupSent[2], is_read: true }]);
  assert.deepEqual(await alerts(bob, direct), [{ ...directSent[3], is_read: true }]);
  assert.deepEqual(await alerts(carol, room), groupSent.map((m) => ({ ...m, is_read: false })));
  assert.equal((await as(bob, 'select public.chat_unread() as unread'))[0].unread, 7);
  await as(bob, 'select public.chat_leave($1)', [room]);
  assert.deepEqual(await alerts(bob, room), []);
  assert.deepEqual(await alerts(bob, direct), [{ ...directSent[3], is_read: true }]);
});

test('initial cleanup preserves unrelated notifications including identical links', async (t) => {
  const { db, as, room, send, alerts } = await setup(t);
  const sent = await send(room, 4);
  await as(bob, 'select public.chat_read($1, $2)', [room, sent[2].id]);
  await db.query(`
    insert into public.user_notifications
      (recipient_user_id, actor_user_id, notification_type, action_url, title, is_read)
    select $1, $2, 'qna_new', $3, 'existing', true from generate_series(1, 3)
  `, [bob, alice, '/chat.html?room=' + room]);
  const other = () => as(bob, "select * from public.user_notifications where notification_type = 'qna_new' order by id");
  const before = await other();
  await db.exec(cleanup);
  assert.deepEqual(await alerts(bob, room), [{ ...sent[2], is_read: true }, { ...sent[3], is_read: false }]);
  await as(bob, 'select public.chat_read($1, $2)', [room, sent[3].id]);
  assert.deepEqual(await other(), before);
});

test('clearing through an older cursor leaves newer alerts and other members intact', async (t) => {
  const { db, as, room, send, alerts } = await setup(t);
  await db.exec(cleanup);
  const sent = await send(room, 5);
  await as(bob, 'select public.chat_read($1, $2)', [room, sent[2].id]);
  await as(bob, 'select public.chat_clear($1, $2, 0)', [room, sent[1].id]);
  assert.deepEqual(await alerts(bob, room), [
    { ...sent[2], is_read: true }, { ...sent[3], is_read: false }, { ...sent[4], is_read: false },
  ]);
  await as(bob, 'select public.chat_clear($1, $2, 0)', [room, sent[3].id]);
  assert.deepEqual(await alerts(bob, room), [{ ...sent[4], is_read: false }]);
  assert.equal((await as(bob, 'select public.chat_unread() as unread'))[0].unread, 1);
  assert.deepEqual(await alerts(carol, room), sent.map((m) => ({ ...m, is_read: false })));
});
