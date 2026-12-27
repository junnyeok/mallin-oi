import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const sql = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const posts = `
  create table public.posts (
    id bigint generated always as identity primary key,
    author_id uuid references auth.users on delete cascade,
    media_items jsonb not null default '[]',
    is_private boolean not null default true,
    test_secret text not null default 'key'
  );
  create function public.get_post_detail(p_id bigint, p_secret_password text default null)
    returns table(is_unlocked boolean) language sql stable as $$
      select author_id=auth.uid() or not is_private or test_secret=p_secret_password
        from public.posts where id=p_id
    $$;
`;
const schema = await Promise.all([
  sql('./fixtures/site-chat.sql'),
  sql('./fixtures/site-chat-preview.sql'),
  posts,
  ...[
    '000000_site_chat',
    '010000_site_chat_notification_cleanup',
    '013000_site_chat_emoticons',
    '015000_site_chat_attachments',
    '020000_site_chat_retention',
    '030000_site_chat_metrics',
  ].map((name) => sql(`../supabase/migrations/20261227${name}.sql`)),
]);
const media = await sql('../supabase/migrations/20261227040000_site_chat_media.sql');
const leaveSchema = Promise.all(
  [
    '20261227060000_site_chat_read_receipts',
    '20261227070000_site_chat_policy_only',
    '20261227080000_site_chat_inbox_leave',
  ].map((name) => sql(`../supabase/migrations/${name}.sql`)),
);
const [alice, bob, clara, dan] = Array.from({ length: 4 }, () => randomUUID());
const MiB = 2 ** 20,
  GiB = 1024 * MiB;
const denied = { code: '42501' };
const object = (scope = 'chat', ext = 'mp4', owner = alice) =>
  `${scope}/${owner}/${randomUUID()}.${ext}`;
async function setup(t, { legacy = false } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of schema) await db.exec(migration);
  for (const id of [alice, bob, clara, dan]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query("insert into public.profiles(id,nickname,is_admin) values($1,'회원',$2)", [
      id,
      id === dan,
    ]);
  }
  const run = (id, role, query, values = []) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id ?? '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query(query, values)).rows[0].result;
    });
  const as = (user, name, ...values) =>
    run(
      user,
      user == null ? 'service_role' : 'authenticated',
      `select public.${name}(${values.map((_, i) => '$' + (i + 1)).join(',')}) as result`,
      values,
    );
  const room = await as(alice, 'chat_create', [bob, clara]);
  const small = () =>
    as(alice, 'chat_send_attachment', room, '', randomUUID(), '작은.txt', 'text/plain', 'YWJj');
  const previous = legacy ? await small() : null;
  await db.exec(media);
  const register = (path, where = room, bytes = 220 * MiB, type = 'video/mp4', owner = alice) =>
    as(
      null,
      'community_media_register',
      owner,
      where ? 'chat' : 'private-post',
      where,
      path,
      type,
      bytes,
    );
  const send = (
    path,
    id = randomUUID(),
    sender = alice,
    name = '소풍.MP4',
    where = room,
    body = '가을 소풍',
  ) => as(sender, 'chat_send_media', where, body, id, name, path);
  const access = (user, id, where = room) => as(user, 'community_media_access', where, id, null);
  const readPost = (user, path, pwd) =>
    as(user, 'community_media_access', null, null, path, pwd ?? null);
  const pending = () => as(null, 'community_media_pending');
  const removed = (paths) => as(null, 'community_media_removed', paths);
  const reference = (path, author = alice) =>
    db
      .query('insert into public.posts(author_id,media_items) values ($1,$2) returning id', [
        author,
        JSON.stringify([{ type: 'video', path }]),
      ])
      .then((r) => r.rows[0].id);
  return {
    db,
    as,
    run,
    room,
    small,
    previous,
    register,
    send,
    access,
    readPost,
    pending,
    removed,
    reference,
  };
}

