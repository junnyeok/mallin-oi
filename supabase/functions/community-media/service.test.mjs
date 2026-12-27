import assert from 'node:assert/strict';
import test from 'node:test';
import { createCommunityMedia, createR2 } from './service.mjs';

const actor = '11111111-1111-1111-1111-111111111111';
const peer = '22222222-2222-2222-2222-222222222222';
const room = '33333333-3333-3333-3333-333333333333';
const id = '44444444-4444-4444-4444-444444444444';
const path = (folder, ext = 'mp4') => `${folder}/${actor}/${id}.${ext}`;
const MiB = 1024 ** 2;
const part = 10 * MiB;
const video = {
  action: 'begin',
  scope: 'post',
  contentType: 'video/mp4',
  name: '봄.mp4',
  size: 121 * MiB,
  duration: 600,
};
const attachment = { ...video, scope: 'chat', roomId: room };
const clock = Date.parse('2026-12-27T04:00:00Z');

function fixture() {
  const events = [];
  const state = {
    now: clock,
    duration: 600,
    reserved: true,
    registered: true,
    grant: null,
    pending: [],
    events,
  };
  const enabled = new Set(['owner', 'peer']);
  const media = {
    Input: class {
      async getPrimaryVideoTrack() {
        return {};
      }
      async getDurationFromMetadata() {
        return state.duration;
      }
      dispose() {}
    },
    CustomSource: class {},
  };
  const r2 = {
    async begin(...args) {
      events.push(['begin', ...args]);
      return 'multi+part/id';
    },
    async signPart(s, n, ttl) {
      events.push(['signed', s.path, n, ttl]);
      return 'https://example.test/part?number=' + n;
    },
    async list(s) {
      return state.parts === undefined
        ? Array.from({ length: Math.ceil(s.size / part) }, (_, i) => ({ number: i + 1 }))
        : state.parts;
    },
    async finish(s) {
      events.push(['finish', s.path]);
      state.obj = { size: s.size, type: s.contentType };
      state.parts = null;
    },
    async abort(s) {
      events.push(['abort', s.path]);
    },
    async head() {
      return state.obj;
    },
    async range() {
      return state.prefix;
    },
    async remove(p) {
      events.push(['remove', p]);
      if (p === state.failDelete) throw Error('transient');
    },
    async signRead(p, ttl, forceDownload) {
      events.push(['get', p, ttl, forceDownload]);
      return 'https://example.test/get';
    },
  };
  const handle = createCommunityMedia({
    media,
    r2,
    publicBaseUrl: 'https://media.example.test/post-video',
    signingSecret: 'fake-signing-secret',
    cleanupSecret: 'fake-cleanup-secret',
    now: () => state.now,
    randomId: () => id,
    authorize: async (token) => (enabled.has(token) ? (token === 'owner' ? actor : peer) : null),
    rpc: async (token, name, args) => {
      events.push([name, token, args]);
      if (state.rpcError) throw state.rpcError;
      if (name === 'community_media_reserve') return state.reserved;
      if (name === 'community_media_access') return state.grant;
      assert.fail('unexpected RPC');
    },
    admin: async (name, args) => {
      events.push([name, args]);
      if (name === 'community_media_register') return state.registered;
      if (name === 'community_media_pending') return state.pending;
      if (name === 'community_media_removed') return args.p_paths.length;
      assert.fail('unexpected admin operation');
    },
  });
  const send = async (body, token = 'owner', extra = {}) =>
    handle(
      new Request('https://example.test', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, ...extra },
        body: JSON.stringify(body),
      }),
    );
  const post = async (...args) => {
    const response = await send(...args);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return body;
  };
  return { state, events, r2, send, post };
}

