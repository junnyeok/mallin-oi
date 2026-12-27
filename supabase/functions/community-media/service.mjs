const MiB = 1024 ** 2;
const PART_SIZE = 10 * MiB;
const TICKET_MS = 24 * 3600 * 1000;
const VIDEO_SECONDS = 600.5;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuid = new RegExp(`^${UUID}$`);
const privatePath = new RegExp(`^(chat|private-post)/${UUID}/${UUID}[.]([a-z0-9]+)$`);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const extensions = new Map([
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['video/x-m4v', 'm4v'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf'],
  ['text/plain', 'txt'],
  ['application/zip', 'zip'],
  ['application/x-hwp', 'hwp'],
  ['application/msword', 'doc'],
  ['application/vnd.ms-excel', 'xls'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
]);

function reply(body, status = 200) {
  return Response.json(body, { status, headers: CORS });
}

class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function check(condition, status = 400, message = '파일 요청 정보를 확인해 주세요.') {
  if (!condition) throw new Failure(status, message);
}

function maxBytes(type) {
  if (type.startsWith('video/')) return 1024 * MiB;
  if (type.startsWith('image/')) return 20 * MiB;
  return 50 * MiB;
}

function checkUpload({ scope, roomId, contentType, size, duration, name }) {
  check(['post', 'chat', 'private-post'].includes(scope));
  check(scope === 'chat' ? typeof roomId === 'string' && uuid.test(roomId) : roomId == null);
  check(extensions.has(contentType), 400, '지원하지 않는 파일 형식이에요.');
  check(
    Number.isSafeInteger(size) && size > 0 && size <= maxBytes(contentType),
    413,
    '동영상은 1GB, 사진은 20MB, 일반 파일은 50MB까지 가능해요.',
  );
  if (contentType.startsWith('video/')) {
    check(
      duration == null || (Number.isFinite(duration) && duration > 0 && duration <= VIDEO_SECONDS),
      400,
      '동영상은 10분까지 올릴 수 있어요.',
    );
  } else {
    check(scope === 'chat');
  }
  if (name != null) {
    check(
      typeof name === 'string' &&
        [...name].length <= 200 &&
        !/[\x00-\x1f\x7f/\\:\u202a-\u202e\u2066-\u2069]/.test(name),
      400,
      '파일 이름을 확인해 주세요.',
    );
  }
}

function inlineMedia(type) {
  return extensions.has(type) && /^(video|image)\//.test(type);
}

function disposition(name, type, inline) {
  const ext = extensions.get(type);
  const fallback = `attachment.${ext}`;
  const suffix = name?.split('.').at(-1)?.toLowerCase();
  const filename = name && (suffix === ext || (suffix === 'jpeg' && ext === 'jpg')) ? name : fallback;
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16),
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function count(ticket) {
  return Math.ceil(ticket.size / PART_SIZE);
}
function partBytes(ticket, number) {
  check(Number.isInteger(number) && number >= 1 && number <= count(ticket));
  return Math.min(PART_SIZE, ticket.size - (number - 1) * PART_SIZE);
}

// All user-visible upload state is authenticated. No database key, Authorization
// header, room name or original filename is kept in the client's resume ticket.
const encoder = new TextEncoder();
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
function decode(value) {
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );
  if (base64url(bytes) !== value) throw new Error('Invalid ticket');
  return bytes;
}

function createTickets(secret, now) {
  const key = crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  return {
    async make(payload) {
      const bytes = encoder.encode(JSON.stringify({ ...payload, expires: now() + TICKET_MS }));
      const signature = await crypto.subtle.sign('HMAC', await key, bytes);
      return `${base64url(bytes)}.${base64url(new Uint8Array(signature))}`;
    },
    async verify(ticket, owner) {
      let session;
      try {
        if (typeof ticket !== 'string' || ticket.length > 4096 || !/^[\w-]+\.[\w-]{43}$/.test(ticket))
          throw new Error();
        const [data, sig] = ticket.split('.');
        const bytes = decode(data);
        if (!(await crypto.subtle.verify('HMAC', await key, decode(sig), bytes))) throw new Error();
        session = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Failure(400, '업로드 정보를 확인해 주세요.');
      }
      check(session.owner === owner, 403, '본인이 시작한 업로드만 이용할 수 있어요.');
      check(session.expires > now(), 410, '업로드 기한이 지나서 다시 올려야 해요.');
      return session;
    },
  };
}

// The R2 response is server-to-server. The path is generated here, part numbers
// and sizes are integers, and upload ids and ETags never come from the browser.
function field(xml, tag) {
  return xml
    .match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1]
    .trim()
    .replaceAll('&quot;', '"')
    .replaceAll('&#34;', '"')
    .replaceAll('&#x22;', '"')
    .replaceAll('&amp;', '&');
}
function parseParts(xml, session) {
  // Even a 1 GiB file has only 103 parts, below the 1000-item ListParts page.
  if (!xml.includes('<ListPartsResult') || field(xml, 'IsTruncated') === 'true')
    throw new Error('ListParts');
  const list = [];
  const seen = new Set();
  for (const [, part] of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
    const number = Number(field(part, 'PartNumber'));
    const size = Number(field(part, 'Size'));
    const etag = field(part, 'ETag')?.replace(/^"|"$/g, '');
    if (!etag || !/^[\w.-]{1,128}$/.test(etag) || seen.has(number)) throw new Error('Part metadata');
    seen.add(number);
    if (size === partBytes(session, number)) list.push({ number, etag });
  }
  return list.sort((a, b) => a.number - b.number);
}
function manifest(parts) {
  return (
    '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
    parts
      .map(({ number, etag }) => `<Part><PartNumber>${number}</PartNumber><ETag>"${etag}"</ETag></Part>`)
      .join('') +
    '</CompleteMultipartUpload>'
  );
}

