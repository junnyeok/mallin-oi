import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const schema = await Promise.all([
  sql('./fixtures/site-chat.sql'),
  sql('../supabase/migrations/20261227000000_site_chat.sql'),
  sql('../supabase/migrations/20261227010000_site_chat_notification_cleanup.sql'),
  sql('../supabase/migrations/20261227015000_site_chat_attachments.sql'),
]);
const [alice, bob, clara, dan] = Array.from({ length: 4 }, () => randomUUID());
const denied = { code: '42501' };
const invalid = { code: '22023' };
const encoded = (s) => Buffer.from(s).toString('base64');

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of schema) await db.exec(migration);
  for (const id of [alice, bob, clara, dan]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query("insert into public.profiles (id,nickname) values ($1,'회원')", [id]);
  }
  const as = (user, query, args = [], role = 'authenticated') =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      await tx.exec(`set local role ${role}`);
      return (await tx.query(query, args)).rows;
    });
  const rpc = async (user, name, ...args) => {
    const params = args.map((_, i) => `$${i + 1}`).join(', ');
    const [row] = await as(user, `select public.chat_${name}(${params}) as result`, args);
    return row.result;
  };
  const send = (room, key = randomUUID(), contents = '채팅 원문') =>
    rpc(alice, 'send_attachment', room, '', key, '자료.txt', 'text/plain', encoded(contents));
  const purge = async () =>
    (await db.query('select private.chat_expire_attachments() as result')).rows[0].result;
  return { db, rpc, as, send, purge };
}

test('attachments are participant-only, validated, atomic and idempotent', async (t) => {
  const { db, rpc, as, send } = await setup(t);
  const direct = await rpc(alice, 'create', [bob]);
  const key = randomUUID();
  const text = '오늘의 산책길 '.repeat(20);
  const id = await send(direct, key, text);
  assert.equal(await send(direct, key, '교체'), id);
  const [meta] = await rpc(bob, 'attachments', direct, [id]);
  assert.equal(meta.size_bytes, Buffer.byteLength(text));
  assert.equal(meta.message_id, id);
  assert.equal(meta.type, 'text/plain');
  assert.equal(meta.name, '자료.txt');
  const [message] = await rpc(bob, 'messages', direct);
  assert.equal(message.body, '첨부파일');
  assert.equal(Date.parse(meta.expires_at) - Date.parse(message.created_at), 30 * 86400000);
  assert.equal(Object.hasOwn(meta, 'base64'), false);
  assert.deepEqual(await rpc(bob, 'download', direct, id), { ...meta, base64: encoded(text) });
  assert.deepEqual(await rpc(bob, 'attachments', direct, []), []);
  await assert.rejects(rpc(bob, 'attachments', direct, Array(151).fill(id)), invalid);
  await assert.rejects(rpc(clara, 'attachments', direct, [id]), denied);
  await assert.rejects(rpc(clara, 'download', direct, id), denied);
  await assert.rejects(
    rpc(clara, 'send_attachment', direct, '', key, 'a.txt', 'text/plain', encoded('a')),
    denied,
  );
  await assert.rejects(as(bob, 'select * from private.chat_attachments'), denied);
  await assert.rejects(as(bob, 'select private.chat_expire_attachments()'), denied);
  await assert.rejects(as(bob, 'select public.chat_download($1,$2)', [direct, id], 'anon'), denied);
  const own = await rpc(alice, 'create', [clara]);
  assert.deepEqual(await rpc(alice, 'attachments', own, [id]), []);
  await assert.rejects(rpc(alice, 'download', own, id), denied);
  const alerts = (await db.query('select * from public.user_notifications')).rows;
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipient_user_id, bob);
  assert.doesNotMatch(JSON.stringify(alerts), /자료\.txt|산책길/);
  const plainKey = randomUUID();
  const plainId = await rpc(alice, 'send', direct, '파일 없는 메시지', plainKey);
  assert.equal(await send(direct, plainKey), plainId);
  await assert.rejects(rpc(alice, 'download', direct, plainId), denied);

  for (const [name, type, body] of [
    ['x.jpg', 'image/jpeg', encoded('사진 아님')],
    ['x.txt', 'text/plain', '!@#$'],
    ['x.txt', 'text/plain', encoded(Buffer.from([0xff, 0, 1]))],
    ['x.txt', 'text/plain', ''],
    ['x.pdf', 'application/pdf', encoded('hi')],
    ['x.html', 'text/html', encoded('hi')],
    ['a.exe', 'text/plain', encoded('hi')],
    ['../sub.txt', 'text/plain', encoded('hi')],
    ['..\\sub.txt', 'text/plain', encoded('hi')],
    ['name\n.txt', 'text/plain', encoded('hi')],
    ['a'.repeat(200) + '.txt', 'text/plain', encoded('hi')],
    ['a.txt', 'text/plain', 'A'.repeat(6990509)],
  ])
    await assert.rejects(
      rpc(alice, 'send_attachment', direct, '', randomUUID(), name, type, body),
      invalid,
    );
  assert.equal((await rpc(bob, 'messages', direct)).length, 2);
  assert.equal(
    (await db.query('select count(*)::int as n from public.user_notifications')).rows[0].n,
    2,
  );
  const source = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const png = await rpc(
    bob,
    'send_attachment',
    direct,
    '사진',
    randomUUID(),
    '작은.PNG',
    'image/png',
    encoded(source),
  );
  assert.equal((await rpc(alice, 'download', direct, png)).base64, encoded(source));
  await db.exec("set test.mfa = 'false'");
  await assert.rejects(rpc(bob, 'download', direct, id), /MFA_REQUIRED/);
  await assert.rejects(rpc(bob, 'attachments', direct, [id]), /MFA_REQUIRED/);
  await assert.rejects(send(direct), /MFA_REQUIRED/);
});