test('authentication, MFA, file restrictions, chat membership and quota precede MPU creation', async () => {
  const { send, events, state } = fixture();
  assert.equal((await send(video, 'guest')).status, 401);
  for (const [opts, status] of [
    [{ size: 0 }, 413],
    [{ size: 1024 * MiB + 1 }, 413],
    [{ duration: 601 }, 400],
    [{ roomId: room }, 400],
    [{ contentType: 'text/html' }, 400],
    [{ scope: 'chat' }, 400],
    [{ scope: 'admin' }, 400],
    [{ name: 'a\r\nb' }, 400],
    [{ ...attachment, contentType: 'image/png', size: 20 * MiB + 1 }, 413],
    [{ ...attachment, contentType: 'application/zip', size: 50 * MiB + 1 }, 413],
  ])
    assert.equal((await send({ ...video, ...opts })).status, status);
  assert.deepEqual(events, []);
  state.reserved = false;
  assert.equal((await send(attachment)).status, 429);
  state.rpcError = { code: '42501', message: 'MFA_REQUIRED' };
  assert.equal((await send(attachment)).status, 403);
  assert.equal(
    events.some((e) => e[0] === 'begin'),
    false,
  );
  state.rpcError = Error('upstream secrets');
  const error = await send(attachment);
  assert.equal(error.status, 503);
  assert.doesNotMatch(await error.text(), /upstream secrets/);
});

test('tickets bind owner, key, expected size and scope; retries retain part numbers and finish idempotently', async () => {
  const { post, send, events, state } = fixture();
  const { ticket, partSize } = await post(video);
  assert.equal(partSize, part);
  const req = { action: 'parts', ticket, numbers: [2, 13] };
  assert.equal((await send(req, 'peer')).status, 403);
  assert.equal((await send({ ...req, ticket: 'a' + ticket })).status, 400);
  for (const numbers of [[0], [1.5], [1, 1], [14], []])
    assert.equal((await send({ ...req, numbers })).status, 400);
  const { parts } = await post({ ...req, path: path('chat') });
  assert.deepEqual(
    parts.map((p) => p.number),
    [2, 13],
  );
  assert.deepEqual(events.at(-1), ['signed', path('posts'), 13, 900]);
  state.parts = [{ number: 2 }];
  assert.deepEqual(await post({ action: 'status', ticket }), { uploaded: [2] });
  const complete = { action: 'complete', ticket };
  assert.equal((await send(complete)).status, 409);
  state.parts = undefined;
  const accepted = {
    path: path('posts'),
    url: `https://media.example.test/post-video/${actor}/${id}.mp4`,
  };
  assert.deepEqual(await post(complete), accepted);
  assert.deepEqual(await post(complete), accepted);
  assert.equal(events.filter((e) => e[0] === 'finish').length, 1);
  await post({ action: 'abort', ticket });
  assert.deepEqual(events.at(-1), ['abort', path('posts')]);
  state.now += 86400000;
  assert.equal((await send(req)).status, 410);
});

test('completion independently validates duration, declared size, media signatures and registration', async () => {
  for (const duration of [601, null, 0, Infinity]) {
    const { state, post, send, events } = fixture();
    state.duration = duration;
    const { ticket } = await post(attachment);
    assert.equal((await send({ action: 'complete', ticket })).status, 422);
    assert.equal(
      events.some((e) => e[0] === 'community_media_register'),
      false,
    );
    assert.deepEqual(events.at(-1), ['remove', path('chat')]);
  }
  const { state, post, send, events } = fixture();
  const { ticket } = await post({
    ...attachment,
    name: '기록.pdf',
    size: 50 * MiB,
    contentType: 'application/pdf',
  });
  state.prefix = new TextEncoder().encode('%PDF-1.7');
  const complete = { action: 'complete', ticket };
  assert.deepEqual(await post(complete), { path: path('chat', 'pdf') });
  assert.deepEqual(events.at(-1), [
    'community_media_register',
    {
      p_owner: actor,
      p_scope: 'chat',
      p_room_id: room,
      p_path: path('chat', 'pdf'),
      p_size: 50 * MiB,
      p_type: 'application/pdf',
    },
  ]);
  state.registered = false;
  assert.equal((await send(complete)).status, 403);
  state.obj.size += 1;
  assert.equal((await send(complete)).status, 409);
  state.obj.size -= 1;
  state.prefix = new TextEncoder().encode('<html>');
  assert.equal((await send(complete)).status, 422);
  assert.equal(
    events.some((e) => e[0] === 'remove'),
    false,
    'never delete an accepted object on a retry',
  );
});

