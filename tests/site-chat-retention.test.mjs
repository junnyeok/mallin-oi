import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const fixture = await sql('./fixtures/site-chat.sql');

const alice = randomUUID();
const bob = randomUUID();
const carol = randomUUID();
const denied = { code: '42501' };

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixture);
  for (const [id, label] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol']]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles (id, nickname) values ($1, $2)', [id, label]);
  }

  for (const file of [
    '000000_site_chat', '010000_site_chat_notification_cleanup',
    '015000_site_chat_attachments', '020000_site_chat_retention',
  ]) await db.exec(await sql(`../supabase/migrations/20261227${file}.sql`));
  const maintain = async () => (await db.query('select private.chat_maintenance() as result')).rows[0].result;
  const asUser = (user, query, args = [], role = 'authenticated') => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(query, args)).rows;
  });
  const rpc = async (user, name, ...args) => {
    const params = args.map((_, i) => `$${i + 1}`).join(', ');
    const [row] = await asUser(user, `select public.chat_${name}(${params}) as value`, args);
    return row.value;
  };
  const send = (user, room, body) => rpc(user, 'send', room, body, randomUUID());
  const notifications = async () => (await db.query('select * from public.user_notifications order by id')).rows;
  return { db, asUser, rpc, send, notifications, maintain };
}

test('retention is restricted to the owner and uses the first 04:00 Seoul run after a calendar year', async (t) => {
  const { db, asUser, maintain } = await database(t);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await assert.rejects(asUser(alice, 'select private.chat_maintenance()', [], role), denied);
  }
  await db.exec("set timezone = 'America/New_York'");
  const { rows } = await db.query(`
    select private.chat_expiry_at('2024-02-29 03:59:59+09') = '2025-02-28 04:00+09' as leap,
      private.chat_expiry_at('2024-02-29 04:00+09') = '2025-02-28 04:00+09' as exact,
      private.chat_expiry_at('2024-02-29 04:00:01+09') = '2025-03-01 04:00+09' as next,
      private.chat_expiry_at('2023-03-01 02:00+09') = '2024-03-01 04:00+09' as calendar
  `);
  assert.deepEqual(rows, [{ leap: true, exact: true, next: true, calendar: true }]);
  assert.equal((await maintain()).messages, 0);
});