test('media RPCs require authentication and MFA, restrict worker calls, and share one account quota', async (t) => {
  const { db, as, run, room, register } = await setup(t);
  const path = object();
  const reserve = (id, scope, where, size) => as(id, 'community_media_reserve', scope, where, size);
  await assert.rejects(
    run(alice, 'anon', "select public.community_media_reserve('chat',$1,1)", [room]),
    denied,
  );
  await assert.rejects(
    run(alice, 'authenticated', 'select * from private.community_media_objects'),
    denied,
  );
  await assert.rejects(
    as(alice, 'community_media_register', alice, 'chat', room, path, 'video/mp4', 1),
    denied,
  );
  await assert.rejects(as(alice, 'community_media_pending'), denied);
  await assert.rejects(as(alice, 'community_media_removed', [path]), denied);
  await assert.rejects(reserve(dan, 'chat', room, 12), denied);
  assert.equal(await reserve(alice, 'chat', null, 12), false);
  assert.equal(await reserve(alice, 'post', room, 12), false);
  assert.equal(await reserve(alice, 'unknown', null, 12), false);
  assert.equal(await reserve(alice, 'chat', room, GiB + 1), false);
  assert.equal(await reserve(alice, 'chat', room, GiB), true);
  assert.equal(await reserve(alice, 'private-post', null, GiB), true);
  assert.equal(await reserve(alice, 'post', null, 1), false);
  for (let n = 0; n < 40; n++) assert.equal(await reserve(bob, 'post', null, 1), true);
  assert.equal(await reserve(bob, 'chat', room, 1), false);
  await db.exec("set test.mfa = 'false'");
  await assert.rejects(reserve(clara, 'post', null, 1), /MFA_REQUIRED/);
  await assert.rejects(as(bob, 'community_media_access', room, 1, null), /MFA_REQUIRED/);
  await db.exec("set test.mfa = 'true'");
  for (const [ext, type, max] of [
    ['mp4', 'video/mp4', GiB],
    ['jpg', 'image/jpeg', 20 * MiB],
    ['zip', 'application/zip', 50 * MiB],
  ]) {
    assert.equal(await register(object('chat', ext), room, max, type), true);
    assert.equal(await register(object('chat', ext), room, max + 1, type), false);
  }
  assert.equal(await register(object('chat', 'pdf'), null), false);
  assert.equal(await register(object('private-post', 'pdf'), null, 20, 'application/pdf'), false);
  assert.equal(await register(object('chat', 'html'), room, 5, 'text/html'), false);
  assert.equal(await register(object('chat', 'mp4', bob)), false);
  assert.equal(await register(object('chat', 'webm')), false);
  assert.equal(await register(path.replace('chat/', 'posts/')), false);
  assert.equal(await register(path.replace('chat/', 'chat/../')), false);
});

test('new R2 messages preserve legacy bytes, prevent replay or cross-room use, and protect private metadata', async (t) => {
  const { db, as, room, small, previous, register, send, access, readPost, pending, removed } =
    await setup(t, { legacy: true });
  await assert.rejects(small(), denied);
  const data = await as(bob, 'chat_download', room, previous);
  assert.equal(data.base64, 'YWJj');
  assert.equal(data.size_bytes, 3);
  assert.equal(await access(bob, previous), null);
  const path = object(),
    key = randomUUID();
  const other = await as(alice, 'chat_create', [bob]);
  await assert.rejects(send(path, key), denied);
  assert(await register(path));
  assert(!(await register(path, room, 1)));
  await assert.rejects(send(path, key, bob), denied);
  await assert.rejects(send(path, key, alice, 'x.mp4', other), denied);
  for (const name of ['../a.mp4', 'a.exe', 'a.mp4\n', 'a\u202e.mp4', 'a'.repeat(200) + '.mp4']) {
    await assert.rejects(send(path, key, alice, name), { code: '22023' });
  }
  await assert.rejects(send(path, key, alice, 'a.mp4', room, '[emo:free-1]'), denied);
  const id = await send(path, key);
  assert(await register(path));
  assert.equal(await send(path, key), id);
  await assert.rejects(send(path), denied);
  const [meta] = await as(bob, 'chat_attachments', room, [id]);
  assert.equal(meta.type, 'video/mp4');
  assert.equal(meta.storage, 'r2');
  assert.equal(meta.size_bytes, 220 * MiB);
  assert.equal(meta.name, '소풍.MP4');
  const sent = (await as(bob, 'chat_messages', room)).at(-1);
  assert.equal(Date.parse(meta.expires_at) - Date.parse(sent.created_at), 30 * 86400000);
  assert.deepEqual(await access(bob, id), { path, type: 'video/mp4', expires_at: meta.expires_at });
  assert.equal(await readPost(alice, path), null);
  assert.equal(await access(alice, id, other), null);
  await assert.rejects(access(dan, id), denied);
  const alerts = (await db.query('select * from public.user_notifications')).rows;
  assert(!JSON.stringify([alerts, meta, sent]).includes(path));
  assert(!JSON.stringify(alerts).includes(meta.name));
  const sizes = await as(alice, 'chat_storage', room);
  assert.equal(sizes.attachment_bytes, 220 * MiB + 3);
  assert.equal(sizes.attachment_count, 2);
  assert.equal(
    (await db.query('select payload from private.chat_attachments where message_id=$1', [id])).rows[0]
      .payload,
    null,
  );
  assert.deepEqual(await pending(), []);
  assert.equal(await removed([path]), 0);
});

