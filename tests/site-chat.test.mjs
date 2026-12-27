import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const fixture = await sql('./fixtures/site-chat.sql');
const migration = await sql('../supabase/migrations/20261227000000_site_chat.sql');

const alice = randomUUID();
const bob = randomUUID();
const carol = randomUUID();
const david = randomUUID();
const denied = { code: '42501' };
const invalid = { code: '22023' };

async function database(t, { push = false } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixture);
  for (const [id, label] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [david, 'David']]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles (id, nickname) values ($1, $2)', [id, label]);
  }
  if (push) {
    await db.exec(`
      create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create table public.posts (id bigint primary key, title text, is_private boolean default false);
      create table public.post_comments (id bigint primary key, post_id bigint, author_id uuid, body text);
    `);
    for (const name of [
      '20261129000000_mallinoi_native_push',
      '20261202020000_mallinoi_push_all_notifications',
      '20261208000000_mallinoi_push_public_post_previews',
    ]) await db.exec(await sql(`../supabase/migrations/${name}.sql`));
  }
  await db.exec(migration);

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
  return { db, asUser, rpc, send, notifications };
}

test('requires authenticated MFA sessions and prevents access to private tables and helpers', async (t) => {
  const { db, asUser, rpc } = await database(t);
  for (const table of ['chat_rooms', 'chat_messages', 'chat_members', 'chat_purged_keys']) {
    await assert.rejects(asUser(alice, `select * from private.${table}`), denied);
  }
  await assert.rejects(asUser(alice, 'select private.chat_user()'), denied);
  await assert.rejects(asUser(alice, 'select private.chat_purge($1)', [randomUUID()]), denied);
  await assert.rejects(asUser(alice, 'select public.chat_list()', [], 'anon'), denied);
  await assert.rejects(rpc(null, 'people'), denied);
  await db.exec("set test.mfa = 'false'");
  await assert.rejects(rpc(alice, 'list'), /MFA_REQUIRED/);
  await assert.rejects(rpc(alice, 'create', [bob]), /MFA_REQUIRED/);
});

test('keeps one direct conversation per pair and never trusts a room id alone', async (t) => {
  const { rpc, send } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  assert.equal(await rpc(bob, 'create', [alice]), room);
  const message = await send(alice, room, '우리 둘만');
  const [direct] = await rpc(bob, 'list');
  assert.equal(direct.kind, 'direct');
  assert.equal(direct.title, null);
  assert.deepEqual(direct.members.map((member) => member.id), [alice, bob]);
  assert.equal(direct.last_message.body, '우리 둘만');
  assert.deepEqual(await rpc(carol, 'list'), []);
  assert.equal(await rpc(carol, 'unread'), 0);
  for (const args of [
    ['messages', room], ['send', room, '침입', randomUUID()], ['read', room, message],
    ['storage', room], ['clear', room, message, 0], ['messages_after', room, 0],
    ['invite', room, [carol]], ['mute', room, false], ['leave', room],
  ]) await assert.rejects(rpc(carol, ...args), denied);
  await assert.rejects(rpc(alice, 'invite', room, [carol]), invalid);
  await assert.rejects(rpc(bob, 'leave', room), invalid);
  assert.equal((await rpc(bob, 'messages', room)).length, 1);
  const body = '한🥒'.repeat(1000);
  await send(alice, room, body);
  assert.equal((await rpc(bob, 'list'))[0].last_message.body, '한🥒'.repeat(60));
  assert.equal((await rpc(bob, 'messages_after', room, message))[0].body, body);
  assert.equal((await rpc(bob, 'messages', room)).at(-1).body, body);
});

test('deduplicates retries and keeps reads, mutes and notifications scoped to one recipient and room', async (t) => {
  const { asUser, rpc, send, notifications } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const clientId = randomUUID();
  const first = await rpc(alice, 'send', room, '민감한 내용', clientId);
  assert.equal(await rpc(alice, 'send', room, '민감한 내용', clientId), first);
  const alerts = await notifications();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipient_user_id, bob);
  assert.equal(alerts[0].notification_type, 'chat_message');
  assert.equal(alerts[0].action_url, '/chat.html?room=' + room);
  assert.doesNotMatch(JSON.stringify(alerts), /민감한 내용/);
  const feed = 'select action_url from public.user_notifications';
  assert.deepEqual(await asUser(bob, feed), [{ action_url: '/chat.html?room=' + room }]);
  assert.deepEqual(await asUser(carol, feed), []);
  assert.equal(await rpc(alice, 'unread'), 0);
  const second = await send(alice, room, '두 번째');
  const group = await rpc(alice, 'create', [bob, carol], '친구들');
  const other = await send(carol, group, '다른 대화');
  await assert.rejects(rpc(bob, 'read', room, other), denied);
  await assert.rejects(rpc(bob, 'read', room, 99999), denied);
  assert.equal(await rpc(bob, 'unread'), 3);
  await rpc(bob, 'read', room, first);
  assert.equal(await rpc(bob, 'unread'), 2);
  assert.deepEqual((await notifications()).map((n) => n.is_read), [true, false, false, false]);
  await rpc(bob, 'read', room, second);
  await rpc(bob, 'read', room, first);
  assert.equal(await rpc(bob, 'unread'), 1);
  await rpc(bob, 'mute', room, true);
  await send(alice, room, '무음');
  const [latest] = await rpc(bob, 'list');
  assert.equal(latest.muted, true);
  assert.equal(latest.unread_count, 1);
  assert.equal(latest.members.find((member) => member.id === bob).last_read_id, second);
  assert.equal((await notifications()).length, 4);
  await rpc(bob, 'mute', room, false);
  await send(alice, room, '다시 알림');
  assert.equal((await notifications()).length, 5);
});