test('chat and private reads are granted per requester with expiring signed URLs; no public route is accepted', async () => {
  const { state, events, send, post } = fixture();
  const read = { action: 'read', roomId: room, messageId: 88 };
  assert.equal((await send(read)).status, 403);
  assert.equal((await send({ ...read, path: path('chat') })).status, 400);
  assert.equal((await send({ action: 'read', path: path('posts') })).status, 400);
  state.grant = {
    path: path('chat'),
    type: 'video/mp4',
    expires_at: new Date(clock + 2300).toISOString(),
  };
  await post(read, 'peer');
  assert.deepEqual(events.at(-2), [
    'community_media_access',
    'peer',
    { p_room_id: room, p_message_id: 88, p_path: null },
  ]);
  assert.deepEqual(events.at(-1), ['get', path('chat'), 2, false]);
  state.now += 2301;
  assert.equal((await send(read)).status, 403);
  const { ticket } = await post({ ...video, scope: 'private-post' });
  assert.deepEqual(await post({ action: 'complete', ticket }), { path: path('private-post') });
  const secret = { action: 'read', path: path('private-post'), secretPassword: 'example' };
  assert.equal((await send(secret)).status, 403);
  state.grant = { path: secret.path, type: 'video/mp4', expires_at: null };
  await post(secret);
  assert.equal(events.at(-2)[2].p_secret_password, 'example');
  assert.deepEqual(events.at(-1), ['get', secret.path, 900, false]);
  await post({ ...secret, download: true });
  assert.deepEqual(events.at(-1), ['get', secret.path, 120, true]);
});

test('cleanup ignores supplied names and only acknowledges successfully deleted private objects', async () => {
  const { state, post, send, events } = fixture();
  state.pending = [path('chat'), path('private-post'), path('posts'), 'chat/../posts/bad'];
  state.failDelete = path('private-post');
  const body = { action: 'cleanup', paths: ['posts/forged'] };
  assert.equal((await send(body)).status, 403);
  assert.equal(events.length, 0);
  assert.deepEqual(await post(body, 'guest', { 'x-media-cleanup': 'fake-cleanup-secret' }), {
    removed: 1,
    pending: 3,
  });
  assert.deepEqual(
    events.filter((e) => e[0] === 'remove').map((e) => e[1]),
    [path('chat'), path('private-post')],
  );
  assert.deepEqual(events.at(-1), ['community_media_removed', { p_paths: [path('chat')] }]);
});