test('room admission, blocking, clearing, leaving and early deletion remain effective for attached objects', async (t) => {
  const { db, as, room, register, send, access, pending, removed } = await setup(t);
  const path = object('chat', 'jpg');
  assert(await register(path, room, 20 * MiB, 'image/jpeg'));
  const id = await send(path, randomUUID(), alice, '오이.jpeg');
  await as(alice, 'chat_invite', room, [dan]);
  assert.equal(await access(dan, id), null);
  assert.deepEqual(await as(dan, 'chat_attachments', room, [id]), []);
  await db.query('insert into public.community_member_blocks values($1,$2)', [alice, bob]);
  assert.equal(await access(bob, id), null);
  assert.deepEqual(await as(bob, 'chat_attachments', room, [id]), []);
  await db.exec('delete from public.community_member_blocks');
  assert.equal((await access(bob, id)).path, path);
  await as(bob, 'chat_clear', room, id, 0);
  assert.equal(await access(bob, id), null);
  await as(clara, 'chat_leave', room);
  await assert.rejects(access(clara, id), denied);
  assert.deepEqual(await pending(), []);
  assert.equal((await access(alice, id)).path, path);
  await as(alice, 'chat_clear', room, id, 0);
  assert.deepEqual(await pending(), [path]);
  assert.equal(await removed([path]), 1);
  assert.equal(await removed([path]), 0);
  const another = object();
  assert(await register(another));
  await send(another);
  await db.query('delete from auth.users where id=$1', [alice]);
  assert.deepEqual(await pending(), [another]);
});

