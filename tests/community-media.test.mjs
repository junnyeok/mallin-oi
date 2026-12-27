import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const code = (
  await readFile(new URL('../assets/js/modules/community-media.js', import.meta.url), 'utf8')
)
  .replace(/^import .*;$/gm, '')
  .replace(/^export /gm, '');
const MiB = 1024 ** 2;
const partSize = 10 * MiB;
const endpoint = 'https://storage.r2.cloudflarestorage.com/media';
const path = 'chat/alice/clip.mp4';

function fixture(size = 160 * MiB) {
  // The browser only slices the source. No oversized buffers or disk fixtures in CI.
  return {
    name: '영상.mp4',
    size,
    type: 'video/mp4',
    slice(start, end) {
      return { start, size: Math.min(end, size) - start };
    },
  };
}

function failure(status, message) {
  return { error: { context: { status, json: async () => ({ message }) } } };
}

function harness({ onCall, onPut } = {}) {
  const calls = [],
    puts = [],
    delays = [],
    progress = [];
  const uploaded = new Set();
  let sequence = 0;
  async function invoke(name, { body, signal }) {
    assert.equal(name, 'community-media');
    calls.push({ ...body });
    const override = onCall?.(body, signal);
    if (override) return override;
    const { action, numbers } = body;
    if (action === 'begin') {
      uploaded.clear();
      return { data: { ticket: 'ticket-' + ++sequence, partSize } };
    }
    if (action === 'read') return { data: { url: endpoint + '?signed' } };
    assert.equal(body.ticket, 'ticket-' + sequence);
    if (action === 'parts')
      return {
        data: {
          parts: Array.from(numbers, (number) => ({
            number,
            url: endpoint + '?number=' + number,
            headers: { 'Content-Type': 'video/mp4', Authorization: 'never forward' },
          })),
        },
      };
    if (action === 'status') return { data: { uploaded: [...uploaded] } };
    if (action === 'abort') return { data: { aborted: true } };
    if (action === 'complete') return { data: { path } };
    assert.fail(action);
  }
  class FakeXHR {
    upload = {};
    headers = {};
    open(method, url) {
      assert.equal(method, 'PUT');
      const parsed = new URL(url);
      assert.equal(parsed.origin, new URL(endpoint).origin);
      this.number = Number(parsed.searchParams.get('number'));
    }
    setRequestHeader(name, value) {
      this.headers[name] = value;
    }
    abort() {
      this.onabort();
      this.onloadend();
    }
    send(blob) {
      const { number, headers } = this;
      puts.push({ number, headers, ...blob });
      const outcome = onPut?.(number, puts.length);
      if (outcome === 'aborted') return;
      this.upload.onprogress({ loaded: blob.size / 2 });
      if (outcome === 'lost') {
        uploaded.add(number);
        this.onerror();
      } else {
        this.status = outcome ?? 200;
        if (this.status === 200) uploaded.add(number);
        this.onload();
      }
      this.onloadend();
    }
  }
  const { uploadMedia, readMedia } = runInNewContext(code + '\n({uploadMedia,readMedia})', {
    URL,
    DOMException,
    XMLHttpRequest: FakeXHR,
    supabase: { functions: { invoke } },
    setTimeout(fn, delay) {
      delays.push(delay);
      return setImmediate(fn);
    },
    clearTimeout: clearImmediate,
  });
  const send = (file, options = {}) =>
    uploadMedia({
      file,
      scope: 'chat',
      roomId: 'room',
      userId: 'alice',
      duration: 600,
      contentType: file.type,
      onProgress: (fraction, label) => progress.push({ fraction, label }),
      ...options,
    });
  return { send, readMedia, puts, calls, delays, progress, actions: () => calls.map((c) => c.action) };
}

test('160 MiB clip uses 16 contiguous PUTs, signed in small batches, and finishes only after confirmation', async () => {
  const h = harness();
  const file = fixture();
  const result = await h.send(file);
  assert.equal(result.path, path);
  assert.deepEqual(h.calls[0], {
    action: 'begin',
    scope: 'chat',
    roomId: 'room',
    name: file.name,
    contentType: file.type,
    duration: 600,
    size: file.size,
  });
  assert.deepEqual(h.actions(), ['begin', 'parts', 'parts', 'parts', 'complete']);
  assert.deepEqual(
    h.calls.filter((c) => c.action === 'parts').map((c) => c.numbers.length),
    [6, 6, 4],
  );
  assert.equal(h.puts.length, 16);
  h.puts.forEach((part, i) =>
    assert.deepEqual(part, {
      number: i + 1,
      start: i * partSize,
      size: partSize,
      headers: { 'Content-Type': 'video/mp4' },
    }),
  );
  const values = h.progress.map((p) => p.fraction);
  assert.equal(values[0], 0);
  assert(values.includes(1 / 32));
  assert(values.slice(0, -1).every((v) => v >= 0 && v < 1));
  assert.deepEqual(
    values,
    [...values].sort((a, b) => a - b),
  );
  assert.equal(values.at(-1), 1);
});

