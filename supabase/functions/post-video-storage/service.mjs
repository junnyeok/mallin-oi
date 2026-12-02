const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const VIDEO_EXTENSIONS = new Map([
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['video/x-m4v', 'm4v'],
]);
const extensions = [...VIDEO_EXTENSIONS.values()].join('|');
const ownedPath = new RegExp(`^posts/(${UUID})/${UUID}\\.(?:${extensions})$`);
const validUserId = new RegExp(`^${UUID}$`);
const MAX_BYTES = 100 * 1024 * 1024;
const UPLOAD_SECONDS = 600;
const VERIFY_SECONDS = 1800;
const MAX_REMOVALS = 20;
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

function reply(body, status = 200) {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

function makePublicUrl(base, path) {
  return `${base}/${path.slice('posts/'.length)}`;
}

function pathOwner(path) {
  return typeof path === 'string' ? ownedPath.exec(path)?.[1] : null;
}

function validVideo(contentType, size) {
  return VIDEO_EXTENSIONS.has(contentType) && Number.isSafeInteger(size)
    && size > 0 && size <= MAX_BYTES;
}

function encodeBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createPostVideoStorage({
  authorize, reserveUpload, signUpload, headObject, isReferenced, deleteObject, publicBaseUrl,
  signingSecret, now = Date.now, randomId = () => crypto.randomUUID(), onError = console.error,
}) {
  const ticketSecret = crypto.subtle.importKey(
    'raw', encoder.encode(signingSecret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify'],
  );

  async function makeTicket(payload) {
    const bytes = encoder.encode(JSON.stringify(payload));
    const mac = await crypto.subtle.sign('HMAC', await ticketSecret, bytes);
    return `${encodeBase64Url(bytes)}.${encodeBase64Url(new Uint8Array(mac))}`;
  }

  async function readTicket(ticket, key) {
    if (typeof ticket !== 'string' || ticket.length > 512
      || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(ticket)) return null;

    const [body, mac] = ticket.split('.');
    try {
      const bytes = decodeBase64Url(body);
      const valid = await crypto.subtle.verify(
        'HMAC', await ticketSecret, decodeBase64Url(mac), bytes,
      );
      if (!valid) return null;

      const payload = JSON.parse(decoder.decode(bytes));
      if (payload.key !== key || payload.expiresAt <= now()
        || !validVideo(payload.contentType, payload.size)) return null;
      return payload;
    } catch {
      return null;
    }
  }

  return async function handlePostVideoStorage(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== 'POST') {
      return reply({ message: 'POST 요청만 허용합니다.' }, 405);
    }

    const jwt = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!jwt) return reply({ message: '먼저 로그인해 주세요.' }, 401);

    try {
      const owner = await authorize(jwt);
      if (typeof owner !== 'string' || !validUserId.test(owner)) {
        return reply({ message: '로그인 정보를 확인하지 못했습니다.' }, 401);
      }

      const body = await request.json().catch(() => null);
      switch (body?.action) {
        case 'begin': {
          const { contentType, size } = body;
          if (!validVideo(contentType, size)) {
            return reply({ message: '100MB 이하의 MP4, MOV, WebM 또는 M4V 동영상을 선택해 주세요.' }, 400);
          }
          if (!await reserveUpload(owner, size)) {
            return reply({ message: '한 시간에 올릴 수 있는 동영상 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.' }, 429);
          }
          const key = `posts/${owner}/${randomId()}.${VIDEO_EXTENSIONS.get(contentType)}`;
          const headers = { 'Content-Type': contentType, 'If-None-Match': '*' };
          const uploadUrl = await signUpload(key, {
            ...headers, 'Content-Length': String(size),
          }, UPLOAD_SECONDS);
          const ticket = await makeTicket({
            key, contentType, size, expiresAt: now() + VERIFY_SECONDS * 1000,
          });

          return reply({ key, uploadUrl, headers, ticket });
        }
        case 'complete': {
          const { ticket, key } = body;
          if (pathOwner(key) !== owner) {
            return reply({ message: '본인이 올린 동영상만 확인할 수 있습니다.' }, 403);
          }

          const expected = await readTicket(ticket, key);
          if (!expected) {
            return reply({ message: '업로드 확인 시간이 지났거나 요청이 올바르지 않습니다.' }, 400);
          }

          const uploaded = await headObject(key);
          if (!uploaded || uploaded.contentType !== expected.contentType
            || uploaded.size !== expected.size) {
            return reply({ message: '동영상이 온전히 올라가지 않았습니다. 다시 올려 주세요.' }, 409);
          }

          return reply({ url: makePublicUrl(publicBaseUrl, key), path: key, storage: 'r2' });
        }
        case 'remove': {
          const { paths } = body;
          if (!Array.isArray(paths) || !paths.length || paths.length > MAX_REMOVALS) {
            return reply({ message: '정리할 동영상을 올바르게 지정해 주세요.' }, 400);
          }
          if (paths.some((path) => pathOwner(path) !== owner)) {
            return reply({ message: '본인이 올린 동영상만 정리할 수 있습니다.' }, 403);
          }

          const removed = [];
          const retained = [];
          for (const path of new Set(paths)) {
            if (await isReferenced(path, makePublicUrl(publicBaseUrl, path))) {
              retained.push(path);
              continue;
            }
            await deleteObject(path);
            removed.push(path);
          }
          return reply({ removed, retained });
        }
        default:
          return reply({ message: '동영상 작업을 확인해 주세요.' }, 400);
      }
    } catch (error) {
      onError(error);
      return reply({ message: '동영상 저장소와 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 503);
    }
  };
}