test('leaving a direct chat hides only the caller’s history and files before new delivery or reopening', async (t) => {
  const { db, as, run, register, send, access, pending } = await setup(t);
  for (const migration of await leaveSchema) await db.exec(migration);
  const room = await as(alice, 'chat_create', [bob]);
  const findRoom = async (user) => (await as(user, 'chat_list')).find((entry) => entry.id === room);
  const history = async (user) => (await as(user, 'chat_messages', room)).map((row) => row.id);
  const files = (user, ...ids) => as(user, 'chat_attachments', room, ids);
  const photoPath = object('chat', 'jpg');
  assert(await register(photoPath, room, 5, 'image/jpeg'));
  const photo = await send(photoPath, randomUUID(), alice, '이전.jpg', room);
  const legacyKey = randomUUID();
  const legacy = await as(bob, 'chat_send', room, '기존 첨부파일', legacyKey);
  await db.query(
    `with message as (
       update private.chat_messages set has_attachment=true where id=$1 returning id, created_at
     )
     insert into private.chat_attachments(message_id, name, mime_type, payload, expires_at)
     select id, '이전.txt', 'text/plain', decode('YWJj','base64'), created_at + interval '720 hours'
     from message`,
    [legacy],
  );
  assert.deepEqual(await history(alice), [photo, legacy]);
  assert.equal((await as(alice, 'chat_download', room, legacy)).base64, 'YWJj');
  assert.deepEqual(await as(bob, 'chat_receipt_counts', room, [legacy]), { [legacy]: 1 });
  await assert.rejects(as(clara, 'chat_leave', room), denied);
  await assert.rejects(run(alice, 'anon', 'select public.chat_leave($1)', [room]), denied);

  await as(alice, 'chat_leave', room);
  assert.equal(await findRoom(alice), undefined);
  assert.equal((await findRoom(bob)).last_message.id, legacy);
  assert.equal(await as(alice, 'chat_unread'), 0);
  assert.deepEqual(await history(bob), [photo, legacy]);
  assert.deepEqual(await as(bob, 'chat_receipt_counts', room, [legacy]), { [legacy]: 0 });
  await assert.rejects(history(alice), denied);
  await assert.rejects(files(alice, photo, legacy), denied);
  await assert.rejects(access(alice, photo, room), denied);
  await assert.rejects(as(alice, 'chat_download', room, legacy), denied);
  await assert.rejects(as(alice, 'chat_send', room, '이전 탭에서 보낸 메시지', randomUUID()), denied);
  await assert.rejects(as(alice, 'chat_read', room, legacy), denied);
  const alerts = (await db.query('select recipient_user_id from public.user_notifications')).rows;
  assert.deepEqual(alerts, [{ recipient_user_id: bob }]);
  assert.equal((await access(bob, photo, room)).path, photoPath);
  assert.deepEqual((await files(bob, photo, legacy)).map((file) => file.name), ['이전.jpg', '이전.txt']);
  assert.equal((await as(bob, 'chat_download', room, legacy)).base64, 'YWJj');
  assert.deepEqual(await pending(), []);

  assert.equal(await as(bob, 'chat_send', room, '기존 첨부파일', legacyKey), legacy);
  assert.equal(await as(bob, 'chat_create', [alice]), room);
  assert.equal(await findRoom(alice), undefined);
  const newPath = object('chat', 'jpg', bob);
  assert(await register(newPath, room, 5, 'image/jpeg', bob));
  const next = await send(newPath, randomUUID(), bob, '새 사진.jpg', room);
  assert.equal((await findRoom(alice)).unread_count, 1);
  assert.deepEqual(await history(alice), [next]);
  assert.equal((await access(alice, next, room)).path, newPath);
  assert.deepEqual((await files(alice, photo, legacy, next)).map((file) => file.message_id), [next]);
  assert.equal(await access(alice, photo, room), null);
  await assert.rejects(as(alice, 'chat_download', room, legacy), denied);

  await as(alice, 'chat_leave', room);
  assert.equal(await as(alice, 'chat_create', [bob]), room);
  assert.equal((await findRoom(alice)).last_message, null);
  assert.deepEqual(await history(alice), []);
  assert.deepEqual(await files(alice, photo, legacy, next), []);
  assert.equal(await access(alice, next, room), null);
  assert.deepEqual(await history(bob), [photo, legacy, next]);
  assert.equal((await access(bob, photo, room)).path, photoPath);
  assert.equal((await access(bob, next, room)).path, newPath);
  assert.equal((await as(bob, 'chat_download', room, legacy)).base64, 'YWJj');
  assert.deepEqual(await pending(), []);
});

test('leaving a group removes membership and a new invitation does not restore old photos', async (t) => {
  const { db, as, room, register, send, access } = await setup(t);
  for (const migration of await leaveSchema) await db.exec(migration);
  const path = object('chat', 'jpg');
  assert(await register(path, room, 5, 'image/jpeg'));
  const photo = await send(path, randomUUID(), alice, '이전.jpg', room);
  await as(bob, 'chat_leave', room);
  assert.deepEqual(await as(bob, 'chat_list'), []);
  await assert.rejects(as(bob, 'chat_messages', room), denied);
  await assert.rejects(access(bob, photo), denied);
  assert.equal((await access(clara, photo)).path, path);

  await as(alice, 'chat_invite', room, [bob]);
  assert.deepEqual(await as(bob, 'chat_messages', room), []);
  assert.deepEqual(await as(bob, 'chat_attachments', room, [photo]), []);
  assert.equal(await access(bob, photo), null);
  const next = await as(clara, 'chat_send', room, '다시 안녕', randomUUID());
  assert.deepEqual((await as(bob, 'chat_messages', room)).map((row) => row.id), [next]);
  assert.equal((await access(alice, photo)).path, path);
});