test('group invitation and rejoining never reveal pre-join messages, previews or notifications', async (t) => {
  const { db, rpc, send, notifications } = await database(t);
  const group = await rpc(alice, 'create', [carol, bob], '  친구들  ');
  const prior = await send(carol, group, '참여 전');
  await rpc(alice, 'read', group, prior);
  await assert.rejects(rpc(david, 'messages', group), denied);
  await rpc(bob, 'invite', group, [david]);
  await assert.rejects(rpc(bob, 'invite', group, [david]), invalid);
  const [joined] = await rpc(david, 'list');
  assert.equal(joined.title, '친구들');
  assert.equal(joined.kind, 'group');
  assert.equal(joined.unread_count, 0);
  assert.equal(joined.last_message, null);
  assert.ok(joined.members.every((m) => m.last_read_id === 0));
  assert.deepEqual(await rpc(david, 'messages', group), []);
  assert.deepEqual(await rpc(david, 'messages_after', group, 0), []);
  assert.equal((await rpc(david, 'storage', group)).through_id, 0);
  await assert.rejects(rpc(david, 'read', group, prior), denied);
  const current = await send(alice, group, '참여 후');
  assert.deepEqual((await rpc(david, 'messages', group)).map((m) => m.id), [current]);
  assert.deepEqual(await rpc(david, 'messages', group, current), []);
  assert.equal((await notifications()).filter((n) => n.recipient_user_id === david).length, 1);
  await rpc(david, 'leave', group);
  assert.deepEqual(await rpc(david, 'list'), []);
  await assert.rejects(send(david, group, '퇴장 후'), denied);
  await assert.rejects(rpc(david, 'messages', group), denied);
  assert.ok((await notifications()).every((n) => n.recipient_user_id !== david));
  await rpc(alice, 'invite', group, [david]);
  assert.deepEqual(await rpc(david, 'messages', group), []);
  assert.notEqual((await rpc(david, 'list'))[0].history_version, joined.history_version);
  for (const who of [david, alice, bob, carol]) await rpc(who, 'leave', group);
  assert.deepEqual((await db.query('select * from private.chat_messages')).rows, []);
});

test('blocks apply in both directions to discovery, invitations, messages and unread counts', async (t) => {
  const { db, rpc, send, notifications } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const group = await rpc(alice, 'create', [bob, carol]);
  await send(alice, room, '기존 메시지');
  await db.query('insert into public.community_member_blocks values ($1,$2), ($1,$3)', [bob, alice, david]);
  assert.deepEqual(await rpc(alice, 'people', 'BoB'), []);
  assert.deepEqual((await rpc(bob, 'people')).map((person) => person.id), [carol]);
  await assert.rejects(rpc(carol, 'invite', group, [david]), invalid);
  for (const [self, other] of [[alice, bob], [bob, alice]]) {
    assert.deepEqual((await rpc(self, 'list')).map((r) => r.id), [group]);
    await assert.rejects(rpc(self, 'create', [other]), invalid);
    await assert.rejects(rpc(self, 'messages', room), denied);
    await assert.rejects(rpc(self, 'storage', room), denied);
    await assert.rejects(rpc(self, 'clear', room, 0, 0), denied);
    await assert.rejects(send(self, room, '차단됨'), denied);
  }
  const msg = await send(alice, group, '새 단체 메시지');
  assert.deepEqual(await rpc(bob, 'messages', group), []);
  assert.deepEqual(await rpc(bob, 'messages_after', group, 0), []);
  assert.equal((await rpc(bob, 'storage', group)).message_count, 0);
  await assert.rejects(rpc(bob, 'clear', group, msg, 0), denied);
  assert.equal((await rpc(bob, 'list'))[0].last_message, null);
  assert.equal(await rpc(bob, 'unread'), 0);
  await assert.rejects(rpc(bob, 'read', group, msg), denied);
  assert.equal(await rpc(carol, 'unread'), 1);
  assert.deepEqual((await notifications()).map((n) => n.recipient_user_id), [bob, carol]);
  // A block must not be treated as consent to purge another participant's view.
  for (const who of [alice, carol]) await rpc(who, 'clear', group, msg, 0);
  await db.exec('delete from public.community_member_blocks');
  assert.equal((await rpc(bob, 'messages', group))[0].id, msg);
});

