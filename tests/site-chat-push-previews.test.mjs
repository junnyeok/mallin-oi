import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const migrations = [
  '20261129000000_mallinoi_native_push',
  '20261202020000_mallinoi_push_all_notifications',
  '20261208000000_mallinoi_push_public_post_previews',
  '20261227000000_site_chat',
  '20261227010000_site_chat_notification_cleanup',
  '20261227013000_site_chat_emoticons',
  '20261227015000_site_chat_attachments',
  '20261227020000_site_chat_retention',
  '20261227040000_site_chat_media',
  '20261227080000_site_chat_inbox_leave',
  '20261227090000_site_chat_self',
  '20261227100000_site_chat_albums',
  '20261227110000_site_chat_push_previews',
  '20261227130000_site_chat_wait_for_first_message',
  '20261227140000_site_chat_inbox_order',
  '20261227150000_site_chat_personal_title',
];
const [sender, recipient, thirdMember, outsider] = Array.from({ length: 4 }, () => randomUUID());
const senderName = '말린오이 🌿';

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await sql('./fixtures/site-chat.sql'));
  await db.exec(await sql('./fixtures/site-chat-preview.sql'));
  await db.exec(`
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table public.posts (id bigint primary key, author_id uuid, title text, is_private boolean, media_items jsonb);
    create table public.post_comments (id bigint primary key, post_id bigint, author_id uuid, body text);
    create function public.get_post_detail(bigint, text) returns table(is_unlocked boolean)
      language sql stable as $$ select false $$;
  `);
  for (const name of migrations) {
    await db.exec(await sql(`../supabase/migrations/${name}.sql`));
  }
  for (const [id, nickname] of [[sender, senderName], [recipient, '수신 회원'], [thirdMember, '다른 참여자'], [outsider, '외부 회원']]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles (id, nickname) values ($1, $2)', [id, nickname]);
  }
  async function connect(user, platform = 'ios') {
    const session = randomUUID();
    await db.query('insert into auth.sessions(id, user_id) values ($1, $2)', [session, user]);
    const token = platform === 'ios' ? randomUUID().replaceAll('-', '').repeat(2) : `test:${session}`;
    await db.query(`
      insert into private.mallinoi_push_installations
        (id, secret_hash, platform, token, environment, user_id, session_id, enabled, expires_at)
      values (gen_random_uuid(), 'test'::bytea, $1, $2, 'production', $3, $4, true, now() + interval '1 day')
    `, [platform, token, user, session]);
    return session;
  }
  const run = (user, role, query, args = []) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query(query, args)).rows;
    });
  async function call(user, name, ...args) {
    const params = args.map((_, i) => '$' + (i + 1)).join(',');
    const [row] = await run(user, user ? 'authenticated' : 'service_role',
      `select public.${name}(${params}) as result`, args);
    return row.result;
  }
  const claim = () => run(null, 'service_role', 'select * from public.claim_mallinoi_push_deliveries()');
  const send = (room, text) => call(sender, 'chat_send', room, text, randomUUID());
  return { db, connect, run, call, claim, send };
}

