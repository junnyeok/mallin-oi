const APP_ID = 'com.mallinoi.site';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const UTF8 = new TextEncoder();
const OUTCOMES = new Set(['sent', 'retry', 'invalid', 'drop']);
const POST_PATH = /^\/post\.html\?id=[1-9]\d{0,18}(?:&comment=[1-9]\d{0,18})?$/;
const SAFE_PATH = /^\/(?:(?:suggestion|qna)\.html\?thread=[1-9]\d{0,18}|store-item\.html\?id=(?:[A-Za-z0-9_-]{1,100}|bgm-cucumbergirl%26grilledegg-01)|(?:store|notifications)\.html)$/;
// Installed apps accept the notifications page and preserve its query string.
const CHAT_PATH = /^\/notifications\.html\?chatRoom=[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const GROUP_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const BATCH_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const TTL_SECONDS = 300;

function base64url(value) {
  const bytes = value instanceof Uint8Array ? value : UTF8.encode(value);
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function readPrivateKey(pem) {
  const encoded = String(pem || '').replaceAll('\\n', '\n')
    .replace('-----BEGIN PRIVATE KEY-----', '').replace('-----END PRIVATE KEY-----', '').replace(/\s+/g, '');
  if (!encoded) throw new Error('PUSH_KEY_MISSING');
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}

async function signedJWT(pem, keyAlgorithm, signatureAlgorithm, header, claims) {
  const key = await crypto.subtle.importKey('pkcs8', readPrivateKey(pem), keyAlgorithm, false, ['sign']);
  const input = base64url(JSON.stringify(header)) + '.' + base64url(JSON.stringify(claims));
  const signature = new Uint8Array(await crypto.subtle.sign(signatureAlgorithm, key, UTF8.encode(input)));
  return input + '.' + base64url(signature);
}

function cachedCredential(getCredential, now) {
  let current;
  let pending;
  return async () => {
    if (current && current.expires > now()) return current.value;
    pending ||= getCredential().then(result => {
      current = result;
      return result.value;
    }).finally(() => { pending = null; });
    return pending;
  };
}

async function jsonResponse(response) {
  try { return await response.json(); } catch { return {}; }
}

function pushPath(path, batchId) {
  if (typeof path !== 'string') return '/notifications.html';
  if (POST_PATH.test(path)) {
    // Installed apps preserve the query string on this allowlisted page.
    return BATCH_ID.test(batchId) ? `${path}&pushBatch=${batchId}` : path;
  }
  return SAFE_PATH.test(path) || CHAT_PATH.test(path) ? path : '/notifications.html';
}

function dataFor(row) {
  const group = typeof row.group_id === 'string' ? row.group_id : '';
  return {
    title: typeof row.title === 'string' ? row.title.trim().slice(0, 85) : '',
    body: typeof row.body === 'string' ? row.body.trim().slice(0, 240) : '',
    path: pushPath(row.path, group),
    group_id: GROUP_ID.test(group) ? group : String(row.delivery_id || ''),
  };
}

export function createPushSender({ env, fetch: request = fetch, now = Date.now }) {
  const apns = env('MALLINOI_APNS_TEAM_ID') && env('MALLINOI_APNS_KEY_ID') && env('MALLINOI_APNS_PRIVATE_KEY');
  const fcm = env('MALLINOI_FCM_PROJECT_ID') && env('MALLINOI_FCM_CLIENT_EMAIL') && env('MALLINOI_FCM_PRIVATE_KEY');
  const googleProject = env('MALLINOI_FCM_PROJECT_ID');
  const fetchWithTimeout = (url, options) => request(url, { ...options, signal: AbortSignal.timeout(8_000) });

  const appleToken = cachedCredential(async () => {
    const issued = now();
    const keyAlgorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const value = await signedJWT(env('MALLINOI_APNS_PRIVATE_KEY'), keyAlgorithm, {
      name: 'ECDSA', hash: 'SHA-256',
    }, { alg: 'ES256', kid: env('MALLINOI_APNS_KEY_ID') }, {
      iss: env('MALLINOI_APNS_TEAM_ID'), iat: Math.floor(issued / 1000),
    });
    return { value, expires: issued + 45 * 60_000 };
  }, now);

  const googleToken = cachedCredential(async () => {
    const issued = Math.floor(now() / 1000);
    const keyAlgorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const assertion = await signedJWT(env('MALLINOI_FCM_PRIVATE_KEY'), keyAlgorithm, keyAlgorithm, {
      alg: 'RS256', typ: 'JWT',
    }, {
      iss: env('MALLINOI_FCM_CLIENT_EMAIL'),
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: GOOGLE_TOKEN_URL, iat: issued, exp: issued + 3600,
    });
    const response = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    const value = await jsonResponse(response);
    if (!response.ok || typeof value.access_token !== 'string') throw new Error('PUSH_GOOGLE_AUTH_FAILED');
    const ttl = Math.max(0, Math.min(3000, Number(value.expires_in) - 60 || 0));
    return { value: value.access_token, expires: now() + ttl * 1000 };
  }, now);

  return async row => {
    const data = dataFor(row);
    if (!data.title || !data.body || !GROUP_ID.test(data.group_id)) return 'drop';
    if (row.platform === 'ios') {
      if (!apns) return 'retry';
      if (!/^(?:[0-9a-f]{2}){16,256}$/i.test(row.token)) return 'invalid';
      if (!['sandbox', 'production'].includes(row.environment)) return 'drop';
      const host = row.environment === 'sandbox' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
      const response = await fetchWithTimeout('https://' + host + '/3/device/' + row.token, {
        method: 'POST',
        headers: {
          Authorization: 'bearer ' + await appleToken(),
          'Content-Type': 'application/json',
          'apns-topic': APP_ID,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(Math.floor(now() / 1000) + TTL_SECONDS),
          'apns-collapse-id': data.group_id,
          'apns-id': row.delivery_id,
        },
        body: JSON.stringify({
          aps: { alert: { title: data.title, body: data.body }, sound: 'default' },
          path: data.path,
          group_id: data.group_id,
        }),
      });
      if (response.ok) return 'sent';
      const result = await jsonResponse(response);
      if (response.status === 410 && ['Unregistered', 'ExpiredToken'].includes(result.reason)) return 'invalid';
      if (response.status === 413) return 'drop';
      return 'retry';
    }

    if (row.platform === 'android') {
      if (!fcm || !/^[a-z0-9-]{3,63}$/.test(googleProject)) return 'retry';
      if (!/^[A-Za-z0-9_.:=\-]{20,1024}$/.test(row.token)) return 'invalid';
      const response = await fetchWithTimeout('https://fcm.googleapis.com/v1/projects/' + googleProject + '/messages:send', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + await googleToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { token: row.token, data, android: { priority: 'HIGH', ttl: TTL_SECONDS + 's' } },
        }),
      });
      if (response.ok) return 'sent';
      const result = await jsonResponse(response);
      if (response.status === 404 && Array.isArray(result.error?.details) &&
          result.error.details.some(detail => detail?.errorCode === 'UNREGISTERED')) return 'invalid';
      return 'retry';
    }
    return 'drop';
  };
}

export async function runPushBatch(rpc, send) {
  const rows = await rpc('claim_mallinoi_push_deliveries', { p_limit: 40 });
  if (!Array.isArray(rows)) throw new Error('PUSH_INVALID_QUEUE_RESULT');
  const counts = { sent: 0, retry: 0, invalid: 0, drop: 0, unconfirmed: 0 };
  // Bound concurrent network requests and isolate an error to its delivery.
  for (let offset = 0; offset < rows.length; offset += 10) {
    await Promise.all(rows.slice(offset, offset + 10).map(async row => {
      let outcome = 'retry';
      try {
        const result = await send(row);
        if (OUTCOMES.has(result)) outcome = result;
      } catch {
        // The queue can retry temporary credential, network or provider errors.
      }
      try {
        const complete = await rpc('finish_mallinoi_push_delivery', {
          p_delivery_id: row.delivery_id, p_lease_id: row.lease_id, p_outcome: outcome,
        });
        counts[complete === true ? outcome : 'unconfirmed'] += 1;
      } catch {
        counts.unconfirmed += 1;
      }
    }));
  }
  return counts;
}
