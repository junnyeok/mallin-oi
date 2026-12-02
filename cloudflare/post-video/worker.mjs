const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const MEDIA_PATH = new RegExp(`^/post-video/((${UUID})/${UUID}\\.(mp4|mov|webm|m4v))$`);
const MIME_TYPES = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
};

function uncachedResponse(status, headers = {}) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function isPublished(env, key, owner) {
  const endpoint = new URL('/rest/v1/rpc/is_public_post_video', env.SUPABASE_URL);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify({ p_key: key, p_author: owner }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Post visibility could not be checked');
  return (await response.json()) === true;
}

function resolveRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const suffix = !match[1];
  const offset = suffix ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = suffix || !match[2] ? size - 1 : Math.min(size - 1, Number(match[2]));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > end) return null;
  return { offset, length: end - offset + 1 };
}

export default {
  async fetch(request, env) {
    const match = MEDIA_PATH.exec(new URL(request.url).pathname);
    if (!match) return uncachedResponse(404);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return uncachedResponse(405, { Allow: 'GET, HEAD' });
    }

    const [, objectPath, owner, extension] = match;
    const key = `posts/${objectPath}`;
    try {
      if (!(await isPublished(env, key, owner))) return uncachedResponse(404);
      const object = await env.POST_VIDEOS.head(key);
      if (!object) return uncachedResponse(404);
      const headers = new Headers({
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, no-store',
        'Content-Length': String(object.size),
        'Content-Type': MIME_TYPES[extension],
        'Content-Security-Policy': "default-src 'none'; media-src 'self'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        ETag: object.httpEtag,
      });
      if (request.method === 'HEAD') return new Response(null, { headers });

      const rawRange = request.headers.get('Range');
      const ifRange = request.headers.get('If-Range');
      const useRange = rawRange && (!ifRange || ifRange === object.httpEtag);
      const range = useRange ? resolveRange(rawRange, object.size) : null;
      if (useRange && !range) {
        return uncachedResponse(416, { 'Content-Range': `bytes */${object.size}` });
      }

      const result = await env.POST_VIDEOS.get(key, {
        ...(range ? { range } : {}),
        onlyIf: { etagMatches: object.etag },
      });
      if (!result) return uncachedResponse(404);
      if (!('body' in result)) return uncachedResponse(503);
      if (range) {
        const { offset, length } = range;
        headers.set('Content-Length', String(length));
        headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
      }
      return new Response(result.body, { status: range ? 206 : 200, headers });
    } catch {
      return uncachedResponse(503);
    }
  },
};