test('enforces size limits and returns stable, ascending pages with an exclusive cursor', async (t) => {
  const { asUser, rpc, send } = await database(t);
  for (const ids of [[], [alice], [bob, bob], [null], [randomUUID()]]) {
    await assert.rejects(rpc(alice, 'create', ids), invalid);
  }
  await assert.rejects(rpc(alice, 'create', [bob, carol], '가'.repeat(41)), { code: '23514' });
  const room = await rpc(alice, 'create', [bob]);
  await assert.rejects(send(alice, room, '  \n\t'), { code: '23514' });
  await assert.rejects(send(alice, room, '가'.repeat(2001)), { code: '23514' });
  await asUser(alice, 'select public.chat_send($1, n::text, gen_random_uuid()) from generate_series(1, 52) n', [room]);
  const page = await rpc(bob, 'messages', room);
  assert.deepEqual(page.map((m) => m.body), Array.from({ length: 50 }, (_, i) => String(i + 3)));
  assert.deepEqual((await rpc(bob, 'messages', room, page[0].id)).map((m) => m.body), ['1', '2']);
  const first = await rpc(bob, 'messages_after', room, 0);
  assert.deepEqual(first.map((m) => m.body), Array.from({ length: 50 }, (_, i) => String(i + 1)));
  assert.deepEqual((await rpc(bob, 'messages_after', room, first.at(-1).id)).map((m) => m.body), ['51', '52']);
  await rpc(bob, 'clear', room, first.at(-1).id, 0);
  assert.deepEqual((await rpc(bob, 'messages_after', room, 0)).map((m) => m.body), ['51', '52']);
});

test('personal cleanup counts UTF-8 bytes, preserves arrivals, peers, reads and unrelated notifications', async (t) => {
  const { db, rpc, send, notifications } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const old = '오이🍀';
  const first = await send(alice, room, old);
  await rpc(bob, 'read', room, first);
  const second = await send(alice, room, 'old');
  await db.exec("update private.chat_messages set created_at = now() - interval '91 days'");
  const recent = await send(alice, room, '최근');
  const stats = await rpc(bob, 'storage', room);
  assert.deepEqual(stats, {
    message_count: 3, body_bytes: Buffer.byteLength(old + 'old최근'),
    older_90_count: 2, older_90_through_id: second, older_90_bytes: Buffer.byteLength(old + 'old'), through_id: recent,
  });
  const [before] = await rpc(bob, 'list');
  const [peerBefore] = await rpc(alice, 'list');
  const another = await rpc(carol, 'create', [bob]);
  const unrelated = await send(carol, another, '다른 방');
  const arrival = await send(alice, room, '확인 중 도착');
  await assert.rejects(rpc(bob, 'clear', room, 99999, 0), denied);
  await assert.rejects(rpc(bob, 'clear', room, unrelated, 0), denied);
  await assert.rejects(rpc(bob, 'clear', room, null, 0), invalid);
  await assert.rejects(rpc(bob, 'clear', room, recent, 1), invalid);
  await db.query("update private.chat_messages set created_at=now()-interval '90 days 1 second' where id=$1",[recent]);
  assert.equal(await rpc(bob, 'clear', room, stats.older_90_through_id, 90), 2);
  assert.equal(await rpc(bob, 'clear', room, stats.older_90_through_id, 90), 0);
  const [after] = await rpc(bob, 'list');
  assert.equal(after.id, room);
  assert.notEqual(after.history_version, before.history_version);
  assert.equal(after.unread_count, 2);
  assert.equal(await rpc(bob, 'unread'), 3);
  assert.deepEqual((await rpc(bob, 'messages', room)).map((m) => m.id), [recent, arrival]);
  assert.deepEqual((await notifications()).map((n) => n.metadata.chat_message_id), [recent, unrelated, arrival]);
  assert.equal((await rpc(bob, 'storage', room)).older_90_count, 1);
  await assert.rejects(rpc(bob, 'read', room, second), denied);
  assert.equal(await rpc(bob, 'clear', room, stats.through_id, 0), 1);
  assert.equal(await rpc(bob, 'clear', room, stats.through_id, 0), 0);
  assert.deepEqual((await rpc(bob, 'messages', room)).map((m) => m.id), [arrival]);
  assert.deepEqual((await notifications()).map((n) => n.metadata.chat_message_id), [unrelated, arrival]);
  const [peerAfter] = await rpc(alice, 'list');
  assert.equal(peerAfter.history_version, peerBefore.history_version);
  assert.equal(peerAfter.members.find((m) => m.id === bob).last_read_id, first);
  assert.equal((await rpc(alice, 'storage', room)).message_count, 4);
});