test('personal room titles are private, resettable and cleared on leave', async (t) => {
  const { call, send, run } = await setup(t);
  const group = await call(sender, 'chat_create', [recipient, thirdMember], '공통 제목');
  const find = async (user, id) => (await call(user, 'chat_list')).find(room => room.id === id);
  const rename = (user, id, value) => call(user, 'chat_set_title', id, value);
  await assert.rejects(run(sender, 'anon', 'select public.chat_set_title($1,$2)', [group, '금지']), { code: '42501' });
  await assert.rejects(rename(outsider, group, '금지'), { code: '42501' });
  await assert.rejects(rename(recipient, group, '숨겨진 방'), { code: '42501' });
  await rename(sender, group, '  나만의 제목  ');
  assert.deepEqual(await call(recipient, 'chat_list'), []);
  await send(group, '새 메시지');
  assert.equal((await find(sender, group)).personal_title, '나만의 제목');
  assert.equal((await find(recipient, group)).personal_title, null);
  assert.equal((await find(recipient, group)).title, '공통 제목');
  await assert.rejects(rename(sender, group, '장'.repeat(41)), { code: '22023' });
  await assert.rejects(rename(sender, group, '줄\n바꿈'), { code: '22023' });
  await rename(sender, group, ' ');
  assert.equal((await find(sender, group)).personal_title, null);
  assert.equal((await find(sender, group)).title, '공통 제목');
  await rename(recipient, group, '초대받은 사람의 제목');
  for (const participant of [sender, recipient, thirdMember]) {
    const room = await find(participant, group);
    assert.equal(room.title, '공통 제목');
    assert.equal(room.personal_title, participant === recipient ? '초대받은 사람의 제목' : null);
  }
  const direct = await call(sender, 'chat_create', [recipient], null);
  await send(direct, '오이');
  await rename(sender, direct, '내 이름');
  await rename(recipient, direct, '다른 이름');
  await call(sender, 'chat_leave', direct);
  await assert.rejects(rename(sender, direct, '나간 방'), { code: '42501' });
  await call(sender, 'chat_create', [recipient], null);
  assert.equal((await find(sender, direct)).personal_title, null);
  assert.equal((await find(recipient, direct)).personal_title, '다른 이름');
  const self = await call(sender, 'chat_create_self');
  await rename(sender, self, '메모장');
  assert.equal((await find(sender, self)).personal_title, '메모장');
});

test('chat previews reach both bound platforms and stay out of stored push batches', async (t) => {
  const { db, connect, run, call, claim, send } = await setup(t);
  await connect(recipient);
  await connect(recipient, 'android');
  await connect(outsider);
  const group = await call(sender, 'chat_create', [recipient, thirdMember], '비공개 모임');
  await send(group, '오늘 저녁\n\t라면 먹자! 🍜');
  await send(group, '가'.repeat(100));
  await assert.rejects(
    run(recipient, 'authenticated', 'select * from public.claim_mallinoi_push_deliveries()'),
    { code: '42501' },
  );
  const deliveries = await claim();
  assert.equal(deliveries.length, 4);
  for (const platform of ['ios', 'android']) {
    const toPlatform = deliveries.filter((row) => row.platform === platform);
    assert.equal(toPlatform.length, 2);
    assert.deepEqual(new Set(toPlatform.map((row) => row.title)), new Set([senderName]));
    assert.deepEqual(new Set(toPlatform.map((row) => row.body)),
      new Set(['오늘 저녁 라면 먹자! 🍜', '가'.repeat(77) + '...']));
    assert.ok(toPlatform.every((row) => row.path === '/notifications.html?chatRoom=' + group));
  }
  assert.ok((await db.query('select body from private.mallinoi_push_batches')).rows
    .every((row) => row.body === '앱에서 내용을 확인해줘.'));
  assert.ok((await db.query('select message from public.user_notifications')).rows
    .every((row) => row.message === '채팅에서 확인해줘.'));
});