export function createR2(client, baseUrl) {
  function url(path, args = {}) {
    const u = new URL(`${baseUrl}/${path}`);
    for (const [key, value] of Object.entries(args)) u.searchParams.set(key, String(value));
    return u.href;
  }
  async function call(path, method, args, init = {}, allowMissing = false) {
    const response = await client.fetch(url(path, args), {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      ...init,
    });
    if (response.ok) return response;
    await response.body?.cancel();
    if (allowMissing && response.status === 404) return null;
    throw new Error('R2 ' + method + ' ' + response.status);
  }
  return {
    async begin(path, type, name) {
      const headers = {
        'Content-Type': type,
        'Cache-Control': 'private, no-store',
        'Content-Disposition': disposition(name, type, inlineMedia(type)),
      };
      const response = await call(path, 'POST', { uploads: '' }, { headers });
      const uploadId = field(await response.text(), 'UploadId');
      if (!uploadId || uploadId.length > 2048) throw new Error('Multipart id');
      return uploadId;
    },
    async list(session) {
      const response = await call(session.path, 'GET', { uploadId: session.uploadId }, {}, true);
      return response ? parseParts(await response.text(), session) : null;
    },
    async signPart(session, number, seconds) {
      const target = url(session.path, {
        uploadId: session.uploadId,
        partNumber: number,
        'X-Amz-Expires': seconds,
      });
      // Browsers set Content-Length from the Blob slice. The client must not set this forbidden header.
      const signed = await client.sign(target, {
        method: 'PUT',
        headers: { 'Content-Length': String(partBytes(session, number)) },
        aws: { signQuery: true, allHeaders: true },
      });
      return signed.url;
    },
    async finish(session, parts) {
      const response = await call(
        session.path,
        'POST',
        { uploadId: session.uploadId },
        {
          headers: { 'If-None-Match': '*', 'Content-Type': 'application/xml' },
          body: manifest(parts),
        },
      );
      const xml = await response.text();
      // S3 can return an embedded error even after sending a 200 response.
      if (!xml.includes('<CompleteMultipartUploadResult') || xml.includes('<Error'))
        throw new Error('CompleteMultipartUpload');
    },
    async abort(session) {
      const response = await call(session.path, 'DELETE', { uploadId: session.uploadId }, {}, true);
      await response?.body?.cancel();
    },
    async head(path) {
      const response = await call(path, 'HEAD', {}, {}, true);
      return (
        response && {
          size: Number(response.headers.get('Content-Length')),
          type: response.headers.get('Content-Type'),
        }
      );
    },
    async range(path, start, end) {
      const response = await call(path, 'GET', {}, { headers: { Range: `bytes=${start}-${end - 1}` } });
      if (response.status !== 206 || Number(response.headers.get('Content-Length')) !== end - start) {
        await response.body?.cancel();
        throw new Error('R2 range');
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    async signRead(path, seconds, forceDownload, inlineImage) {
      const params = { 'X-Amz-Expires': seconds };
      if (forceDownload) params['response-content-disposition'] = 'attachment';
      // Older photos were stored with a download disposition.
      else if (inlineImage) params['response-content-disposition'] = 'inline';
      return (await client.sign(url(path, params), { method: 'GET', aws: { signQuery: true } })).url;
    },
    async remove(path) {
      const response = await call(path, 'DELETE', {}, {}, true);
      await response?.body?.cancel();
    },
  };
}

// Bound total reads even for malformed containers. Typical MP4/MOV files only
// need the first block and one or two blocks containing the moov atom.
export async function videoDuration(media, r2, { path, size }) {
  const blocks = new Map();
  const blockSize = 512 * 1024;
  const maxBlocks = 24;
  let readFailure;
  const source = new media.CustomSource({
    getSize: () => size,
    maxCacheSize: 2 * MiB,
    async read(start, end) {
      if (end - start > blockSize * maxBlocks)
        throw new Failure(422, '영상 정보를 읽을 수 없어요. MP4로 변환해 주세요.');
      const result = new Uint8Array(end - start);
      for (let base = Math.floor(start / blockSize) * blockSize; base < end; base += blockSize) {
        if (!blocks.has(base)) {
          if (blocks.size >= maxBlocks)
            throw new Failure(422, '영상 정보를 읽을 수 없어요. MP4로 변환해 주세요.');
          blocks.set(base, r2.range(path, base, Math.min(base + blockSize, size)));
        }
        try {
          const bytes = await blocks.get(base);
          result.set(bytes.subarray(Math.max(0, start - base), end - base), Math.max(0, base - start));
        } catch (error) {
          readFailure = error;
          throw error;
        }
      }
      return result;
    },
  });
  const input = new media.Input({ source, formats: [media.MP4, media.QTFF, media.WEBM] });
  try {
    if (!(await input.getPrimaryVideoTrack())) return null;
    const options = { skipLiveWait: true };
    const duration = await input.getDurationFromMetadata(undefined, options);
    return duration ?? (await input.computeDuration(undefined, options));
  } catch (error) {
    if (readFailure) throw readFailure;
    if (error instanceof Failure) throw error;
    return null;
  } finally {
    input.dispose();
  }
}

function fileMatches(type, bytes) {
  const prefix = (...numbers) => numbers.every((n, i) => bytes[i] === n);
  const text = String.fromCharCode(...bytes);
  switch (extensions.get(type)) {
    case 'jpg':
      return prefix(255, 216, 255);
    case 'png':
      return prefix(137, 80, 78, 71, 13, 10, 26, 10);
    case 'gif':
      return /^(GIF87a|GIF89a)/.test(text);
    case 'webp':
      return text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP';
    case 'pdf':
      return text.startsWith('%PDF-');
    case 'txt':
      return !bytes.includes(0);
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx':
      return prefix(80, 75, 3, 4) || prefix(80, 75, 5, 6);
    case 'hwp':
    case 'doc':
    case 'xls':
    case 'ppt':
      return prefix(208, 207, 17, 224, 161, 177, 26, 225);
    default:
      return false;
  }
}

async function validateStoredObject(r2, media, session) {
  const { path, size, contentType } = session;
  const info = await r2.head(path);
  check(
    info && info.size === size && info.type === contentType,
    409,
    '업로드된 파일의 크기나 형식이 달라요. 다시 올려 주세요.',
  );
  if (contentType.startsWith('video/')) {
    const seconds = await videoDuration(media, r2, session);
    check(
      Number.isFinite(seconds) && seconds > 0,
      422,
      '영상 길이를 확인할 수 없어요. MP4로 변환해 주세요.',
    );
    check(seconds <= VIDEO_SECONDS, 422, '동영상은 10분까지 올릴 수 있어요.');
  } else {
    const bytes = await r2.range(path, 0, Math.min(32, size));
    check(fileMatches(contentType, bytes), 422, '파일 내용과 확장자가 맞지 않아요.');
  }
}

// The only deletion interface for registered objects consumes a database-owned
// work queue. Never accept deletion paths from clients or a cleanup request.
async function cleanup(admin, r2) {
  const pending = await admin('community_media_pending', {});
  const removed = [];
  for (let i = 0; i < pending.length; i += 6) {
    const batch = pending.slice(i, i + 6).filter((p) => typeof p === 'string' && privatePath.test(p));
    const done = await Promise.allSettled(batch.map((path) => r2.remove(path)));
    done.forEach((result, j) => {
      if (result.status === 'fulfilled') removed.push(batch[j]);
    });
  }
  if (removed.length) await admin('community_media_removed', { p_paths: removed });
  return reply({ removed: removed.length, pending: pending.length - removed.length });
}

async function read(body, userRpc, r2, now) {
  const { path, roomId, messageId, secretPassword, download, index } = body;
  const chat =
    typeof roomId === 'string' && uuid.test(roomId) && Number.isSafeInteger(messageId) && messageId > 0;
  const privatePost = typeof path === 'string' && privatePath.exec(path)?.[1] === 'private-post';
  check(chat ? path == null : privatePost && roomId == null && messageId == null);
  check(index === undefined || (chat && Number.isInteger(index) && index >= 0 && index < 10));
  check(
    secretPassword == null ||
      (privatePost && typeof secretPassword === 'string' && secretPassword.length <= 2048),
  );
  const grant = await userRpc('community_media_access', {
    p_room_id: roomId ?? null,
    p_message_id: messageId ?? null,
    p_path: path ?? null,
    ...(index === undefined ? {} : { p_index: index }),
    ...(secretPassword == null ? {} : { p_secret_password: secretPassword }),
  });
  const match = typeof grant?.path === 'string' && privatePath.exec(grant.path);
  const forbidden = '파일이 만료되었거나 열람할 권한이 없어요.';
  check(
    match &&
      extensions.has(grant.type) &&
      extensions.get(grant.type) === match[2] &&
      (chat ? match[1] === 'chat' : grant.path === path),
    403,
    forbidden,
  );
  const video = grant.type.startsWith('video/');
  let seconds = video && !download ? 900 : 120;
  if (chat || grant.expires_at) {
    seconds = Math.min(seconds, Math.floor((Date.parse(grant.expires_at) - now()) / 1000));
    check(seconds > 0, 403, forbidden);
  }
  const forceDownload = inlineMedia(grant.type) && !!download;
  const inlineImage = grant.type.startsWith('image/') && !download;
  return reply({ url: await r2.signRead(grant.path, seconds, forceDownload, inlineImage) });
}

export function createCommunityMedia({
  authorize,
  rpc,
  admin,
  r2,
  media,
  signingSecret,
  cleanupSecret,
  publicBaseUrl,
  now = Date.now,
  randomId = () => crypto.randomUUID(),
  onError = (_error) => {},
}) {
  const tickets = createTickets(signingSecret, now);
  return async function handle(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return reply({ message: 'POST 요청만 사용할 수 있어요.' }, 405);
    try {
      check(Number(request.headers.get('Content-Length')) <= 16384, 413, '요청 정보가 너무 커요.');
      const body = await request.json().catch(() => null);
      check(body && typeof body.action === 'string');
      if (body.action === 'cleanup') {
        check(
          cleanupSecret && request.headers.get('x-media-cleanup') === cleanupSecret,
          403,
          '정리 권한이 없어요.',
        );
        return await cleanup(admin, r2);
      }
      const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
      const actor = token && (await authorize(token));
      check(typeof actor === 'string' && uuid.test(actor), 401, '먼저 로그인해 주세요.');
      const userRpc = async (name, args) => rpc(token, name, args);
      if (body.action === 'read') return await read(body, userRpc, r2, now);
      if (body.action === 'begin') {
        checkUpload(body);
        const { scope, roomId = null, contentType, size, name } = body;
        const reserved = await userRpc('community_media_reserve', {
          p_scope: scope,
          p_room_id: roomId,
          p_size: size,
        });
        check(reserved === true, 429, '업로드 한도에 도달했어요. 잠시 후 다시 시도해 주세요.');
        const folder = scope === 'post' ? 'posts' : scope;
        const path = `${folder}/${actor}/${randomId()}.${extensions.get(contentType)}`;
        const uploadId = await r2.begin(path, contentType, name);
        const ticket = await tickets.make({
          owner: actor,
          scope,
          roomId,
          path,
          contentType,
          size,
          uploadId,
        });
        return reply({ ticket, partSize: PART_SIZE });
      }
      const session = await tickets.verify(body.ticket, actor);
      const { scope, roomId, path, contentType, size } = session;
      switch (body.action) {
        case 'parts': {
          const numbers = body.numbers;
          check(
            Array.isArray(numbers) &&
              numbers.length &&
              numbers.length <= count(session) &&
              new Set(numbers).size === numbers.length,
          );
          for (const number of numbers) partBytes(session, number);
          const ttl = Math.min(900, Math.floor((session.expires - now()) / 1000));
          check(ttl > 0, 410, '업로드 기한이 지나서 다시 올려야 해요.');
          const parts = await Promise.all(
            numbers.map(async (number) => ({
              number,
              url: await r2.signPart(session, number, ttl),
              headers: {},
            })),
          );
          return reply({ parts });
        }
        case 'status':
        case 'complete': {
          const parts = await r2.list(session);
          // After a lost completion response the upload id is gone; HEAD checks
          // the immutable object so a retry can finish without re-uploading.
          if (!parts) {
            check(await r2.head(path), 410, '업로드 정보를 찾을 수 없어요. 다시 올려 주세요.');
          }
          if (body.action === 'status') {
            return reply({
              uploaded: parts
                ? parts.map((p) => p.number)
                : Array.from({ length: count(session) }, (_, i) => i + 1),
            });
          }
          if (parts) {
            check(
              parts.length === count(session),
              409,
              '아직 전송하지 않은 부분이 있어요. 이어서 올려 주세요.',
            );
            await r2.finish(session, parts);
          }
          try {
            await validateStoredObject(r2, media, session);
          } catch (error) {
            // Only invalid, not-yet-accepted content is disposable. Do not delete
            // on transport failures, failed registration, or an aborted retry.
            if (parts && error instanceof Failure && error.status === 422) await r2.remove(path);
            throw error;
          }
          if (scope === 'post')
            return reply({ path, url: `${publicBaseUrl}/${path.slice('posts/'.length)}` });
          const recorded = await admin('community_media_register', {
            p_owner: actor,
            p_scope: scope,
            p_room_id: roomId,
            p_path: path,
            p_type: contentType,
            p_size: size,
          });
          check(recorded === true, 403, '파일을 보낼 권한을 확인해 주세요.');
          return reply({ path });
        }
        case 'abort':
          await r2.abort(session);
          return reply({ aborted: true });
        default:
          return reply({ message: '지원하지 않는 요청이에요.' }, 400);
      }
    } catch (error) {
      if (error instanceof Failure) return reply({ message: error.message }, error.status);
      if (error?.code === '42501' || error?.code === 'PGRST301')
        return reply({ message: '접근 권한을 확인해 주세요.' }, 403);
      onError(error);
      return reply({ message: '파일 저장소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.' }, 503);
    }
  };
}