test('lost response and expired PUT signature recheck server status, skipping confirmed bytes', async () => {
  const h = harness({
    onPut: (number, attempt) => (attempt === 3 ? 'lost' : attempt === 4 ? 403 : 200),
  });
  await h.send(fixture(160 * MiB + 23));
  assert.deepEqual(
    h.puts.map((p) => p.number),
    [1, 2, 3, 4, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  );
  assert.equal(h.puts.at(-1).size, 23);
  assert.equal(h.actions().filter((a) => a === 'status').length, 2);
  assert.equal(h.actions().filter((a) => a === 'begin').length, 1);
  assert.equal(h.progress.filter((p) => p.fraction === null).length, 2);
});

test('retrying a lost completion result never uploads the bytes a second time', async () => {
  let first = true;
  const h = harness({
    onCall: ({ action }) => {
      if (action === 'complete' && first) {
        first = false;
        return failure(503);
      }
    },
  });
  await h.send(fixture());
  assert.deepEqual(h.actions().slice(-2), ['complete', 'complete']);
  assert.equal(h.puts.length, 16);
  assert.equal(h.progress.filter((p) => p.fraction === 1).length, 1);
});

test('network retries are bounded and the same composer resumes at the first missing part', async () => {
  let offline = true;
  const h = harness({ onPut: (n) => (n === 5 && offline ? 502 : 200) });
  const file = fixture();
  await assert.rejects(h.send(file), { status: 502 });
  assert.deepEqual(h.delays, [900, 1800, 3600]);
  assert(!h.actions().includes('complete'));
  offline = false;
  const offset = h.calls.length;
  await h.send(file);
  assert.equal(h.calls[offset].action, 'status');
  assert.equal(h.calls[offset + 1].numbers[0], 5);
  assert.equal(h.puts.filter((p) => p.number === 4).length, 1);
  assert.equal(h.actions().at(-1), 'complete');
});

test('repeated 409s for the same missing part exhaust retries even when every PUT succeeds', async () => {
  let completions = 0;
  const h = harness({
    onCall: ({ action }) => {
      // Cap the mock to fail fast even if the client never stops retrying.
      if (action === 'complete' && ++completions < 8) return failure(409);
      if (action === 'status') return { data: { uploaded: [1, 2] } };
    },
  });
  await assert.rejects(h.send(fixture(3 * partSize)), { status: 409 });
  assert.deepEqual(h.puts.map((part) => part.number), [1, 2, 3, 3, 3, 3]);
  assert.deepEqual(h.delays, [900, 1800, 3600]);
  assert.equal(completions, 4);
  assert(!h.progress.some((p) => p.fraction === 1));
});

test('changing account, scope or room prevents reuse of an interrupted ticket', async () => {
  for (const options of [
    { userId: 'bob' },
    { scope: 'private-post', roomId: null },
    { roomId: 'other' },
  ]) {
    const h = harness({ onPut: () => 502 });
    const file = fixture();
    await assert.rejects(h.send(file), { status: 502 });
    const offset = h.calls.length;
    await assert.rejects(h.send(file, options), { status: 502 });
    assert.equal(h.calls[offset].action, 'begin');
    assert.equal(h.calls[offset + 1].ticket, 'ticket-2');
  }
});

test('canceling a PUT stops subsequent requests, aborts the multipart session and clears it', async () => {
  const controller = new AbortController();
  const file = fixture();
  const h = harness({
    onPut: (n, attempt) => {
      if (attempt === 2) {
        controller.abort();
        return 'aborted';
      }
    },
  });
  await assert.rejects(h.send(file, { signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(h.actions(), ['begin', 'parts', 'abort']);
  assert.equal(h.puts.length, 2);
  assert.equal(h.delays.length, 0);
  await h.send(file);
  assert.equal(h.calls[3].action, 'begin');
  assert.equal(h.puts[2].number, 1);
  assert.equal(h.calls.at(-1).ticket, 'ticket-2');
});

test('an already canceled operation makes no requests, even to obtain a signed read URL', async () => {
  const h = harness();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(h.send(fixture(), { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(h.readMedia({ roomId: 'room' }, controller.signal), { name: 'AbortError' });
  assert.deepEqual(h.actions(), []);
});

test('sign-in, room access and quota failures stop immediately without retrying', async () => {
  for (const [operation, status, pattern] of [
    ['begin', 401, /로그인/],
    ['parts', 403, /접근 권한/],
    ['begin', 429, /한도/],
  ]) {
    const h = harness({
      onCall: ({ action }) => (action === operation ? failure(status, '접근 권한이 없어요.') : null),
    });
    await assert.rejects(h.send(fixture()), pattern);
    assert.deepEqual(h.actions(), operation === 'begin' ? ['begin'] : ['begin', 'parts', 'abort']);
    assert.equal(h.delays.length, 0);
    assert.equal(h.puts.length, 0);
  }
});

test('an upload returned under a different owner is never accepted', async () => {
  const h = harness({
    onCall: ({ action }) => (action === 'complete' ? { data: { path: 'chat/bob/clip.mp4' } } : null),
  });
  await assert.rejects(h.send(fixture(1024)), { status: 400 });
  assert(!h.progress.some((p) => p.fraction === 1));
});

test('private reads require signed R2 URLs, and foreign upload hosts receive no bytes', async () => {
  const params = { roomId: 'room', messageId: 123, download: true };
  const good = harness();
  assert.equal(await good.readMedia(params), endpoint + '?signed');
  assert.deepEqual(good.calls, [{ action: 'read', ...params }]);
  for (const url of [
    'http://demo.r2.cloudflarestorage.com/a',
    'https://demo.r2.cloudflarestorage.com.example/a',
    'https://user@demo.r2.cloudflarestorage.com/a',
    'http://127.0.0.1/preview-media/a',
  ]) {
    const h = harness({
      onCall: ({ action }) => {
        if (action === 'read') return { data: { url } };
        if (action === 'parts') return { data: { parts: [{ number: 1, url }] } };
      },
    });
    await assert.rejects(h.readMedia(params), { status: 400 });
    await assert.rejects(h.send(fixture(1024)), { status: 400 });
    assert.equal(h.puts.length, 0);
  }
});