test('chat push only exposes attachment types, safe captions, and an emoticon label', async (t) => {
  const { db, connect, call, claim, send } = await setup(t);
  await connect(recipient);
  const room = await call(sender, 'chat_create', [recipient]);
  await db.query('insert into public.user_store_items values ($1, $2, 2)', [sender, 'emo-test']);
  await db.query('insert into public.user_emoticons values ($1, $2, $3, false)',
    [sender, 'emo-test', 'test-sticker']);
  await send(room, '[emo:test-sticker]');

  async function register(extension, type) {
    const path = `chat/${sender}/${randomUUID()}.${extension}`;
    await call(null, 'community_media_register', sender, 'chat', room, path, type, 100);
    return { path, name: `비공개 파일명.${extension}` };
  }
  const photo = await register('jpg', 'image/jpeg');
  await call(sender, 'chat_send_media', room, '', randomUUID(), photo.name, photo.path);
  const movie = await register('mp4', 'video/mp4');
  await call(sender, 'chat_send_media', room, '오늘 산책', randomUUID(), movie.name, movie.path);
  const file = await register('pdf', 'application/pdf');
  await call(sender, 'chat_send_media', room, '', randomUUID(), file.name, file.path);
  const album = [await register('jpg', 'image/jpeg'), await register('mp4', 'video/mp4')];
  await call(sender, 'chat_send_album', room, '', randomUUID(), JSON.stringify(album));

  const rows = await claim();
  assert.equal(rows.length, 5);
  const bodies = rows.map((row) => row.body);
  assert.ok(bodies.some((body) => /^이모티콘/.test(body)));
  assert.ok(bodies.some((body) => /^사진(?!·동영상)/.test(body)));
  assert.ok(bodies.some((body) => /^동영상.*오늘 산책/.test(body)));
  assert.ok(bodies.some((body) => /^파일/.test(body)));
  assert.ok(bodies.some((body) => /^사진·동영상.*2/.test(body)));
  assert.doesNotMatch(bodies.join('\n'), /비공개 파일명|chat\/|\[emo:/);
});

test('a direct chat appears to its recipient only after the first successful send', async (t) => {
  const { db, connect, call, claim, send } = await setup(t);
  await connect(recipient);
  const room = await call(sender, 'chat_create', [recipient]);
  assert.equal((await call(sender, 'chat_list'))[0].id, room);
  assert.deepEqual(await call(recipient, 'chat_list'), []);
  assert.deepEqual(await call(outsider, 'chat_list'), []);
  assert.equal(Number(await call(recipient, 'chat_unread')), 0);
  await assert.rejects(call(recipient, 'chat_messages', room), { code: '42501' });
  await assert.rejects(send(room, '[emo:unowned-sticker]'), { code: '42501' });
  assert.deepEqual(await call(recipient, 'chat_list'), []);
  assert.deepEqual(await claim(), []);

  await db.query('insert into public.user_store_items values ($1, $2, 2)', [sender, 'emo-test']);
  await db.query('insert into public.user_emoticons values ($1, $2, $3, false)',
    [sender, 'emo-test', 'test-sticker']);
  const message = await send(room, '[emo:test-sticker]');
  const [thread] = await call(recipient, 'chat_list');
  assert.equal(thread.id, room);
  assert.equal(String(thread.last_message.id), String(message));
  assert.equal(thread.unread_count, 1);
  assert.equal((await call(recipient, 'chat_messages', room))[0].body, '[emo:test-sticker]');
  const [delivery, ...duplicates] = await claim();
  assert.deepEqual(duplicates, []);
  assert.equal(delivery.path, '/notifications.html?chatRoom=' + room);
});

test('a group and its pending invitations appear together on a successful first album', async (t) => {
  const { call } = await setup(t);
  const room = await call(sender, 'chat_create', [recipient, thirdMember], '첫 사진');
  await call(sender, 'chat_invite', room, [outsider]);
  for (const member of [recipient, thirdMember, outsider]) {
    assert.deepEqual(await call(member, 'chat_list'), []);
    await assert.rejects(call(member, 'chat_messages', room), { code: '42501' });
  }

  const album = [];
  for (const extension of ['jpg', 'png']) {
    const path = `chat/${sender}/${randomUUID()}.${extension}`;
    await call(null, 'community_media_register', sender, 'chat', room, path,
      extension === 'jpg' ? 'image/jpeg' : 'image/png', 100);
    album.push({ path, name: `사진.${extension}` });
  }
  const message = await call(sender, 'chat_send_album', room, '', randomUUID(), JSON.stringify(album));
  for (const member of [recipient, thirdMember, outsider]) {
    assert.equal((await call(member, 'chat_list'))[0].id, room);
    const [received] = await call(member, 'chat_messages', room);
    assert.equal(String(received.id), String(message));
    assert.equal(received.has_attachment, true);
  }
});

test('the newest incoming message moves its room above other conversations and empty rooms', async (t) => {
  const { db, call, send } = await setup(t);
  const direct = await call(sender, 'chat_create', [recipient]);
  const group = await call(thirdMember, 'chat_create', [recipient, sender], '단체 채팅');
  const directMessage = await send(direct, '먼저 온 메시지');
  await db.query("update private.chat_messages set created_at = now() - interval '1 hour' where id = $1",
    [directMessage]);
  const groupMessage = await call(thirdMember, 'chat_send', group, '나중에 온 메시지', randomUUID());
  await db.query("update private.chat_messages set created_at = now() - interval '30 minutes' where id = $1",
    [groupMessage]);
  const draft = await call(recipient, 'chat_create', [outsider]);
  const inbox = async () => (await call(recipient, 'chat_list')).map(({ id }) => id);

  assert.deepEqual(await inbox(), [group, direct, draft]);
  await call(recipient, 'chat_read', group, groupMessage);
  assert.deepEqual(await inbox(), [group, direct, draft]);

  await send(direct, '방금 도착한 메시지');
  assert.deepEqual(await inbox(), [direct, group, draft]);
  await call(recipient, 'chat_send', draft, '첫 메시지', randomUUID());
  assert.deepEqual(await inbox(), [draft, direct, group]);
});

test('a queued chat preview is discarded if it is read, muted, blocked, inaccessible or expired', async (t) => {
  const { db, connect, call, claim, send } = await setup(t);
  await connect(recipient);
  await connect(outsider);
  const create = () => call(sender, 'chat_create', [recipient, thirdMember]);
  const readRoom = await create();
  const readMessage = await send(readRoom, '읽은 내용');
  await call(recipient, 'chat_read', readRoom, readMessage);

  const mutedRoom = await create();
  await send(mutedRoom, '알림을 끈 방의 내용');
  await call(recipient, 'chat_mute', mutedRoom, true);

  const leftRoom = await create();
  await send(leftRoom, '나간 방의 내용');
  await call(recipient, 'chat_leave', leftRoom);

  const expiredRoom = await create();
  const expired = await send(expiredRoom, '기한이 지난 내용');
  await db.query("update private.chat_messages set created_at = now() - interval '2 years' where id = $1", [expired]);

  const blockedRoom = await create();
  await send(blockedRoom, '차단한 회원이 보낸 내용');
  await db.query('insert into public.community_member_blocks values ($1, $2)', [recipient, sender]);

  // A malformed internal notification must not bypass room membership, either.
  const outsiderRoom = await call(sender, 'chat_create', [thirdMember]);
  const privateId = await send(outsiderRoom, '채팅방 밖의 내용');
  await db.query(`
    insert into public.user_notifications(recipient_user_id, actor_user_id, notification_type, title, action_url, metadata)
    values ($1, $2, 'chat_message', '새 메시지', $3, jsonb_build_object('chat_message_id', $4::bigint))
  `, [outsider, sender, '/chat.html?room=' + outsiderRoom, privateId]);
  assert.deepEqual(await claim(), []);
});

test('a delivery retry rechecks chat access and the device session', async (t) => {
  const { db, connect, call, claim, send } = await setup(t);
  const session = await connect(recipient);
  const room = await call(sender, 'chat_create', [recipient]);
  await send(room, '처음에는 볼 수 있는 대화');
  const [initial] = await claim();
  assert.equal(initial.body, '처음에는 볼 수 있는 대화');
  assert.equal(await call(null, 'finish_mallinoi_push_delivery', initial.delivery_id, initial.lease_id, 'retry'), true);
  await db.query("update private.mallinoi_push_deliveries set next_attempt_at = now() - interval '1 second' where id = $1",
    [initial.delivery_id]);
  await call(recipient, 'chat_mute', room, true);
  assert.deepEqual(await claim(), []);
  await call(recipient, 'chat_mute', room, false);
  await send(room, '로그아웃 전 도착한 대화');
  await db.query('delete from auth.sessions where id = $1', [session]);
  assert.deepEqual(await claim(), []);
});

test('existing public-post previews still use their existing payload', async (t) => {
  const { db, connect, claim } = await setup(t);
  await connect(recipient);
  await db.query("insert into public.posts (id, title, is_private) values (7, '게시물 제목', false)");
  await db.query(`
    insert into public.user_notifications (recipient_user_id, actor_user_id, notification_type, title, post_id)
    values ($1, $2, 'post_reaction_like', '게시물에 좋아요가 달렸어.', 7)
  `, [recipient, sender]);
  await db.exec("update private.mallinoi_push_batches set send_after = now() - interval '1 second'");
  const [row] = await claim();
  assert.equal(row.title, '게시물에 좋아요가 달렸어.');
  assert.equal(row.body, '게시물 제목');
  assert.equal(row.path, '/post.html?id=7');
});