test('self-chat is private to one account, supports notes and photos, and reopens without old history', async (t) => {
  const { db, as, run, register, send, access, pending } = await setup(t);
  for (const migration of await leaveSchema) await db.exec(migration);
  await db.exec(await sql('../supabase/migrations/20261227090000_site_chat_self.sql'));

  await assert.rejects(run(alice, 'anon', 'select public.chat_create_self() as result'), denied);
  await assert.rejects(as(null, 'chat_create_self'), denied);
  await db.exec("set test.mfa='false'");
  await assert.rejects(as(alice, 'chat_create_self'), /MFA_REQUIRED/);
  await db.exec("set test.mfa='true'");

  const room = await as(alice, 'chat_create_self');
  assert.equal(await as(alice, 'chat_create_self'), room);
  const bobRoom = await as(bob, 'chat_create_self');
  assert.notEqual(room, bobRoom);
  const rooms = async (user) => (await as(user, 'chat_list')).filter((item) => item.kind === 'self');
  assert.deepEqual((await rooms(alice)).map((item) => item.id), [room]);
  assert.deepEqual((await rooms(bob)).map((item) => item.id), [bobRoom]);
  const [own] = await rooms(alice);
  assert.deepEqual(own.members.map((member) => member.id), [alice]);
  assert.equal(own.last_message, null);
  await assert.rejects(as(alice, 'chat_invite', room, [bob]), { code: '22023' });
  await assert.rejects(as(alice, 'chat_create', [alice]), { code: '22023' });

  await db.query("insert into public.user_store_items values ($1,'emo-cheer-01',150)", [alice]);
  await db.query("insert into public.user_emoticons values ($1,'emo-cheer-01','cheer-1',true)", [alice]);
  const noteKey = randomUUID();
  const note = await as(alice, 'chat_send', room, '준비물 [emo:cheer-1]', noteKey);
  const photoPath = object('chat', 'jpg');
  assert.equal(await as(alice, 'community_media_reserve', 'chat', room, 5), true);
  assert(await register(photoPath, room, 5, 'image/jpeg'));
  const photo = await send(photoPath, randomUUID(), alice, '기록.jpg', room);
  const history = async () => (await as(alice, 'chat_messages', room)).map((item) => item.id);
  assert.deepEqual(await history(), [note, photo]);
  assert.equal((await as(alice, 'chat_attachments', room, [photo]))[0].name, '기록.jpg');
  assert.equal((await access(alice, photo, room)).path, photoPath);
  assert.deepEqual(await as(alice, 'chat_receipt_counts', room, [note, photo]), { [note]: 0, [photo]: 0 });
  assert.equal((await rooms(alice))[0].unread_count, 0);
  assert.equal(await as(alice, 'chat_unread'), 0);
  assert.deepEqual((await db.query('select * from public.user_notifications')).rows, []);
  await assert.rejects(as(bob, 'chat_messages', room), denied);
  await assert.rejects(as(bob, 'chat_attachments', room, [photo]), denied);
  await assert.rejects(access(bob, photo, room), denied);
  await assert.rejects(as(bob, 'chat_send', room, '외부 입력', randomUUID()), denied);
  await assert.rejects(as(bob, 'chat_leave', room), denied);

  await as(alice, 'chat_leave', room);
  assert.deepEqual(await rooms(alice), []);
  await assert.rejects(history(), denied);
  await assert.rejects(access(alice, photo, room), denied);
  assert.equal(await as(alice, 'chat_create_self'), room);
  assert.deepEqual(await history(), []);
  assert.deepEqual(await as(alice, 'chat_attachments', room, [photo]), []);
  assert.equal(await access(alice, photo, room), null);
  assert.equal(await as(alice, 'chat_send', room, '준비물 [emo:cheer-1]', noteKey), note);
  assert.deepEqual(await history(), []);
  assert.deepEqual(await pending(), [photoPath]);
  const next = await as(alice, 'chat_send', room, '새 메모', randomUUID());
  assert.deepEqual(await history(), [next]);
  assert.deepEqual((await db.query('select * from public.user_notifications')).rows, []);
});

test('expired files disappear before collection and stay unavailable during leased cleanup and retry', async (t) => {
  const { db, as, room, register, send, access, pending, removed } = await setup(t);
  const path = object(),
    abandoned = object(),
    key = randomUUID();
  assert(await register(path));
  assert(await register(abandoned));
  const id = await send(path, key);
  const before = (await as(bob, 'chat_list'))[0];
  await db.query(
    "update private.chat_attachments set expires_at=now()-interval '1 second' where message_id=$1",
    [id],
  );
  assert.equal(await access(bob, id), null);
  assert.deepEqual(await as(bob, 'chat_attachments', room, [id]), []);
  assert.equal((await as(bob, 'chat_storage', room)).attachment_bytes, 0);
  assert.deepEqual(await pending(), [path]);
  const after = (await as(bob, 'chat_list'))[0];
  assert.notEqual(before.history_version, after.history_version);
  assert.equal(after.last_message.id, id);
  assert.equal((await as(bob, 'chat_messages', room))[0].has_attachment, true);
  assert.deepEqual(await pending(), []);
  assert.equal(await send(path, key), id);
  assert(!(await register(path)));
  await assert.rejects(send(path), denied);
  await db.query(
    "update private.community_media_objects set retire_at=now()-interval '1 second' where path=$1",
    [abandoned],
  );
  await assert.rejects(send(abandoned), denied);
  assert.deepEqual(await pending(), [abandoned]);
  await db.exec("update private.community_media_objects set claimed_until=now()-interval '1 second'");
  assert.deepEqual(await pending(), [path, abandoned].sort());
  assert.equal(await removed([path, abandoned]), 2);
  assert.deepEqual(await pending(), []);
});