test('physical purge waits for every participant, preserving retry keys without resurrecting text', async (t) => {
  const { db, rpc, send, notifications } = await database(t);
  const room = await rpc(alice, 'create', [bob]);
  const key = randomUUID();
  const original = await rpc(alice, 'send', room, '정리할 내용', key);
  assert.equal(await rpc(alice, 'clear', room, original, 0), 1);
  assert.equal((await rpc(alice, 'list'))[0].last_message, null);
  assert.equal((await rpc(bob, 'messages', room))[0].body, '정리할 내용');
  assert.equal((await notifications()).length, 1);
  assert.equal(await rpc(bob, 'clear', room, original, 0), 1);
  assert.deepEqual((await db.query('select * from private.chat_messages')).rows, []);
  assert.equal(await rpc(alice, 'send', room, '정리할 내용', key), original);
  assert.deepEqual(await rpc(bob, 'messages', room), []);
  assert.equal(await rpc(bob, 'unread'), 0);
  assert.deepEqual(await notifications(), []);
  const empty = await rpc(alice, 'storage', room);
  assert.deepEqual(empty, { message_count: 0, body_bytes: 0, older_90_count: 0, older_90_through_id: 0, older_90_bytes: 0, through_id: 0 });
  const next = await send(bob, room, '새 소식');
  assert.equal(await rpc(alice, 'clear', room, empty.through_id, 0), 0);
  assert.equal((await rpc(alice, 'messages', room))[0].id, next);
});

test('leaving releases only history unavailable to all remaining members', async (t) => {
  const { db, rpc, send } = await database(t);
  const group = await rpc(alice, 'create', [bob, carol]);
  const first = await send(alice, group, '첫 메시지');
  await rpc(bob, 'clear', group, first, 0);
  await rpc(carol, 'clear', group, first, 0);
  await rpc(bob, 'invite', group, [david]);
  const second = await send(bob, group, '다음 메시지');
  assert.equal((await rpc(alice, 'list'))[0].members.find((m) => m.id === bob).last_read_id, 0);
  assert.equal((await rpc(alice, 'messages', group)).length, 2);
  await rpc(alice, 'leave', group);
  assert.deepEqual((await db.query('select id from private.chat_messages')).rows, [{id: second}]);
  assert.deepEqual((await rpc(david, 'messages_after', group, 0)).map((m) => m.id), [second]);
  for (const who of [bob, carol, david]) await rpc(who, 'leave', group);
  assert.deepEqual((await db.query('select * from private.chat_purged_keys')).rows, []);
});

test('caps search at 50 profiles and creation and expansion at 30 real participants', async (t) => {
  const { db, rpc } = await database(t);
  await db.exec(`
    with users as (
      insert into auth.users select gen_random_uuid() from generate_series(1, 55) returning id
    )
    insert into public.profiles (id, nickname) select id, '오이' || row_number() over () from users;
  `);
  const people = await rpc(alice, 'people', '오이');
  assert.equal(people.length, 50);
  const ids = people.map((person) => person.id);
  await assert.rejects(rpc(alice, 'create', ids.slice(0, 30)), invalid);
  const room = await rpc(alice, 'create', ids.slice(0, 29));
  assert.equal((await rpc(alice, 'list'))[0].members.length, 30);
  await assert.rejects(rpc(alice, 'invite', room, [bob]), invalid);
  assert.deepEqual(await rpc(bob, 'list'), []);
});

test('existing native push pipeline emits only a generic alert on a linked device', async (t) => {
  const { db, rpc, send } = await database(t, { push: true });
  const session = randomUUID();
  await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [session, bob]);
  await db.query(`
    insert into private.mallinoi_push_installations
      (id, secret_hash, platform, token, environment, user_id, session_id, enabled, expires_at)
    values (gen_random_uuid(), 'test'::bytea, 'ios', repeat('a', 64), 'production', $1, $2, true, now() + interval '1 day')
  `, [bob, session]);
  const group = await rpc(alice, 'create', [bob, carol], '비공개 모임');
  await send(alice, group, '비공개 메시지');
  const pushes = await db.query('select title, body, path from public.claim_mallinoi_push_deliveries()');
  assert.deepEqual(pushes.rows, [{
    title: '새 메시지가 도착했어.', body: '앱에서 내용을 확인해줘.', path: '/notifications.html',
  }]);
});
