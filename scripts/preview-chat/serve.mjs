// Local-only chat demo. Each loopback port has one fixed synthetic identity.
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { people } from './sample.mjs';
import { startChat } from './database.mjs';

const host = '127.0.0.1';
const port = Number(process.argv[2] || 42840);
if (!Number.isInteger(port) || port < 1024 || port > 65532) throw Error('Invalid base port');
const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const execute = await startChat();
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

async function serve(req, res, account) {
  const authority = host + ':' + req.socket.localPort;
  const origin = 'http://' + authority;
  function respond(code, value = '', type = 'text/plain') {
    res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(value) });
    res.end(value);
  }
  if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin)) {
    return respond(403);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "connect-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "form-action 'self'",
      "worker-src 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "media-src 'self' blob:",
      "base-uri 'self'",
    ].join('; '),
  );
  const url = new URL(req.url, origin);
  const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  if (path.startsWith('/preview-media/')) {
    return execute.media(req, res, origin, path, account, respond);
  }
  if (req.method === 'POST' && path === '/preview-rpc') {
    if (req.headers['content-type'] !== 'application/json') return respond(403);
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 7 * 1024 * 1024) return respond(413);
    }
    let result;
    try {
      result = await execute(account, JSON.parse(body));
    } catch (error) {
      result = { error: { code: error.code || 'PREVIEW', message: error.message } };
    }
    const json = JSON.stringify(result, (_, x) => (typeof x === 'bigint' ? Number(x) : x));
    return respond(200, json, mime['.json']);
  }
  if (!['GET', 'HEAD'].includes(req.method)) return respond(405);
  if (path === '/assets/js/modules/supabase-client.js') {
    const shim = await readFile(new URL('./client.mjs', import.meta.url), 'utf8');
    const demo = JSON.stringify({ account, people });
    return respond(200, 'const {account, people} = ' + demo + ';\n' + shim, mime['.js']);
  }
  if (path.includes('\\') || path.split('/').includes('..')) return respond(404);
  const type = mime[extname(path).toLowerCase()];
  if (
    !type ||
    !/^\/(?:[a-z0-9-]+\.html|(?:assets|partials|images)\/.+|site\.webmanifest)$/.test(path)
  ) {
    return respond(404);
  }
  const file = await realpath(resolve(root, '.' + path));
  if (!file.startsWith(root + sep)) return respond(404);
  return respond(200, await readFile(file), type);
}

for (const [index, person] of people.slice(0, 4).entries()) {
  const server = createServer((req, res) => {
    serve(req, res, person).catch((error) => {
      if (!['ENOENT', 'EISDIR'].includes(error.code)) console.error(error.message);
      if (!res.headersSent) res.writeHead(404);
      res.end();
    });
  });
  server.listen(port + index, host, () => {
    console.log(
      person.nickname,
      'http://' + host + ':' + server.address().port + '/chat.html?preview=member',
    );
  });
}
