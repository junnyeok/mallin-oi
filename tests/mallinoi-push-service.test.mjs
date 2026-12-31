import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { createPushSender, runPushBatch } from '../supabase/functions/mallinoi-site-push/service.mjs';

const id = '11111111-2222-4333-8444-555555555555';
const batch = '99999999-2222-4333-8444-555555555555';
const appleKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const googleKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const config = {
  MALLINOI_APNS_TEAM_ID: 'mock-team',
  MALLINOI_APNS_KEY_ID: 'mock-key-id',
  MALLINOI_APNS_PRIVATE_KEY: appleKey,
  MALLINOI_FCM_PROJECT_ID: 'mock-app',
  MALLINOI_FCM_CLIENT_EMAIL: 'test@mock-app.test',
  MALLINOI_FCM_PRIVATE_KEY: googleKey,
};
const defaultRow = {
  platform: 'ios',
  environment: 'sandbox',
  token: 'ab'.repeat(32),
  title: '새 반응',
  body: '내 게시물에 좋아요가 5개 달렸오이',
  path: '/post.html?id=123&comment=56',
  delivery_id: id,
  lease_id: id,
  group_id: batch,
};
const now = () => Date.UTC(2026, 10, 29);

test('APNs sends an alert that opens the precise content and deduplicates a batch', async () => {
  const calls = [];
  const send = createPushSender({ env: key => config[key], now, fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 200 });
  } });
  assert.equal(await send(defaultRow), 'sent');
  assert.equal(await send({ ...defaultRow, path: '//different.test/posts' }), 'sent');
  const [{ url, options }] = calls;
  assert.equal(url, 'https://api.sandbox.push.apple.com/3/device/' + defaultRow.token);
  assert.equal(options.headers['apns-collapse-id'], batch);
  assert.equal(options.headers['apns-topic'], 'com.mallinoi.site');
  assert.equal(options.headers['apns-id'], id);
  assert.equal(options.headers.Authorization, calls[1].options.headers.Authorization);
  assert.deepEqual(JSON.parse(options.body), {
    aps: { alert: { title: '새 반응', body: '내 게시물에 좋아요가 5개 달렸오이' }, sound: 'default' },
    path: '/post.html?id=123&comment=56&pushBatch=' + batch,
    group_id: batch,
  });
  assert.equal(JSON.parse(calls[1].options.body).path, '/notifications.html');
});

test('FCM sends data-only so Android can suppress it while visible, and reuses OAuth tokens', async () => {
  const calls = [];
  const send = createPushSender({ env: key => config[key], now, fetch: async (url, options) => {
    calls.push({ url, options });
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = options.body.get('assertion');
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url'));
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      return Response.json({ access_token: 'mock-access-token', expires_in: 3600 });
    }
    return Response.json({ name: 'fake/response' });
  } });
  const row = { ...defaultRow, platform: 'android', token: 'mock-registration-token:one' };
  assert.deepEqual(await Promise.all([send(row), send(row)]), ['sent', 'sent']);
  assert.equal(calls.length, 3);
  const message = JSON.parse(calls[1].options.body).message;
  assert.equal(message.notification, undefined);
  assert.equal(message.data.group_id, batch);
  assert.equal(message.data.path, defaultRow.path + '&pushBatch=' + batch);
  assert.equal(message.android.ttl, '300s');
});

test('both providers keep product and chat routes and fall back for invalid links', async () => {
  const payloads = [];
  const send = createPushSender({ env: key => config[key], now, fetch: async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'mock', expires_in: 3600 });
    }
    const payload = JSON.parse(options.body);
    payloads.push(payload.message?.data || payload);
    return Response.json({ name: 'fake/response' });
  } });
  const validPaths = [
    '/store-item.html?id=bgm-eggplant-01',
    '/store-item.html?id=bgm-cucumbergirl%26grilledegg-01',
    '/store.html',
    '/notifications.html',
    '/notifications.html?chatRoom=' + id,
  ];
  const invalidPaths = [
    '//mallin-oi.com/store-item.html?id=bgm-eggplant-01',
    '/store-item.html?id=bgm-eggplant-01&next=https://example.invalid',
    '/store-item.html?id=bgm-eggplant-01%2Ffoo',
    ['/store.html'],
    '/chat.html?room=' + id,
    '/notifications.html?chatRoom=not-a-room',
    '/notifications.html?chatRoom=' + id + '&next=//example.invalid',
    '/notifications.html?chatRoom=' + id + '&chatRoom=' + id,
    '/post.html?id=123&pushBatch=' + id,
  ];
  for (const platform of ['ios', 'android']) {
    const token = platform === 'ios' ? defaultRow.token : 'mock-registration-token:one';
    for (const [path, expected] of [
      ...validPaths.map(path => [path, path]),
      ['/post.html?id=123', '/post.html?id=123&pushBatch=' + batch],
      ...invalidPaths.map(path => [path, '/notifications.html']),
    ]) {
      assert.equal(await send({ ...defaultRow, platform, token, path }), 'sent');
      assert.equal(payloads.at(-1).path, expected);
    }
  }
});

test('a device is retired only on an explicit invalid-token provider response', async () => {
  const responses = [
    Response.json({ reason: 'Unregistered' }, { status: 410 }),
    Response.json({ reason: 'InvalidProviderToken' }, { status: 403 }),
    Response.json({ access_token: 'mock', expires_in: 3600 }),
    Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }),
    Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }),
  ];
  const send = createPushSender({ env: key => config[key], now, fetch: async () => responses.shift() });
  const android = { ...defaultRow, platform: 'android', token: 'mock-registration-token:one' };
  assert.equal(await send(defaultRow), 'invalid');
  assert.equal(await send(defaultRow), 'retry');
  assert.equal(await send(android), 'retry');
  assert.equal(await send(android), 'invalid');
});

test('worker acknowledges only its own lease and retries a provider failure', async () => {
  const rows = [defaultRow, { ...defaultRow, group_id: 'provider-fails' }];
  const results = [];
  const counts = await runPushBatch(async (name, params) => {
    if (name === 'claim_mallinoi_push_deliveries') return rows;
    assert.equal(name, 'finish_mallinoi_push_delivery');
    assert.equal(params.p_lease_id, id);
    results.push(params.p_outcome);
    return params.p_outcome === 'sent';
  }, async row => {
    if (row.group_id === 'provider-fails') throw new Error('test failure');
    return 'sent';
  });
  assert.deepEqual(results.sort(), ['retry', 'sent']);
  assert.deepEqual(counts, { sent: 1, retry: 0, invalid: 0, drop: 0, unconfirmed: 1 });
});
