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