test('secret post videos bind to exact author, use existing read checks, and retain all live references', async (t) => {
  const { db, register, reference, readPost, pending, removed } = await setup(t);
  const path = object('private-post');
  assert(await register(path, null));
  assert.equal((await readPost(alice, path)).path, path);
  assert.equal(await readPost(bob, path, 'key'), null);
  await assert.rejects(reference(path, bob), denied);
  const first = await reference(path);
  assert.equal(await readPost(bob, path, 'wrong'), null);
  assert.equal(await readPost(dan, path), null);
  assert.equal((await readPost(bob, path, 'key')).path, path);
  assert.equal((await readPost(alice, path)).expires_at, null);
  await db.query('insert into public.community_member_blocks values($1,$2)', [alice, bob]);
  assert.equal(await readPost(bob, path, 'key'), null);
  await db.exec('delete from public.community_member_blocks');
  await db.query('update public.posts set is_private=false where id=$1', [first]);
  assert.equal((await readPost(bob, path)).path, path);
  const second = await reference(path);
  await db.query('delete from public.posts where id=$1', [first]);
  assert.deepEqual(await pending(), []);
  assert.equal(await readPost(bob, path), null);
  assert.equal((await readPost(bob, path, 'key')).path, path);
  assert.equal(await removed([path]), 0);
  await db.query("update public.posts set media_items='[]' where id=$1", [second]);
  assert.equal(await readPost(bob, path, 'key'), null);
  assert.equal(await readPost(alice, path), null);
  assert.deepEqual(await pending(), [path]);
  await assert.rejects(reference(path), denied);
  assert.equal(await removed([path]), 1);
  assert.deepEqual(await pending(), []);
});

test('cleanup caps each lease at 200 and ignores unrelated post media', async (t) => {
  const { db, register, readPost, pending, removed, reference } = await setup(t);
  const unrelated = object('posts');
  await reference(unrelated);
  assert.equal(await readPost(bob, unrelated, 'key'), null);
  const fresh = object('private-post');
  assert(await register(fresh, null));
  await db.query(
    `insert into private.community_media_objects(path,owner_id,scope,mime_type,size_bytes,retire_at)
    select 'private-post/' || $1::text || '/' || gen_random_uuid()::text || '.mp4',$1::uuid,
      'private-post','video/mp4',12,now()-interval '1 hour' from generate_series(1,205)`,
    [alice],
  );
  const a = await pending(),
    b = await pending();
  assert.equal(a.length, 200);
  assert.equal(b.length, 5);
  assert.equal(new Set([...a, ...b]).size, 205);
  await assert.rejects(removed([...a, ...b]), { code: '22023' });
  assert.equal(await removed(a), 200);
  assert.equal(await removed(b), 5);
  assert.deepEqual(await pending(), []);
  assert.equal((await readPost(alice, fresh)).path, fresh);
});

async function installAlbums({ db }) {
  for (const migration of await leaveSchema) await db.exec(migration);
  await db.exec(await sql('../supabase/migrations/20261227090000_site_chat_self.sql'));
  await db.exec(await sql('../supabase/migrations/20261227100000_site_chat_albums.sql'));
}