test('old messages and emoticons disappear before cleanup, invalidate member history and cannot be retried for seven days', async (t) => {
  const { db, rpc, send, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const key = randomUUID();
  const first = await rpc(alice, 'send', room, '[emo:sample]', key);
  const next = await send(alice, room, '곧 만료');
  const last = await send(alice, room, '오늘');
  await db.query(`update private.chat_messages set created_at = case
    when id = $1 then now() - interval '1 year 2 days'
    else now() - interval '350 days' end where id <= $2`, [first, next]);

  const visible = await rpc(bob, 'messages', room);
  assert.deepEqual(visible.map(row => row.id), [next, last]);
  assert.deepEqual(await rpc(bob, 'messages_after', room, 0), visible);
  assert.equal(await rpc(bob, 'unread'), 2);
  const [preview] = await rpc(bob, 'list');
  assert.equal(preview.unread_count, 2);
  assert.equal(preview.expiring_count, 1);
  assert.equal(preview.next_expiry_at, visible[0].expires_at);
  const usage = await rpc(bob, 'storage', room);
  assert.equal(usage.expiring_count, 1);
  assert.equal(usage.next_expiry_at, visible[0].expires_at);
  assert.equal(usage.older_90_through_id, next);
  assert.equal(usage.expiring_bytes, Buffer.byteLength('곧 만료'));
  assert.deepEqual(usage.monthly.map(month => month.message_count), [1, 1]);
  assert.equal(usage.message_count, 2);
  assert.equal(usage.body_bytes, Buffer.byteLength('곧 만료오늘'));
  await assert.rejects(rpc(carol, 'storage', room), denied);
  assert.equal((await maintain()).messages, 1);
  assert.notEqual((await rpc(bob, 'list'))[0].history_version, preview.history_version);
  assert.equal((await db.query('select count(*) as n from private.chat_messages')).rows[0].n, 2);
  assert.equal(await rpc(alice, 'send', room, 'retry', key), first);
  assert.deepEqual(await rpc(bob, 'messages', room), visible);
  assert.equal((await maintain()).retry_keys, 0);
  await db.exec("update private.chat_purged_keys set purged_at = now() - interval '7 days'");
  assert.equal((await maintain()).retry_keys, 1);
  assert.equal((await maintain()).retry_keys, 0);
});

test('multiple read chat alerts stay for 7 days after reading, unread for 30, other notifications unaffected', async (t) => {
  const { db, rpc, send, notifications, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  await send(alice, room, '1');
  const second = await send(alice, room, '2');
  await rpc(bob, 'read', room, second);
  await send(alice, room, '3');
  await send(alice, room, '4');
  const alerts = await notifications();
  assert.deepEqual(alerts.map(a => a.is_read), [true, true, false, false]);
  await db.query(`update public.user_notifications set created_at = now() - interval '29 days',
     read_at = case when is_read then now() - interval '6 days' end`);
  assert.equal((await maintain()).alerts, 0);
  await db.query(`update public.user_notifications set created_at = now() - interval '31 days',
    read_at = case when is_read then now() - interval '7 days' end where id in ($1,$2)`, [alerts[0].id, alerts[2].id]);
  await db.query(`insert into public.user_notifications
    (recipient_user_id, actor_user_id, notification_type, title, created_at)
    values ($1,$2,'post_comment','댓글',now() - interval '1 year')`, [alice, bob]);
  assert.equal((await maintain()).alerts, 2);
  const kept = await notifications();
  assert.deepEqual(kept.slice(0,2).map(a => a.id), [alerts[1].id, alerts[3].id]);
  assert.equal(kept[2].notification_type, 'post_comment');
});

test('expired file bytes disappear without losing the message, and no room survives the last departure', async (t) => {
  const { db, rpc, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob, carol]);
  const id = await rpc(alice, 'send_attachment', room, '첨부', randomUUID(), 'a.txt', 'text/plain', 'YWJj');
  const usage = await rpc(bob, 'storage', room);
  assert.equal(usage.attachment_count, 1);
  assert.equal(usage.attachment_bytes, 3);
  assert.equal(usage.monthly[0].attachment_bytes, 3);
  assert.ok(usage.earliest_attachment_expiry);
  const [before] = await rpc(bob, 'list');
  await db.query("update private.chat_attachments set expires_at = now() - interval '1 day' where message_id = $1", [id]);
  assert.equal((await rpc(bob, 'storage', room)).attachment_count, 0);
  const result = await maintain();
  assert.equal(result.attachments, 1);
  assert.equal(result.attachment_bytes, 3);
  assert.equal(result.messages, 0);
  assert.notEqual((await rpc(bob, 'list'))[0].history_version, before.history_version);
  const [msg] = await rpc(bob, 'messages', room);
  assert.equal(msg.has_attachment, true);
  assert.equal(msg.body, '첨부');
  await rpc(bob, 'leave', room);
  await rpc(carol, 'leave', room);
  assert.equal((await rpc(alice, 'list')).length, 1);
  await db.query('delete from auth.users where id = $1', [alice]);
  assert.equal((await db.query('select count(*) as n from private.chat_rooms')).rows[0].n, 0);
});

test('cleanup handles multiple batches, leaves active rooms and calls optional metrics', async (t) => {
  const { db, rpc, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  await db.exec(`create function private.chat_storage_metrics() returns jsonb language sql as
    $$ select jsonb_build_object('measured',true) $$;`);
  await db.query(`insert into private.chat_messages(room_id,sender_id,client_id,body,created_at)
    select $1,$2,gen_random_uuid(),'old',now() - interval '2 years' from generate_series(1,1001)`, [room, alice]);
  const result = await maintain();
  assert.equal(result.messages, 1001);
  assert.deepEqual(result.metrics, { measured: true });
  assert.equal((await maintain()).messages, 0);
  const [preview] = await rpc(bob, 'list');
  assert.equal(preview.last_message, null);
  assert.equal(preview.next_expiry_at, null);
  assert.equal(preview.expiring_count, 0);
  assert.deepEqual((await rpc(bob, 'storage', room)).monthly, []);
});

test('expired cursors are rejected before collection and manual cleanup counts only visible rows', async (t) => {
  const { db, rpc, send, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const old = await send(alice, room, '이전');
  const current = await send(alice, room, '최근');
  await db.query("update private.chat_messages set created_at = now() - interval '2 years' where id = $1", [old]);
  await assert.rejects(rpc(bob, 'read', room, old), denied);
  await assert.rejects(rpc(bob, 'clear', room, old, 0), denied);
  assert.equal(await rpc(bob, 'clear', room, current, 0), 1);
  const [before] = await rpc(bob, 'list');
  assert.equal((await maintain()).messages, 1);
  assert.equal((await rpc(bob, 'list'))[0].history_version, before.history_version);
  await db.query('delete from auth.users where id = $1', [alice]);
  assert.deepEqual(await rpc(bob, 'list'), []);
});

test('blocked senders and pre-invite messages never contribute to expiry or storage previews', async (t) => {
  const { db, rpc, send, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob, carol]);
  await rpc(carol, 'leave', room);
  const previous = await send(alice, room, '이전');
  await db.query("update private.chat_messages set created_at = now() - interval '350 days' where id = $1", [previous]);
  await rpc(alice, 'invite', room, [carol]);
  await db.query('insert into public.community_member_blocks(member_id,blocked_id) values ($1,$2)', [bob, alice]);
  for (const person of [bob, carol]) {
    const [preview] = await rpc(person, 'list');
    assert.equal(preview.expiring_count, 0);
    assert.equal(preview.next_expiry_at, null);
    assert.equal(preview.last_message, null);
    assert.deepEqual((await rpc(person, 'storage', room)).monthly, []);
  }
  assert.equal((await rpc(alice, 'list'))[0].expiring_count, 1);
  const [before] = await rpc(bob, 'list');
  await db.query("update private.chat_messages set created_at = now() - interval '2 years' where id = $1", [previous]);
  assert.equal((await maintain()).messages, 1);
  assert.equal((await rpc(bob, 'list'))[0].history_version, before.history_version);
});

test('the authenticated bell cannot change server timestamps to skip retention', async (t) => {
  const { db, asUser, rpc, send, notifications, maintain } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  await send(alice, room, '시계');
  const [original] = await notifications();
  await db.exec(`
    grant update on public.user_notifications to authenticated;
    create policy mark_read on public.user_notifications for update to authenticated
      using (recipient_user_id = auth.uid());
  `);
  await asUser(bob, `update public.user_notifications
    set is_read=true, read_at='1970-01-01', created_at='1970-01-01' where id=$1`, [original.id]);
  const [updated] = await notifications();
  assert.equal(updated.is_read, true);
  assert.deepEqual(updated.created_at, original.created_at);
  assert.ok(updated.read_at >= updated.created_at);
  assert.equal((await maintain()).alerts, 0);
});

test('receipt counts follow sent and received messages and respect history boundaries', async (t) => {
  const { db, asUser, rpc, send } = await database(t);
  for (const name of [
    '20261227060000_site_chat_read_receipts',
    '20261227080000_site_chat_inbox_leave',
    '20261227090000_site_chat_self',
    '20261230160000_site_chat_visible_receipts',
  ]) await db.exec(await sql(`../supabase/migrations/${name}.sql`));
  const david = randomUUID();
  await db.query('insert into auth.users values ($1)', [david]);
  await db.query("insert into public.profiles (id, nickname) values ($1, 'David')", [david]);

  const direct = await rpc(alice, 'create', [bob]);
  const directMessage = await send(alice, direct, '일대일');
  assert.deepEqual(await rpc(alice, 'receipt_counts', direct, [directMessage]), { [directMessage]: 1 });
  assert.deepEqual(await rpc(bob, 'receipt_counts', direct, [directMessage]), { [directMessage]: 1 });
  await rpc(bob, 'read', direct, directMessage);
  assert.deepEqual(await rpc(alice, 'receipt_counts', direct, [directMessage]), { [directMessage]: 0 });
  assert.deepEqual(await rpc(bob, 'receipt_counts', direct, [directMessage]), { [directMessage]: 0 });

  const self = await rpc(alice, 'create_self');
  const note = await send(alice, self, '내 메모');
  assert.deepEqual(await rpc(alice, 'receipt_counts', self, [note]), { [note]: 0 });

  const group = await rpc(alice, 'create', [bob, carol]);
  const first = await send(alice, group, '첫 메시지');
  const second = await send(alice, group, '둘째 메시지');
  const reply = await send(bob, group, '답장');
  const receipts = (...ids) => rpc(alice, 'receipt_counts', group, ids);
  await assert.rejects(rpc(david, 'receipt_counts', group, [first]), denied);
  await assert.rejects(asUser(alice, 'select public.chat_receipt_counts($1,$2)', [group, [first]], 'anon'), denied);
  assert.deepEqual(await rpc(bob, 'receipt_counts', group, [first, second]), { [first]: 2, [second]: 2 });
  assert.deepEqual(await receipts(first, second, reply, directMessage, 99999, first),
    { [first]: 2, [second]: 2, [reply]: 2 });
  await assert.rejects(receipts(...Array(151).fill(first)), { code: '22023' });
  await assert.rejects(rpc(alice, 'receipt_counts', group, null), { code: '22023' });

  await rpc(bob, 'read', group, first);
  assert.deepEqual(await receipts(first, second), { [first]: 1, [second]: 2 });
  assert.deepEqual(await rpc(bob, 'receipt_counts', group, [first]), { [first]: 1 });
  await rpc(carol, 'read', group, first);
  assert.deepEqual(await receipts(first, second), { [first]: 0, [second]: 2 });
  await rpc(alice, 'invite', group, [david]);
  assert.deepEqual(await receipts(first, second), { [first]: 0, [second]: 2 });
  assert.deepEqual(await rpc(david, 'receipt_counts', group, [first, second, reply]), {});

  const recent = await send(alice, group, '초대 후 메시지');
  assert.deepEqual(await receipts(recent), { [recent]: 3 });
  assert.deepEqual(await rpc(bob, 'receipt_counts', group, [recent]), { [recent]: 3 });
  await rpc(carol, 'clear', group, recent, 0);
  assert.deepEqual(await receipts(recent), { [recent]: 2 });
  assert.deepEqual(await rpc(carol, 'receipt_counts', group, [recent]), {});
  assert.equal((await rpc(alice, 'list')).find((room) => room.id === group)
    .members.find((member) => member.id === carol).last_read_id, first);
  await db.query('insert into public.community_member_blocks values ($1,$2)', [david, alice]);
  assert.deepEqual(await receipts(recent), { [recent]: 1 });
  assert.deepEqual(await rpc(bob, 'receipt_counts', group, [recent]), { [recent]: 1 });
  assert.deepEqual(await rpc(david, 'receipt_counts', group, [recent]), {});
  await db.query('insert into public.community_member_blocks values ($1,$2)', [david, bob]);
  const fromCarol = await send(carol, group, '차단한 회원은 집계 제외');
  assert.deepEqual(await rpc(bob, 'receipt_counts', group, [fromCarol]), { [fromCarol]: 2 });
  await rpc(bob, 'leave', group);
  assert.deepEqual(await receipts(recent), { [recent]: 0 });
  await assert.rejects(rpc(bob, 'receipt_counts', group, [recent]), denied);

  await db.query("update private.chat_messages set created_at=now() - interval '2 years' where id=$1",[first]);
  assert.deepEqual(await receipts(first, recent), { [recent]: 0 });
  await rpc(alice, 'clear', group, fromCarol, 0);
  assert.deepEqual(await receipts(recent), {});
});
