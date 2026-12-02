import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../cloudflare/post-video/worker.mjs';

const owner = '12345678-1234-4234-8234-123456789abc';
const key = `posts/${owner}/12345678-1234-4234-8234-123456789def.mp4`;
const url = `https://media.mallin-oi.com/post-video/${key.slice('posts/'.length)}`;
const env = {
  SUPABASE_URL: 'https://supabase.example',
  SUPABASE_ANON_KEY: 'anon',
};

test('public R2 video delivery verifies publication before reading any bytes', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(false));
  const head = t.mock.fn();

  const response = await worker.fetch(new Request(url), { ...env, POST_VIDEOS: { head } });

  assert.equal(response.status, 404);
  assert.equal(head.mock.callCount(), 0);
  const [endpoint, options] = request.mock.calls[0].arguments;
  assert.equal(endpoint.href, 'https://supabase.example/rest/v1/rpc/is_public_post_video');
  assert.deepEqual(JSON.parse(options.body), { p_key: key, p_author: owner });
  request.mock.mockImplementation(async () => new Response(null, { status: 500 }));
  assert.equal((await worker.fetch(new Request(url), { ...env, POST_VIDEOS: { head } })).status, 503);
  assert.equal(head.mock.callCount(), 0);
});

test('public R2 delivery supports playback metadata and seeking', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(true));
  const get = t.mock.fn(async () => ({ body: 'cde' }));
  const bucket = {
    head: async () => ({ size: 10, etag: 'etag', httpEtag: '"etag"' }),
    get,
  };
  const settings = { ...env, POST_VIDEOS: bucket };
  const headResponse = await worker.fetch(new Request(url, { method: 'HEAD' }), settings);
  assert.equal(headResponse.status, 200);
  assert.equal(headResponse.headers.get('Content-Length'), '10');
  assert.equal(get.mock.callCount(), 0);

  const partial = await worker.fetch(new Request(url, { headers: { Range: 'bytes=2-4' } }), settings);
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('Content-Range'), 'bytes 2-4/10');
  assert.equal(partial.headers.get('Content-Type'), 'video/mp4');
  assert.equal(partial.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(await partial.text(), 'cde');
  assert.deepEqual(get.mock.calls[0].arguments, [key, {
    range: { offset: 2, length: 3 },
    onlyIf: { etagMatches: 'etag' },
  }]);

  const invalid = await worker.fetch(new Request(url, { headers: { Range: 'bytes=12-' } }), settings);
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('Content-Range'), 'bytes */10');
  assert.equal(get.mock.callCount(), 1);
});