test('an ordered album is one message with one notification per recipient and private item reads', async (t) => {
  const { db, as, run, room, register, access, send, previous, readPost } = await setup(t, {
    legacy: true,
  });
  const oldPhoto = object('chat', 'jpg');
  assert(await register(oldPhoto, room, 4, 'image/jpeg'));
  const oldId = await send(oldPhoto, randomUUID(), alice, '이전.jpeg');
  await installAlbums({ db });
  assert.equal((await as(bob, 'chat_download', room, previous)).base64, 'YWJj');
  assert.equal((await access(bob, oldId)).path, oldPhoto);
  const [single] = await as(bob, 'chat_attachments', room, [oldId]);
  assert.equal(single.items, undefined);
  assert.equal(single.name, '이전.jpeg');
  await as(bob, 'chat_read', room, oldId);
  const privateVideo = object('private-post');
  assert(await register(privateVideo, null));
  assert.equal((await readPost(alice, privateVideo)).path, privateVideo);
  assert.equal(await readPost(bob, privateVideo), null);

  const files = [
    { path: object('chat', 'jpg'), name: '사진.jpeg' },
    { path: object('chat', 'mp4'), name: '동영상.mp4' },
    { path: object('chat', 'png'), name: '그림.png' },
  ];
  assert(await register(files[0].path, room, 6, 'image/jpeg'));
  assert(await register(files[1].path, room, 8, 'video/mp4'));
  assert(await register(files[2].path, room, 11, 'image/png'));
  const key = randomUUID();
  const album = (items) => as(alice, 'chat_send_album', room, '모음', key, JSON.stringify(items));
  const id = await album(files);
  assert.equal(await album(files.toReversed()), id);
  const history = await as(bob, 'chat_messages', room);
  assert.equal(history.length, 3);
  assert.equal(history.at(-1).body, '모음');
  assert.equal(await as(bob, 'chat_unread'), 1);
  assert.deepEqual(await as(alice, 'chat_receipt_counts', room, [id]), { [id]: 2 });
  await as(bob, 'chat_read', room, id);
  assert.deepEqual(await as(alice, 'chat_receipt_counts', room, [id]), { [id]: 1 });
  const alerts = (
    await db.query(
      "select * from public.user_notifications where metadata->>'chat_message_id'=$1",
      [String(id)],
    )
  ).rows;
  assert.equal(alerts.length, 2);
  assert.deepEqual(new Set(alerts.map((r) => r.recipient_user_id)), new Set([bob, clara]));
  const meta = await as(bob, 'chat_attachments', room, [id]);
  assert.equal(meta.length, 1);
  const [{ items, ...first }] = meta;
  assert.deepEqual(first, items[0]);
  assert.deepEqual(
    items.map((f) => f.name),
    files.map((f) => f.name),
  );
  assert.deepEqual(
    items.map((f) => f.size_bytes),
    [6, 8, 11],
  );
  assert.equal((await access(bob, id)).path, files[0].path);
  const grant = (user, i) => as(user, 'community_media_access', room, id, null, null, i);
  for (const [i, f] of files.entries()) {
    assert.equal((await grant(bob, i)).path, f.path);
    assert.equal(items[i].storage, 'r2');
    assert.equal(
      Date.parse(items[i].expires_at) - Date.parse(history.at(-1).created_at),
      30 * 86400000,
    );
    assert(!JSON.stringify([history, meta, alerts]).includes(f.path));
    assert(!JSON.stringify(alerts).includes(f.name));
  }
  assert.equal(await grant(bob, 3), null);
  await assert.rejects(as(bob, 'chat_download', room, id), denied);
  await assert.rejects(grant(dan, 2), denied);
  await as(alice, 'chat_invite', room, [dan]);
  assert.equal(await grant(dan, 2), null);
  await db.query('insert into public.community_member_blocks values ($1,$2)', [bob, alice]);
  assert.deepEqual(await as(bob, 'chat_attachments', room, [id]), []);
  assert.equal(await grant(bob, 1), null);
  await as(clara, 'chat_leave', room);
  await assert.rejects(grant(clara, 2), denied);
  assert.equal((await grant(alice, 2)).path, files[2].path);
  await assert.rejects(as(alice, 'chat_storage', room), denied);
  const stats = await run(alice, 'postgres', 'select public.chat_storage($1) as result', [room]);
  assert.equal(stats.message_count, 3);
  assert.equal(stats.attachment_count, 5);
  assert.equal(stats.attachment_bytes, 3 + 4 + 6 + 8 + 11);
  assert.equal(
    stats.body_bytes,
    history.reduce((n, m) => n + Buffer.byteLength(m.body), 0),
  );
});

