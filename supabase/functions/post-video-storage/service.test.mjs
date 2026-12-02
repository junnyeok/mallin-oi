import assert from 'node:assert/strict';
import test from 'node:test';
import { createPostVideoStorage } from './service.mjs';

const owner = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const otherUser = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const object = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const otherObject = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const key = `posts/${owner}/${object}.mp4`;
const secondKey = `posts/${owner}/${otherObject}.mov`;
const otherKey = `posts/${otherUser}/${object}.mp4`;
const publicBaseUrl = 'https://assets.example/post-video';
const begin = { action: 'begin', contentType: 'video/mp4', size: 8192 };

function request(body, token = 'owner-token') {
  return new Request('https://project.example/functions/v1/post-video-storage', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function fixture(overrides = {}) {
  return createPostVideoStorage({
    authorize: async (token) => ({ 'owner-token': owner, 'other-token': otherUser }[token]),
    reserveUpload: async () => true,
    signUpload: async () => 'https://signed.example/signed-put',
    headObject: async () => ({ size: begin.size, contentType: begin.contentType }),
    isReferenced: async () => false,
    deleteObject: async () => undefined,
    now: () => 1_000_000,
    publicBaseUrl,
    signingSecret: 'synthetic test secret',
    randomId: () => object,
    ...overrides,
  });
}

test('authorization and format validation run before an upload can be signed', async () => {
  const calls = [];
  const handle = fixture({
    reserveUpload: async (...args) => { calls.push(args); return false; },
    signUpload: async () => assert.fail('invalid request received an upload URL'),
  });

  assert.equal((await handle(request(begin, ''))).status, 401);
  assert.equal((await handle(request(begin, 'invalid'))).status, 401);
  assert.equal((await handle(request({ ...begin, size: 100 * 1024 * 1024 + 1 }))).status, 400);
  assert.equal((await handle(request({ ...begin, contentType: 'text/html' }))).status, 400);
  assert.equal((await handle(request({ ...begin, size: 1.1 }))).status, 400);
  assert.deepEqual(calls, []);

  assert.equal((await handle(request(begin))).status, 429);
  assert.deepEqual(calls, [[owner, begin.size]]);
});

test('upload is scoped to one user key and signed size, format and create-only headers', async () => {
  const handle = fixture({
    signUpload: async (path, headers, expires) => {
      assert.equal(path, key);
      assert.equal(expires, 600);
      assert.deepEqual(headers, {
        'Content-Type': begin.contentType,
        'Content-Length': String(begin.size),
        'If-None-Match': '*',
      });
      return 'https://signed.example/signed-put';
    },
  });
  const response = await handle(request({ ...begin, ownerId: otherUser, key: otherKey }));

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const signed = await response.json();
  assert.equal(signed.key, key);
  assert.equal(signed.uploadUrl, 'https://signed.example/signed-put');
  assert.deepEqual(signed.headers, { 'Content-Type': begin.contentType, 'If-None-Match': '*' });
  const completed = await handle(request({ action: 'complete', key, ticket: signed.ticket }));
  assert.equal(completed.status, 200);
  assert.deepEqual(await completed.json(), {
    url: `${publicBaseUrl}/${owner}/${object}.mp4`, path: key, storage: 'r2',
  });
});

test('completion rejects other owners, altered tickets, wrong size and expiry', async () => {
  let currentTime = 1_000_000;
  let actualSize = 8182;
  const handle = fixture({
    now: () => currentTime,
    headObject: async () => ({ size: actualSize, contentType: begin.contentType }),
  });
  const { ticket } = await (await handle(request(begin))).json();
  const complete = { action: 'complete', key, ticket };

  assert.equal((await handle(request(complete, 'other-token'))).status, 403);
  assert.equal((await handle(request({ ...complete, key: secondKey }))).status, 400);
  const changedTicket = (ticket.startsWith('a') ? 'b' : 'a') + ticket.slice(1);
  assert.equal((await handle(request({ ...complete, ticket: changedTicket }))).status, 400);
  assert.equal((await handle(request(complete))).status, 409);

  actualSize = begin.size;
  currentTime += 1801 * 1000;
  assert.equal((await handle(request(complete))).status, 400);
});

test('removal refuses foreign paths and retains referenced attachments', async () => {
  const deletions = [];
  const handle = fixture({
    isReferenced: async (path) => path === key,
    deleteObject: async (path) => { deletions.push(path); },
  });
  const remove = { action: 'remove', paths: [key, secondKey, secondKey] };
  assert.equal((await handle(request({ ...remove, paths: [secondKey, otherKey] }))).status, 403);
  assert.equal((await handle(request({ ...remove, paths: [secondKey, '../posts/video.mp4'] }))).status, 403);
  assert.deepEqual(deletions, []);

  const response = await handle(request(remove));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: [secondKey], retained: [key] });
  assert.deepEqual(deletions, [secondKey]);
});

test('an unavailable reference check preserves the videos and hides upstream error details', async () => {
  const handle = fixture({
    isReferenced: async () => { throw new Error('upstream details'); },
    deleteObject: async () => assert.fail('file removed without checking references'),
    onError: () => {},
  });
  const response = await handle(request({ action: 'remove', paths: [key] }));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /upstream details/);
});