test('group invites, blocks, clear, leave and message purge apply to attachments', async (t) => {
  const { db, rpc, send } = await setup(t);
  const room = await rpc(alice, 'create', [bob, clara]);
  const key = randomUUID();
  const id = await send(room, key);
  await rpc(bob, 'invite', room, [dan]);
  await assert.rejects(rpc(dan, 'download', room, id), denied);
  assert.deepEqual(await rpc(dan, 'attachments', room, [id]), []);
  await db.query('insert into public.community_member_blocks (member_id,blocked_id) values ($1,$2)', [
    alice,
    bob,
  ]);
  await assert.rejects(rpc(bob, 'download', room, id), denied);
  assert.deepEqual(await rpc(bob, 'attachments', room, [id]), []);
  await db.exec('delete from public.community_member_blocks');
  await rpc(bob, 'clear', room, id, 0);
  await assert.rejects(rpc(bob, 'download', room, id), denied);
  await rpc(clara, 'leave', room);
  await assert.rejects(rpc(clara, 'download', room, id), denied);
  assert.equal((await rpc(alice, 'download', room, id)).base64, encoded('채팅 원문'));
  await rpc(alice, 'clear', room, id, 0);
  assert.equal(await send(room, key), id);
  assert.deepEqual((await db.query('select * from private.chat_attachments')).rows, []);
});

test('downloads expire before scheduled purge, purge drops bytes, preserves caption and invalidates stale views', async (t) => {
  const { db, rpc, send, purge } = await setup(t);
  const room = await rpc(alice, 'create', [bob]);
  const key = randomUUID();
  const id = await send(room, key);
  const next = await send(room);
  const [before] = await rpc(bob, 'list');
  await db.query('update private.chat_attachments set expires_at = now() where message_id = $1', [id]);
  const [meta] = await rpc(bob, 'attachments', room, [id, next]);
  assert.equal(meta.message_id, next);
  await assert.rejects(rpc(bob, 'download', room, id), denied);
  const result = await purge();
  assert.deepEqual(result, { attachments: 1, attachment_bytes: Buffer.byteLength('채팅 원문') });
  assert.deepEqual(await purge(), { attachments: 0, attachment_bytes: 0 });
  assert.equal(await send(room, key), id);
  await assert.rejects(rpc(alice, 'download', room, id), denied);
  const [after] = await rpc(bob, 'list');
  assert.notEqual(after.history_version, before.history_version);
  assert.equal((await rpc(bob, 'messages', room)).length, 2);
  const rows = await db.query('select message_id from private.chat_attachments');
  assert.deepEqual(rows.rows, [{ message_id: next }]);
  await db.query(
    `with msgs as (
    insert into private.chat_messages(room_id,sender_id,body,client_id,has_attachment)
    select $1,$2,'과거 파일',gen_random_uuid(),true from generate_series(1,205) returning id
  )
  insert into private.chat_attachments(message_id,name,mime_type,payload,expires_at)
  select id,'a.txt','text/plain','x',now() - interval '1 hour' from msgs`,
    [room, alice],
  );
  assert.deepEqual(await purge(), { attachments: 205, attachment_bytes: 205 });
});