test('album claims are atomic and enforce ownership, room, valid names, media types and 2–10 items', async (t) => {
  const { db, as, run, register, room, send } = await setup(t);
  await installAlbums({ db });
  const prepare = async (where = room, owner = alice, ext = 'jpg', type = 'image/jpeg') => {
    const path = object('chat', ext, owner);
    assert(await register(path, where, 10, type, owner));
    return { path, name: '여행.' + ext };
  };
  const first = await prepare();
  const second = await prepare();
  const foreign = await prepare(room, bob);
  const other = await prepare(await as(alice, 'chat_create_self'));
  const doc = await prepare(room, alice, 'pdf', 'application/pdf');
  const album = (files, body = '') =>
    as(alice, 'chat_send_album', room, body, randomUUID(), JSON.stringify(files));
  const invalid = { code: '22023' };
  await assert.rejects(
    run(alice, 'anon', "select public.chat_send_album($1,'',gen_random_uuid(),'[]')", [room]),
    denied,
  );
  await assert.rejects(as(null, 'chat_send_album', room, '', randomUUID(), '[]'), denied);
  await db.exec("set test.mfa='false'");
  await assert.rejects(album([first, second]), /MFA_REQUIRED/);
  await db.exec("set test.mfa='true'");
  for (const bad of [null, {}, [], [first], Array(11).fill(first), [first, doc], [first, {}]]) {
    await assert.rejects(album(bad), invalid);
  }
  for (const name of ['다른.png', '../x.jpg', 'x\u202e.jpg', null]) {
    await assert.rejects(album([first, { ...second, name }]), invalid);
  }
  for (const bad of [foreign, other, first, { path: object('chat', 'jpg'), name: '사진.jpg' }]) {
    await assert.rejects(album([first, bad]), denied);
  }
  await assert.rejects(album([first, second], '[emo:free-1]'), denied);
  assert.deepEqual(await as(bob, 'chat_messages', room), []);
  assert.equal((await db.query('select * from public.user_notifications')).rows.length, 0);
  const ten = [first, second];
  while (ten.length < 10) ten.push(await prepare());
  const id = await album(ten);
  assert.equal((await as(bob, 'chat_attachments', room, [id]))[0].items.length, 10);
  assert.equal(
    (await as(bob, 'community_media_access', room, id, null, null, 9)).path,
    ten[9].path,
  );
  await assert.rejects(album([first, second]), denied);
  await assert.rejects(send(first.path, randomUUID(), alice, first.name), denied);
  const single = await send(doc.path, randomUUID(), alice, doc.name);
  assert.equal((await as(bob, 'chat_attachments', room, [single]))[0].type, 'application/pdf');
});

test('album expiry and self-chat leave retire every object without reviving files on retry', async (t) => {
  const { db, as, register, pending, removed } = await setup(t);
  await installAlbums({ db });
  const room = await as(alice, 'chat_create_self');
  const pair = async () => {
    const paths = [object('chat', 'gif'), object('chat', 'gif')];
    for (const path of paths) assert(await register(path, room, 18, 'image/gif'));
    const key = randomUUID();
    const files = JSON.stringify(paths.map((path) => ({ path, name: '사진.gif' })));
    const send = () => as(alice, 'chat_send_album', room, '', key, files);
    return { id: await send(), send, paths: paths.toSorted() };
  };
  const expired = await pair();
  const live = await pair();
  assert.equal((await db.query('select * from public.user_notifications')).rows.length, 0);
  assert.equal(await as(alice, 'chat_unread'), 0);
  await assert.rejects(as(bob, 'community_media_access', room, live.id, null, null, 1), denied);
  await db.query(
    "update private.chat_attachments set expires_at=now()-interval '1 second' where message_id=$1",
    [expired.id],
  );
  for (const i of [0, 1]) {
    assert.equal(await as(alice, 'community_media_access', room, expired.id, null, null, i), null);
  }
  assert.deepEqual(await as(alice, 'chat_attachments', room, [expired.id]), []);
  assert.deepEqual(await pending(), expired.paths);
  assert.equal(await removed(expired.paths), 2);
  assert.equal(await expired.send(), expired.id);
  assert.deepEqual(await as(alice, 'chat_attachments', room, [expired.id]), []);
  assert.equal((await as(alice, 'chat_attachments', room, [live.id]))[0].items.length, 2);
  await as(alice, 'chat_leave', room);
  assert.deepEqual(await pending(), live.paths);
  assert.equal(await removed(live.paths), 2);
  assert.equal(await as(alice, 'chat_create_self'), room);
  assert.equal(await live.send(), live.id);
  assert.deepEqual(await as(alice, 'chat_messages', room), []);
  assert.deepEqual(await pending(), []);
});
