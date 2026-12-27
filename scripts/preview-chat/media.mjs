// Run the real upload controller against temporary loopback storage. Only the
// bucket I/O and signing are simulated. No keys or external URLs are needed.
import { randomUUID } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as media from '../../assets/vendor/mediabunny-1.66.8/mediabunny.min.js';
import { createCommunityMedia } from '../../supabase/functions/community-media/service.mjs';

const partSize = 10 * 1024 ** 2;
const prefix = '/preview-media/';

export function previewMedia({ rpc, admin }) {
  const files = new Map();
  const grants = new Map();
  const signingSecret = randomUUID();
  const cleanupSecret = randomUUID();
  const handlers = new Map();
  async function remove(path) {
    const file = files.get(path);
    files.delete(path);
    await file?.handle.close();
  }
  function controller(origin, account) {
    if (handlers.has(origin)) return handlers.get(origin);
    function grant(data, seconds) {
      const token = randomUUID();
      grants.set(token, { ...data, origin, expires: Date.now() + seconds * 1000 });
      return origin + prefix + token;
    }
    const handle = createCommunityMedia({
      authorize: async () => account.id,
      rpc: (_, name, args) => rpc(account, name, args),
      admin,
      signingSecret,
      cleanupSecret,
      publicBaseUrl: origin + prefix + 'public',
      media,
      onError: (error) => console.warn('Preview media', error.message),
      r2: {
        async begin(path, type, name) {
          const id = randomUUID();
          const temp = join(tmpdir(), 'chat-preview-' + id);
          const handle = await open(temp, 'wx+', 0o600);
          // The OS releases the file on close, including when the process dies.
          await unlink(temp);
          files.set(path, { id, type, name, handle, parts: new Set(), started: Date.now() });
          return id;
        },
        signPart: (session, number, seconds) => grant({ session, number }, seconds),
        signRead: (path, seconds, download) => grant({ path, download }, seconds),
        list({ path }) {
          const file = files.get(path);
          return file && !file.done ? Array.from(file.parts, (number) => ({ number })) : null;
        },
        async finish({ path }) {
          const file = files.get(path);
          file.done = true;
          file.size = (await file.handle.stat()).size;
        },
        head(path) {
          const file = files.get(path);
          return file?.done && { type: file.type, size: file.size };
        },
        async range(path, start, end) {
          const bytes = Buffer.alloc(end - start);
          const { bytesRead } = await files.get(path).handle.read(bytes, 0, bytes.length, start);
          if (bytesRead !== bytes.length) throw Error('Incomplete media');
          return bytes;
        },
        abort({ path }) {
          if (!files.get(path)?.done) return remove(path);
        },
        remove,
      },
    });
    handlers.set(origin, handle);
    return handle;
  }

  setInterval(async () => {
    try {
      for (const [key, entry] of grants) if (entry.expires <= Date.now()) grants.delete(key);
      for (const [path, file] of files) {
        if (!file.done && file.started + 86400000 < Date.now()) await remove(path);
      }
      const [handle] = handlers.values();
      if (handle)
        await handle(
          new Request('http://127.0.0.1/', {
            method: 'POST',
            headers: { 'x-media-cleanup': cleanupSecret },
            body: '{"action":"cleanup"}',
          }),
        );
    } catch (error) {
      console.warn('Preview cleanup', error.message);
    }
  }, 60000).unref();

  return async (req, res, origin, path, account, respond) => {
    if (req.method === 'POST' && path === prefix + 'invoke') {
      if (req.headers['content-type'] !== 'application/json') return respond(403);
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) return respond(413);
      }
      const handle = controller(origin, account);
      const response = await handle(
        new Request(origin + path, {
          method: 'POST',
          headers: { Authorization: 'Bearer preview' },
          body,
        }),
      );
      return respond(response.status, await response.text(), 'application/json');
    }
    const key = path.slice(prefix.length);
    const token = grants.get(key);
    const publicPath = key.startsWith('public/') && 'posts/' + key.slice(7);
    if (!publicPath && (token?.origin !== origin || token.expires <= Date.now()))
      return respond(403);

    if (req.method === 'PUT' && token?.session) {
      const { session, number } = token;
      const file = files.get(session.path);
      if (!file || file.done || file.id !== session.uploadId) return respond(403);
      const start = (number - 1) * partSize;
      const length = Math.min(partSize, session.size - start);
      if (Number(req.headers['content-length']) !== length) return respond(400);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (file.done || !grants.delete(key)) return respond(409);
      const { bytesWritten } = await file.handle.write(Buffer.concat(chunks), 0, length, start);
      if (bytesWritten !== length) return respond(500);
      file.parts.add(number);
      return respond(200);
    }
    const file = files.get(publicPath || token?.path);
    if (!file?.done || !['GET', 'HEAD'].includes(req.method)) return respond(404);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
    if (start > end) return respond(416);
    res.setHeader('Accept-Ranges', 'bytes');
    if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`);
    if (!/^(video|image)\//.test(file.type) || token?.download) {
      res.setHeader(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(file.name || 'file'),
      );
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': file.type,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') return res.end();
    // Browser seeks can cancel an in-flight range. Keep the original descriptor open.
    async function* chunks() {
      for (let pos = start; pos <= end && !res.destroyed;) {
        const buf = Buffer.alloc(Math.min(512 * 1024, end + 1 - pos));
        const { bytesRead } = await file.handle.read(buf, 0, buf.length, pos);
        if (!bytesRead) throw Error('Incomplete media range');
        yield buf.subarray(0, bytesRead);
        pos += bytesRead;
      }
    }
    await pipeline(chunks(), res).catch((error) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    });
  };
}