test('R2 transport signs exact slice sizes and completes a sorted XML manifest from ListParts, no client ETags', async () => {
  const calls = [];
  const responses = [];
  const fake = {
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), ...init });
      return responses.shift();
    },
    sign: async (url, init) => {
      calls.push({ url: new URL(url), ...init });
      return { url };
    },
  };
  const store = createR2(fake, 'https://example.test/bucket');
  const key = path('chat');
  responses.push(
    new Response(
      '<InitiateMultipartUploadResult><UploadId>x+y/==</UploadId></InitiateMultipartUploadResult>',
    ),
  );
  const uploadId = await store.begin(key, 'video/mp4', '봄.mp4');
  assert.equal(uploadId, 'x+y/==');
  assert.match(calls[0].headers['Content-Disposition'], /^inline;.*UTF-8''%EB%B4%84.mp4/);
  const session = { path: key, size: part + 124, uploadId };
  await store.signPart(session, 2, 700);
  assert.equal(calls.at(-1).url.searchParams.get('uploadId'), uploadId);
  assert.deepEqual(calls.at(-1).headers, { 'Content-Length': '124' });
  assert.equal(calls.at(-1).aws.allHeaders, true);
  const xml =
    '<ListPartsResult><IsTruncated>false</IsTruncated>' +
    '<Part><PartNumber>2</PartNumber><ETag>&quot;bbb&quot;</ETag><Size>124</Size></Part>' +
    '<Part><PartNumber>1</PartNumber><ETag>"aaa"</ETag><Size>' +
    part +
    '</Size></Part></ListPartsResult>';
  responses.push(new Response(xml.replace('124', '125')), new Response(xml));
  assert.deepEqual(await store.list(session), [{ number: 1, etag: 'aaa' }]);
  const list = await store.list(session);
  responses.push(
    new Response('<CompleteMultipartUploadResult><ETag>abc-2</ETag></CompleteMultipartUploadResult>'),
  );
  await store.finish(session, list);
  assert.match(calls.at(-1).body, /<ETag>"aaa"<\/ETag>.*<ETag>"bbb"<\/ETag>/);
  assert.equal(calls.at(-1).headers['If-None-Match'], '*');
  responses.push(new Response('<Error>AccessDenied</Error>'));
  await assert.rejects(store.finish(session, list));
  responses.push(new Response('', { status: 404 }));
  assert.equal(await store.list(session), null);
});

test('album reads validate the item index, enforce expiry and display only supported image formats inline', async () => {
  const { state, events, r2, send, post } = fixture();
  const read = { action: 'read', roomId: room, messageId: 7, index: 9 };
  for (const index of [-1, 10, 1.5, '1', null]) {
    assert.equal((await send({ ...read, index })).status, 400);
  }
  assert.equal((await send({ action: 'read', path: path('private-post'), index: 0 })).status, 400);
  assert.equal(events.length, 0);
  assert.equal((await send(read)).status, 403);

  r2.signRead = async (...args) => {
    events.push(['get', ...args]);
    return 'https://example.test/get';
  };
  const expires_at = new Date(clock + 7000).toISOString();
  state.grant = { path: path('chat', 'jpg'), type: 'image/jpeg', expires_at };
  await post(read, 'peer');
  assert.deepEqual(events.at(-2), [
    'community_media_access',
    'peer',
    { p_room_id: room, p_message_id: 7, p_path: null, p_index: 9 },
  ]);
  assert.deepEqual(events.at(-1), ['get', state.grant.path, 7, false, true]);
  await post({ ...read, download: true });
  assert.deepEqual(events.at(-1), ['get', state.grant.path, 7, true, false]);
  state.grant = { path: path('chat', 'svg'), type: 'image/svg+xml', expires_at };
  assert.equal((await send(read)).status, 403);
  state.grant = { path: path('chat', 'jpg'), type: 'image/png', expires_at };
  assert.equal((await send(read)).status, 403);
  state.grant = { path: path('chat', 'png'), type: 'image/png', expires_at };
  state.now += 7000;
  assert.equal((await send(read)).status, 403);
});

test('signed photo reads override legacy attachment headers and preserve explicit downloads', async () => {
  let headers;
  const store = createR2(
    {
      async fetch(url, init) {
        headers = init.headers;
        return new Response('<UploadId>test</UploadId>');
      },
      async sign(url) {
        return { url };
      },
    },
    'https://example.test/bucket',
  );
  const photo = path('chat', 'jpg');
  await store.begin(photo, 'image/jpeg', '봄.jpeg');
  assert.match(headers['Content-Disposition'], /^inline;/);
  assert.equal(headers['Cache-Control'], 'private, no-store');
  const inline = new URL(await store.signRead(photo, 7, false, true));
  assert.equal(inline.searchParams.get('response-content-disposition'), 'inline');
  const download = new URL(await store.signRead(photo, 7, true, false));
  assert.equal(download.searchParams.get('response-content-disposition'), 'attachment');
  await store.begin(path('chat', 'pdf'), 'application/pdf', '봄.pdf');
  assert.match(headers['Content-Disposition'], /^attachment;/);
});
