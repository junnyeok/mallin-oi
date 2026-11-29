import { createPushSender, runPushBatch } from './service.mjs';

const env = (name: string) => Deno.env.get(name) || '';
const projectUrl = env('SUPABASE_URL');
const serviceRole = env('SUPABASE_SERVICE_ROLE_KEY');
const workerSecret = env('MALLINOI_SITE_PUSH_WORKER_SECRET');
const encoder = new TextEncoder();
const send = createPushSender({ env });

async function workerAuthorized(provided: string | null) {
  if (!provided || workerSecret.length < 32 || provided.length > 256) return false;
  const hashes = await Promise.all([workerSecret, provided].map(value =>
    crypto.subtle.digest('SHA-256', encoder.encode(value))));
  const [expected, supplied] = hashes.map(hash => new Uint8Array(hash));
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ supplied[index];
  }
  return difference === 0;
}

async function rpc(name: string, parameters: Record<string, unknown>) {
  const response = await fetch(projectUrl + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: {
      apikey: serviceRole,
      Authorization: 'Bearer ' + serviceRole,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(parameters),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error('PUSH_QUEUE_RPC_FAILED');
  return response.json();
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (!await workerAuthorized(request.headers.get('x-mallinoi-push-secret'))) {
    return new Response(null, { status: 401 });
  }
  if (!projectUrl || !serviceRole) return new Response(null, { status: 503 });

  try {
    return Response.json(await runPushBatch(rpc, send), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'push_queue_unavailable' }, { status: 503 });
  }
});
