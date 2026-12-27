import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { maintenanceDay } from '../scripts/preview-chat/database.mjs';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const schema = await Promise.all(
  [
    './fixtures/site-chat.sql',
    '../supabase/migrations/20261227000000_site_chat.sql',
    '../supabase/migrations/20261227010000_site_chat_notification_cleanup.sql',
    './fixtures/site-chat-preview.sql',
    '../supabase/migrations/20261227013000_site_chat_emoticons.sql',
    '../supabase/migrations/20261227015000_site_chat_attachments.sql',
    '../supabase/migrations/20261227020000_site_chat_retention.sql',
    '../supabase/migrations/20261227030000_site_chat_metrics.sql',
  ].map((path) => readFile(new URL(path, import.meta.url), 'utf8')),
);

const [admin, secondAdmin, alice, bob] = Array.from({ length: 4 }, () => randomUUID());
const denied = { code: '42501' };
async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of schema) await db.exec(migration);
  for (const id of [admin, secondAdmin, alice, bob]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query("insert into public.profiles (id,nickname,is_admin) values ($1,'회원',$2)", [
      id,
      id === admin || id === secondAdmin,
    ]);
  }
  const as = (user, query, args = [], role = 'authenticated') =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      await tx.exec('set local role ' + role);
      return (await tx.query(query, args)).rows;
    });
  const summary = async (user, role) =>
    (await as(user, 'select public.chat_capacity_summary() as data', [], role))[0].data;
  const sample = async () =>
    (await db.query('select private.chat_storage_metrics() as data')).rows[0].data;
  return { db, as, summary, sample };
}

test('the preview day advances exactly at 04:00 Seoul, including after sleep and across New Year', () => {
  const boundary = Date.parse('2027-01-01T04:00:00+09:00');
  const day = maintenanceDay(boundary);
  assert.equal(maintenanceDay(boundary - 1), day - 1);
  assert.equal(maintenanceDay(Date.parse('2027-01-01T00:00:00+09:00')), day - 1);
  assert.equal(maintenanceDay(Date.parse('2027-01-01T18:59:59.999Z')), day);
  assert.equal(maintenanceDay(Date.parse('2027-01-01T19:00:00Z')), day + 1);
  assert.equal(maintenanceDay(boundary + 5 * 86400000), day + 5);
});

test('only authenticated admins see aggregates, with no access to private rooms or owner operations', async (t) => {
  const { db, as, summary } = await setup(t);
  const [{ room }] = await as(alice, 'select public.chat_create($1) as room', [[bob]]);
  await as(alice, 'select public.chat_send($1,$2,$3)', [room, '대화 내용 비공개', randomUUID()]);
  const [{ metrics }] = (await db.query("select private.chat_maintenance()->'metrics' as metrics")).rows;
  assert.ok(metrics.used_bytes > 0 && metrics.chat_bytes > 0);
  assert.equal(metrics.threshold, 0);
  const data = await summary(admin);
  assert.deepEqual(Object.keys(data).sort(), ['capacity_bytes', 'months']);
  assert.equal(data.capacity_bytes, null);
  assert.equal(data.months.length, 1);
  assert.deepEqual(Object.keys(data.months[0]).sort(), [
    'chat_bytes',
    'month',
    'sampled_at',
    'used_bytes',
  ]);
  assert.equal(data.months[0].chat_bytes, metrics.chat_bytes);
  assert.equal(data.months[0].used_bytes, metrics.used_bytes);
  for (const secret of [room, alice, bob, '대화 내용 비공개'])
    assert.ok(!JSON.stringify(data).includes(secret));
  await assert.rejects(as(admin, 'select public.chat_messages($1)', [room]), denied);
  await assert.rejects(as(admin, 'select public.chat_storage($1)', [room]), denied);
  assert.equal(await summary(alice), null);
  await assert.rejects(summary(admin, 'anon'), denied);
  for (const actor of [alice, admin]) {
    await assert.rejects(as(actor, 'select * from private.chat_daily_usage'), denied);
    await assert.rejects(as(actor, 'update private.chat_capacity set capacity_bytes=1'), denied);
    await assert.rejects(as(actor, 'select private.chat_storage_metrics()'), denied);
  }
  await db.exec("set test.mfa='false'");
  await assert.rejects(summary(admin), denied);
});

