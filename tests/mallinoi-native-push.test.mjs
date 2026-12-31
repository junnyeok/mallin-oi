import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const migration = await readFile(
  new URL('../supabase/migrations/20261129000000_mallinoi_native_push.sql', import.meta.url),
  'utf8',
);
const allNotificationsMigration = await readFile(
  new URL('../supabase/migrations/20261202020000_mallinoi_push_all_notifications.sql', import.meta.url),
  'utf8',
);
const postPreviewsMigration = await readFile(
  new URL('../supabase/migrations/20261208000000_mallinoi_push_public_post_previews.sql', import.meta.url),
  'utf8',
);
const postPushReceiptsMigration = await readFile(
  new URL('../supabase/migrations/20261231090000_mallinoi_post_push_receipts.sql', import.meta.url),
  'utf8',
);

const id = (suffix) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
const owner = id(1);
const secondUser = id(2);
const ownerSession = id(11);
const secondSession = id(12);
const iosDevice = id(21);
const androidDevice = id(22);
const installationSecret = 'a'.repeat(64);
const iosToken = 'a1'.repeat(32);
const androidToken = 'abc123:ABC_123abc-123xyz';

async function database(t, { upgrade = true } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table auth.sessions (
      id uuid primary key, user_id uuid references auth.users, not_after timestamptz
    );
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid
    $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object('session_id', nullif(current_setting('test.session', true), ''))
    $$;
    create function public.require_account_mfa() returns void language plpgsql stable as $$
    begin
      if auth.uid() is null or current_setting('test.mfa', true) is distinct from 'verified' then
        raise exception 'MFA_REQUIRED';
      end if;
    end
    $$;
    create table public.user_notifications (
      id bigint generated always as identity primary key,
      recipient_user_id uuid not null references auth.users,
      actor_user_id uuid references auth.users,
      actor_nickname text,
      notification_type text not null,
      post_id bigint,
      comment_id bigint,
      item_id text,
      metadata jsonb,
      title text not null default '개별 알림',
      message text not null default '잠금 화면에 표시하지 않는 본문',
      action_url text,
      is_read boolean not null default false,
      read_at timestamptz
    );
    create table public.posts (id bigint primary key, title text, is_private boolean not null default false);
    create table public.post_comments (id bigint primary key, post_id bigint not null, author_id uuid not null, body text not null);
    insert into auth.users values ('${owner}'), ('${secondUser}');
    insert into auth.sessions (id, user_id) values
      ('${ownerSession}', '${owner}'), ('${secondSession}', '${secondUser}');
  `);
  await db.exec(migration);
  if (upgrade) await db.exec(allNotificationsMigration);
  return db;
}

async function rpc(db, role, name, args = [], user = owner, session = ownerSession, mfa = 'verified') {
  await db.query("select set_config('test.uid', $1, false), set_config('test.session', $2, false), set_config('test.mfa', $3, false)", [user, session, mfa]);
  await db.exec(`set role ${role}`);
  try {
    const placeholders = args.map((_, index) => `$${index + 1}`).join(', ');
    return (await db.query(`select * from public.${name}(${placeholders})`, args)).rows;
  } finally {
    await db.exec('reset role');
  }
}

function beginArgs(device, code, platform = 'ios', token = iosToken) {
  return [device, installationSecret, code, platform, token, 'production'];
}

async function registerIOS(db, device = iosDevice, token = iosToken) {
  const code = id(31);
  await rpc(db, 'anon', 'begin_mallinoi_push_pairing', beginArgs(device, code, 'ios', token));
  await rpc(db, 'authenticated', 'claim_mallinoi_push_device', [code]);
}

async function registerAndroid(db) {
  const code = id(34);
  const stage = 'stage_android_mallinoi_push_pairing';
  await rpc(db, 'anon', 'begin_mallinoi_push_pairing', beginArgs(androidDevice, code, 'android', androidToken));
  const proof = (await rpc(db, 'authenticated', stage, [code]))[0][stage];
  await rpc(db, 'anon', 'complete_android_mallinoi_push_pairing', [
    androidDevice, installationSecret, code, proof.claim_proof,
  ]);
}

test('pairs installations with the verified account and rejects replay or cross-platform claims', async (t) => {
  const db = await database(t);
  const begin = 'begin_mallinoi_push_pairing';
  const claim = 'claim_mallinoi_push_device';
  const stage = 'stage_android_mallinoi_push_pairing';
  const complete = 'complete_android_mallinoi_push_pairing';
  const linked = 'is_mallinoi_push_device_linked';
  const iosCode = id(31);
  const androidCode = id(32);

  await rpc(db, 'anon', begin, beginArgs(iosDevice, iosCode));
  await rpc(db, 'anon', begin, beginArgs(iosDevice, iosCode));
  assert.equal((await rpc(db, 'authenticated', linked, [iosDevice]))[0][linked], false);
  await assert.rejects(rpc(db, 'authenticated', claim, [iosCode], owner, ownerSession, 'pending'), /MFA_REQUIRED/);
  await assert.rejects(rpc(db, 'authenticated', stage, [iosCode]), /PUSH_PAIRING_UNAVAILABLE/);
  assert.equal((await rpc(db, 'authenticated', claim, [iosCode]))[0][claim], iosDevice);
  assert.equal((await rpc(db, 'authenticated', linked, [iosDevice]))[0][linked], true);
  await assert.rejects(rpc(db, 'authenticated', claim, [iosCode]), /PUSH_PAIRING_UNAVAILABLE/);
  await assert.rejects(rpc(db, 'anon', begin, beginArgs(iosDevice, iosCode)), /PUSH_PAIRING_UNAVAILABLE/);
  await assert.rejects(rpc(db, 'anon', begin, beginArgs(id(23), id(33))), /PUSH_TOKEN_ALREADY_BOUND/);
  await assert.rejects(
    rpc(db, 'anon', begin, [iosDevice, 'b'.repeat(64), id(33), 'ios', iosToken, 'production']),
    /PUSH_INSTALLATION_NOT_AUTHORIZED/,
  );

  await rpc(db, 'anon', begin, beginArgs(androidDevice, androidCode, 'android', androidToken));
  await assert.rejects(rpc(db, 'authenticated', claim, [androidCode]), /PUSH_PAIRING_UNAVAILABLE/);
  const proof = (await rpc(db, 'authenticated', stage, [androidCode]))[0][stage];
  assert.equal(proof.installation_id, androidDevice);
  assert.equal(typeof proof.claim_proof, 'string');
  assert.deepEqual((await rpc(db, 'authenticated', stage, [androidCode]))[0][stage], proof);
  await assert.rejects(
    rpc(db, 'authenticated', stage, [androidCode], secondUser, secondSession),
    /PUSH_PAIRING_ALREADY_STAGED/,
  );
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], false);
  await assert.rejects(
    rpc(db, 'anon', complete, [androidDevice, installationSecret, androidCode, id(199)]),
    /PUSH_PAIRING_UNAVAILABLE/,
  );
  assert.equal(
    (await rpc(db, 'anon', complete, [androidDevice, installationSecret, androidCode, proof.claim_proof]))[0][complete],
    androidDevice,
  );
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], true);

  const laterAndroidCode = id(37);
  await rpc(db, 'anon', begin, beginArgs(androidDevice, laterAndroidCode, 'android', androidToken));
  const otherProof = (await rpc(db, 'authenticated', stage, [laterAndroidCode], secondUser, secondSession))[0][stage];
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], true);
  await db.query('delete from auth.sessions where id = $1', [secondSession]);
  await assert.rejects(
    rpc(db, 'anon', complete, [androidDevice, installationSecret, laterAndroidCode, otherProof.claim_proof]),
    /PUSH_PAIRING_SESSION_EXPIRED/,
  );
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], true);
  const expiresCode = id(39);
  await rpc(db, 'anon', begin, beginArgs(iosDevice, expiresCode));
  await db.query("update private.mallinoi_push_pairings set expires_at = now() - interval '1 second' where code = $1", [expiresCode]);
  await assert.rejects(rpc(db, 'authenticated', claim, [expiresCode]), /PUSH_PAIRING_UNAVAILABLE/);
  await assert.rejects(rpc(db, 'anon', begin, beginArgs(iosDevice, expiresCode)), /PUSH_PAIRING_UNAVAILABLE/);

  const refresh = 'refresh_mallinoi_push_token';
  await rpc(db, 'anon', 'disable_mallinoi_push_installation', [androidDevice, installationSecret]);
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], false);
  await rpc(db, 'anon', refresh, [androidDevice, installationSecret, androidToken]);
  assert.equal((await rpc(db, 'authenticated', linked, [androidDevice]))[0][linked], true);
  await rpc(db, 'authenticated', 'unregister_mallinoi_push_device', [androidDevice]);
  await assert.rejects(rpc(db, 'anon', refresh, [androidDevice, installationSecret, androidToken]), /PUSH_PAIRING_REQUIRED/);
  await assert.rejects(rpc(db, 'authenticated', 'claim_mallinoi_push_deliveries'), /permission denied/);
  await assert.rejects(rpc(db, 'anon', claim, [id(99)]), /permission denied/);
});

function insertNotification(db, kind, postId = null, commentId = null, actionUrl = null, recipient = owner) {
  return db.query(`
    insert into public.user_notifications
      (recipient_user_id, notification_type, post_id, comment_id, action_url)
    values ($1, $2, $3, $4, $5) returning id
  `, [recipient, kind, postId, commentId, actionUrl]);
}

test('aggregates unread transactional events and leases one delivery per device', async (t) => {
  const db = await database(t);
  await registerIOS(db);
  const claim = () => rpc(db, 'service_role', 'claim_mallinoi_push_deliveries', [100]);
  const finish = (row, outcome) => rpc(db, 'service_role', 'finish_mallinoi_push_delivery', [row.delivery_id, row.lease_id, outcome]);

  await insertNotification(db, 'post_reaction_like', 7);
  const firstDeadline = (await db.query('select send_after from private.mallinoi_push_batches')).rows[0].send_after;
  for (let reaction = 0; reaction < 4; reaction += 1) await insertNotification(db, 'post_reaction_like', 7);
  assert.deepEqual((await db.query('select send_after from private.mallinoi_push_batches')).rows, [{ send_after: firstDeadline }]);
  assert.deepEqual(await claim(), []);

  for (const comment of [10, 11, 12]) await insertNotification(db, 'post_comment', 7, comment);
  await insertNotification(db, 'post_participant_comment', 17, 23);
  await insertNotification(db, 'post_reaction_dislike', 7);
  await insertNotification(db, 'post_reaction_like', 18);
  await insertNotification(db, 'post_reaction_like', 18, null, null, secondUser);
  await db.query("update public.user_notifications set is_read = true where recipient_user_id = $1 and post_id = 18", [owner]);
  await insertNotification(db, 'suggestion_reply', null, null, '/suggestion.html?thread=23');
  await insertNotification(db, 'qna_new', null, null, '//example.invalid/qna.html?thread=23');
  await db.exec("update private.mallinoi_push_batches set send_after = now() - interval '1 second'");

  // A later group is unaffected even while the processor is still waiting on the first.
  await insertNotification(db, 'post_reaction_like', 7);
  const notifications = await claim();
  assert.equal(notifications.length, 6);
  assert.equal(new Set(notifications.map((row) => row.group_id)).size, 6);
  assert.ok(notifications.every((row) => row.platform === 'ios' && row.token === iosToken));
  assert.ok(notifications.every((row) => !row.body.includes('잠금 화면에 표시하지 않는 본문')));
  const like = notifications.find((row) => row.title.includes('좋아요가 5개'));
  const comment = notifications.find((row) => row.title.includes('댓글·답글이 3개'));
  assert.equal(like.path, '/post.html?id=7');
  assert.equal(comment.path, '/post.html?id=7');
  assert.ok(notifications.some((row) => row.path === '/post.html?id=17&comment=23'));
  assert.ok(notifications.some((row) => row.path === '/suggestion.html?thread=23'));
  assert.ok(notifications.some((row) => row.path === '/notifications.html'));
  assert.ok(!notifications.some((row) => row.path.includes('18')));
  assert.deepEqual(await claim(), []);

  const finishName = 'finish_mallinoi_push_delivery';
  assert.equal((await finish(like, 'retry'))[0][finishName], true);
  assert.equal((await finish(like, 'sent'))[0][finishName], false);
  assert.deepEqual(await claim(), []);
  await db.query("update private.mallinoi_push_deliveries set next_attempt_at = now() - interval '1 second' where id = $1", [like.delivery_id]);
  const [retry] = await claim();
  assert.equal(retry.delivery_id, like.delivery_id);
  assert.notEqual(retry.lease_id, like.lease_id);
  assert.equal(retry.title, like.title);
  assert.equal((await finish(retry, 'invalid'))[0][finishName], true);
  assert.equal((await rpc(db, 'authenticated', 'is_mallinoi_push_device_linked', [iosDevice]))[0].is_mallinoi_push_device_linked, false);
});

test('does not reissue old deliveries to an installation after account switch', async (t) => {
  const db = await database(t);
  await registerIOS(db);
  await insertNotification(db, 'post_reaction_like', 7);
  await db.exec("update private.mallinoi_push_batches set send_after = now() - interval '1 second'");
  const [delivery] = await rpc(db, 'service_role', 'claim_mallinoi_push_deliveries');
  assert.ok(delivery);

  const newCode = id(42);
  await rpc(db, 'anon', 'begin_mallinoi_push_pairing', beginArgs(iosDevice, newCode));
  await rpc(db, 'authenticated', 'claim_mallinoi_push_device', [newCode], secondUser, secondSession);
  await db.exec("update private.mallinoi_push_deliveries set lease_until = now() - interval '1 second'");
  assert.deepEqual(await rpc(db, 'service_role', 'claim_mallinoi_push_deliveries'), []);
  await rpc(db, 'service_role', 'finish_mallinoi_push_delivery', [delivery.delivery_id, delivery.lease_id, 'invalid']);
  await insertNotification(db, 'post_reaction_like', 8, null, null, secondUser);
  await db.exec("update private.mallinoi_push_batches set send_after = now() - interval '1 second'");
  const [newRecipient] = await rpc(db, 'service_role', 'claim_mallinoi_push_deliveries');
  assert.equal(newRecipient.path, '/post.html?id=8');
});

test('fans out to both platforms and expires stale work', async (t) => {
  const db = await database(t);
  await registerIOS(db);
  await registerAndroid(db);
  await insertNotification(db, 'post_reaction_like', 7);
  await db.exec("update private.mallinoi_push_batches set send_after = now() - interval '1 second'");
  const initial = await rpc(db, 'service_role', 'claim_mallinoi_push_deliveries');
  assert.deepEqual(initial.map((row) => row.platform).sort(), ['android', 'ios']);
  assert.equal(initial[0].group_id, initial[1].group_id);

  const oldDevice = id(46);
  await rpc(db, 'anon', 'begin_mallinoi_push_pairing', beginArgs(oldDevice, id(47), 'ios', 'b1'.repeat(32)));
  await db.query("update private.mallinoi_push_pairings set expires_at = now() - interval '2 days' where installation_id = $1", [oldDevice]);
  await db.query("update private.mallinoi_push_installations set updated_at = now() - interval '2 days' where id = $1", [oldDevice]);
  await db.query("update private.mallinoi_push_batches set send_after = now() - interval '3 days' where id = $1", [initial[0].group_id]);
  assert.deepEqual(await rpc(db, 'service_role', 'claim_mallinoi_push_deliveries'), []);
  assert.deepEqual((await db.query('select id from private.mallinoi_push_installations where id = $1', [oldDevice])).rows, []);
  assert.deepEqual((await db.query('select id from private.mallinoi_push_batches')).rows, []);
  assert.deepEqual((await db.query('select id from private.mallinoi_push_deliveries')).rows, []);
});

test('queues real catalog releases, announcements and new notification types for both platforms', async (t) => {
  const db = await database(t, { upgrade: false });
  await registerIOS(db);
  await registerAndroid(db);
  await insertNotification(db, 'admin_announcement');
  await db.exec(allNotificationsMigration);
  await db.exec(allNotificationsMigration);
  const claim = () => rpc(db, 'service_role', 'claim_mallinoi_push_deliveries', [100]);
  assert.deepEqual(await claim(), []);

  const storeReleaseMigration = await readFile(
    new URL('../supabase/migrations/20261119030000_store_release_notifications.sql', import.meta.url),
    'utf8',
  );
  const releaseFunction = storeReleaseMigration.match(
    /create or replace function private\.apply_store_release_catalog[\s\S]*?\$apply_store_release\$;/,
  )[0];
  await db.exec(`
    create table public.profiles (id uuid primary key references auth.users);
    insert into public.profiles (id) select id from auth.users;
    create table private.store_release_notification_items (item_id text primary key, announced_at timestamptz);
    create unique index user_notifications_one_store_item_per_recipient
      on public.user_notifications (recipient_user_id, item_id)
      where notification_type = 'store_new_item' and item_id is not null;
    ${releaseFunction}
  `);
  const catalog = JSON.stringify({
    version: 1,
    items: [{ id: 'winter-edition-box', name: '겨울 에디션 랜덤 박스', price: 1000 }],
  });
  const announce = async () => (await db.query(
    'select private.apply_store_release_catalog($1::jsonb) as delivered', [catalog],
  )).rows[0].delivered;
  assert.equal(await announce(), 2);
  assert.equal(await announce(), 0);

  await db.exec(`
    insert into public.user_notifications (recipient_user_id, notification_type, item_id, message)
    values ('${owner}', 'store_new_item', 'bgm-cucumbergirl&grilledegg-01', E'두 번째 상품\\n출시'),
           ('${owner}', 'store_new_item', '../bad?next=//example.invalid', '상품 안내');
  `);
  await insertNotification(db, 'admin_announcement', null, null, '/profile-history.html');
  await insertNotification(db, 'admin_announcement', null, null, '/store.html');
  await insertNotification(db, 'suggestion_new', null, null, '/suggestion.html?thread=45');
  await insertNotification(db, 'qna_reply', null, null, '/qna.html?thread=46');
  await insertNotification(db, 'future_notification', null, null, '//example.invalid/');
  const { rows: [deleted] } = await insertNotification(db, 'admin_announcement');
  const { rows: [read] } = await insertNotification(db, 'admin_announcement');
  await db.query('delete from public.user_notifications where id = $1', [deleted.id]);
  await db.query('update public.user_notifications set is_read = true where id = $1', [read.id]);

  const deliveries = await claim();
  for (const platform of ['ios', 'android']) {
    const rows = deliveries.filter((row) => row.platform === platform);
    const winterReleases = rows.filter(row => row.path === '/store-item.html?id=winter-edition-box');
    assert.equal(winterReleases.length, 1);
    const [catalogRelease] = winterReleases;
    assert.equal(catalogRelease.title, '새 상품 출시');
    assert.match(catalogRelease.body, /겨울 에디션 랜덤 박스.*1000피클/);
    assert.equal(rows.find((row) => row.path === '/store-item.html?id=bgm-cucumbergirl%26grilledegg-01').body, '두 번째 상품 출시');
    assert.equal(rows.find((row) => row.body === '상품 안내').path, '/notifications.html');
    assert.equal(rows.filter((row) => row.path === '/store.html').length, 1);
    assert.equal(rows.filter((row) => row.path === '/suggestion.html?thread=45').length, 1);
    assert.equal(rows.filter((row) => row.path === '/qna.html?thread=46').length, 1);
    assert.equal(rows.filter((row) => row.path === '/notifications.html' && row.body === '앱에서 내용을 확인해줘.').length, 2);
    assert.equal(rows.length, 8);
  }
  assert.deepEqual(await claim(), []);
});

test('push previews use the current public title or comment and never persist private content in a batch', async (t) => {
  const db = await database(t);
  await db.exec(postPreviewsMigration);
  await registerIOS(db);
  await registerAndroid(db);

  const longComment = '오이'.repeat(45);
  await db.exec(`
    insert into public.posts values (101, '공개 글 제목', false), (102, '비밀글 제목', true);
    insert into public.post_comments values
      (10, 101, '${secondUser}', '이전 댓글'),
      (11, 101, '${secondUser}', '${longComment}'),
      (12, 102, '${secondUser}', '비밀 댓글'),
      (13, 101, '${secondUser}', '  잘 봤어!' || chr(10) || '[emo:cucumber-1]  ');
    insert into public.user_notifications
      (recipient_user_id, actor_user_id, notification_type, post_id, comment_id)
    values
      ('${owner}', '${secondUser}', 'post_reaction_like', 101, null),
      ('${owner}', '${secondUser}', 'post_reaction_dislike', 101, null),
      ('${owner}', '${secondUser}', 'post_reaction_like', 102, null),
      ('${owner}', '${secondUser}', 'post_comment', 101, 10),
      ('${owner}', '${secondUser}', 'post_comment', 101, 11),
      ('${owner}', '${secondUser}', 'post_comment', 102, 12),
      ('${owner}', '${secondUser}', 'post_participant_comment', 101, 13),
      ('${owner}', '${secondUser}', 'post_comment', 103, 11);
    update private.mallinoi_push_batches set send_after = now() - interval '1 second';
  `);

  const read = () => rpc(db, 'service_role', 'claim_mallinoi_push_deliveries');
  const claimed = await read();
  for (const platform of ['ios', 'android']) {
    const rows = claimed.filter((row) => row.platform === platform);
    assert.equal(rows.length, 7);
    assert.equal(rows.filter((row) => row.body === '공개 글 제목').length, 2);
    const grouped = rows.find((row) => row.title.includes('댓글·답글이 2개'));
    assert.equal(grouped.body, longComment.slice(0, 77) + '...');
    assert.equal(grouped.path, '/post.html?id=101');
    assert.equal(rows.find((row) => row.path === '/post.html?id=101&comment=13').body, '잘 봤어! [이모티콘]');
    assert.ok(rows.filter((row) => /id=10[23]/.test(row.path)).every((row) => row.body === '앱에서 내용을 확인해줘.'));
  }
  assert.ok((await db.query('select body from private.mallinoi_push_batches')).rows.every((row) => row.body === '앱에서 내용을 확인해줘.'));

  await db.exec(`
    update public.posts set is_private = true where id = 101;
    update private.mallinoi_push_deliveries set lease_until = now() - interval '1 second';
  `);
  const retried = await read();
  assert.equal(retried.length, claimed.length);
  assert.ok(retried.every((row) => row.body === '앱에서 내용을 확인해줘.'));
});

test('opening a system alert reads only its recipient and batch, after the delivery queue expires', async (t) => {
  const db = await database(t);
  await registerIOS(db);

  const postId = '9007199254740993';
  const newestSurvivingComment = '9007199254740994';
  await db.query('insert into public.post_comments values ($1, $2, $3, $4)', [
    newestSurvivingComment, postId, secondUser, '댓글 본문은 경로 응답에 포함하지 않는다.',
  ]);

  const add = async (kind, commentId = null, recipient = owner) =>
    (await insertNotification(db, kind, postId, commentId, null, recipient)).rows[0].id;
  async function batchFor(notificationId) {
    const result = await db.query('select batch_id from private.mallinoi_push_events where notification_id = $1',
      [notificationId]);
    return result.rows[0].batch_id;
  }
  async function readAt(notificationId) {
    const result = await db.query('select is_read, read_at from public.user_notifications where id = $1',
      [notificationId]);
    return result.rows[0];
  }
  async function open(batchId, { role = 'authenticated', user = owner, session = ownerSession, mfa = 'verified' } = {}) {
    const [row] = await rpc(db, role, 'open_mallinoi_post_push', [batchId], user, session, mfa);
    return row.open_mallinoi_post_push;
  }

  const first = await add('post_comment', newestSurvivingComment);
  const newestDeleted = await add('post_comment', '9007199254740995');
  const originalBatch = await batchFor(first);
  assert.equal(await batchFor(newestDeleted), originalBatch);

  const someoneElsesNotification = await add('post_comment', newestSurvivingComment, secondUser);
  await db.query('insert into private.mallinoi_push_events (notification_id, batch_id) values ($1, $2)',
    [someoneElsesNotification, originalBatch]);
  await db.exec(postPushReceiptsMigration);

  const mapped = await db.query('select notification_id from private.mallinoi_post_push_receipts order by notification_id');
  assert.deepEqual(mapped.rows.map(row => row.notification_id), [first, newestDeleted]);
  await db.query('delete from private.mallinoi_push_batches where id = $1', [originalBatch]);

  const samePostLater = await add('post_comment', newestSurvivingComment);
  const participantComment = await add('post_participant_comment', newestSurvivingComment);
  const like = await add('post_reaction_like');
  const dislike = await add('post_reaction_dislike');
  const generic = await add('qna_new');
  const otherAccountAfterUpgrade = await add('post_comment', newestSurvivingComment, secondUser);
  await db.query('insert into private.mallinoi_push_events (notification_id, batch_id) values ($1, $2)',
    [otherAccountAfterUpgrade, await batchFor(samePostLater)]);

  assert.notEqual(await batchFor(samePostLater), originalBatch);
  assert.equal(await open(originalBatch, { user: secondUser, session: secondSession }), null);
  assert.equal(await open(await batchFor(samePostLater), { user: secondUser, session: secondSession }), null);
  assert.equal(await open(await batchFor(generic)), null);
  await assert.rejects(open(originalBatch, { role: 'anon' }), { code: '42501' });
  await assert.rejects(open(originalBatch, { role: 'service_role' }), { code: '42501' });
  await assert.rejects(open(originalBatch, { mfa: 'pending' }), /MFA_REQUIRED/);

  const expected = { kind: 'comment', post_id: postId, comment_id: newestSurvivingComment };
  assert.deepEqual(await open(originalBatch), expected);
  const firstRead = await readAt(first);
  assert.equal(firstRead.is_read, true);
  assert.ok(firstRead.read_at);
  assert.equal((await readAt(newestDeleted)).is_read, true);
  assert.deepEqual(await open(originalBatch), expected);
  assert.deepEqual(await readAt(first), firstRead);

  for (const notification of [
    samePostLater, participantComment, like, dislike, generic, someoneElsesNotification, otherAccountAfterUpgrade,
  ]) {
    assert.deepEqual(await readAt(notification), { is_read: false, read_at: null });
  }

  assert.deepEqual(await open(await batchFor(like)), { kind: 'like', post_id: postId, comment_id: null });
  assert.equal((await readAt(like)).is_read, true);
  assert.equal((await readAt(dislike)).is_read, false);
  assert.deepEqual(await open(await batchFor(dislike)), { kind: 'dislike', post_id: postId, comment_id: null });
  assert.deepEqual(await open(await batchFor(participantComment)), expected);
  assert.equal((await readAt(samePostLater)).is_read, false);

  await db.query('delete from public.post_comments where id = $1', [newestSurvivingComment]);
  assert.deepEqual(await open(originalBatch), { kind: 'comment', post_id: postId, comment_id: null });

  await db.query('delete from public.user_notifications where id in ($1, $2)', [first, newestDeleted]);
  assert.equal(await open(originalBatch), null);
  assert.equal((await db.query('select count(*)::int as total from private.mallinoi_post_push_receipts where batch_id = $1',
    [originalBatch])).rows[0].total, 0);
});