test('automatic policy replaces member history management while preserving admin usage totals', async (t) => {
  const { db, as, summary } = await setup(t);
  const [{ room }] = await as(alice, 'select public.chat_create($1) as room', [[bob]]);
  const [{ expired }] = await as(alice, 'select public.chat_send($1,$2,$3) as expired', [
    room, '만료될 메시지', randomUUID(),
  ]);
  const [{ kept }] = await as(alice, 'select public.chat_send_attachment($1,$2,$3,$4,$5,$6) as kept', [
    room, '남을 메시지', randomUUID(), 'memo.txt', 'text/plain', 'aGk=',
  ]);
  await db.query(
    "update private.chat_messages set created_at = now() - interval '2 years' where id=$1",
    [expired],
  );
  await db.query(
    "update private.chat_attachments set expires_at = now() - interval '1 second' where message_id=$1",
    [kept],
  );
  assert.equal((await as(bob, 'select public.chat_storage($1) as summary', [room]))[0].summary.message_count, 1);
  await db.exec(await readFile(
    new URL('../supabase/migrations/20261227070000_site_chat_policy_only.sql', import.meta.url),
    'utf8',
  ));

  for (const user of [alice, bob, admin]) {
    await assert.rejects(as(user, 'select public.chat_storage($1)', [room]), denied);
    await assert.rejects(as(user, 'select public.chat_clear($1,$2,0)', [room, kept]), denied);
    await assert.rejects(as(user, 'select private.chat_maintenance()'), denied);
  }
  const [{ result }] = (await db.query('select private.chat_maintenance() as result')).rows;
  assert.equal(result.messages, 1);
  assert.equal(result.attachments, 1);
  assert.deepEqual((await db.query('select id, has_attachment from private.chat_messages')).rows, [
    { id: kept, has_attachment: true },
  ]);
  assert.deepEqual((await db.query('select * from private.chat_attachments')).rows, []);
  assert.equal(await summary(bob), null);
  assert.equal((await summary(admin)).months[0].chat_bytes, result.metrics.chat_bytes);
});

test('70/85/95 percent alerts are per admin, once per crossing, and rearm after recovery', async (t) => {
  const { db, as, sample } = await setup(t);
  const alerts = (user) =>
    as(
      user,
      `select notification_type,recipient_user_id,metadata,action_url
    from public.user_notifications order by id`,
    );
  // Scale the quota to the local database instead of assuming a fixed on-disk size.
  const setUsage = async (percent) => {
    await db.query(
      `update private.chat_capacity
      set capacity_bytes=floor(pg_database_size(current_database()) * 100.0 / $1::numeric)`,
      [percent],
    );
    return (await sample()).threshold;
  };
  assert.equal((await sample()).threshold, 0);
  assert.equal(await setUsage(65), 0);
  assert.deepEqual(await alerts(admin), []);
  for (const threshold of [70, 85, 95]) {
    assert.equal(await setUsage(threshold), threshold);
    assert.equal((await sample()).threshold, threshold);
  }
  assert.equal(await setUsage(110), 95);
  assert.equal(await setUsage(80), 70);
  assert.equal(await setUsage(86), 85);
  assert.equal(await setUsage(60), 0);
  assert.equal(await setUsage(74), 70);
  await db.exec('update private.chat_capacity set capacity_bytes=null');
  assert.equal((await sample()).threshold, 0);
  assert.equal(await setUsage(97), 95);
  for (const recipient of [admin, secondAdmin]) {
    assert.deepEqual(
      await alerts(recipient),
      [70, 85, 95, 85, 70, 95].map((threshold) => ({
        notification_type: 'admin_announcement',
        recipient_user_id: recipient,
        metadata: { chat_capacity: threshold },
        action_url: '/chat.html?storage=1',
      })),
    );
  }
  assert.deepEqual(await alerts(alice), []);
  assert.deepEqual(await alerts(bob), []);
  await assert.rejects(db.exec('update private.chat_capacity set capacity_bytes=0'), { code: '23514' });
});

test('monthly summary uses the latest Seoul sample, replaces same-day values and prunes old months', async (t) => {
  const { db, sample, summary } = await setup(t);
  await db.exec(`set time zone 'America/Los_Angeles';
    insert into private.chat_daily_usage
    select day, day::timestamp at time zone 'Asia/Seoul', amount, amount/10 from (
      select (date_trunc('month',now() at time zone 'Asia/Seoul') - make_interval(months=>n))::date + offset_days as day, amount
      from (values (13,14,1000), (12,0,2000), (1,2,3000), (1,14,4000)) v(n,offset_days,amount)
    ) samples`);
  await sample();
  await db.exec(
    "update private.chat_daily_usage set used_bytes=0 where day=(now() at time zone 'Asia/Seoul')::date",
  );
  const latest = await sample();
  const { months } = await summary(admin);
  const { rows } =
    await db.query(`select to_char(now() at time zone 'Asia/Seoul' - make_interval(months=>n), 'YYYY-MM') as month
    from (values (0),(1),(12)) v(n) order by n`);
  assert.deepEqual(
    months.map((m) => m.month),
    rows.map((r) => r.month),
  );
  assert.deepEqual(
    months.map((m) => m.used_bytes),
    [latest.used_bytes, 4000, 2000],
  );
  assert.deepEqual(
    months.map((m) => m.chat_bytes),
    [latest.chat_bytes, 400, 200],
  );
  assert.equal((await db.query('select count(*)::int as n from private.chat_daily_usage')).rows[0].n, 4);
});
