import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { AwsClient } from 'npm:aws4fetch@1.0.20';
import { createPostVideoStorage } from './service.mjs';

const accountId = Deno.env.get('R2_ACCOUNT_ID') ?? '';
const bucket = Deno.env.get('R2_BUCKET') ?? '';
const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID') ?? '';
const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY') ?? '';
const publicBaseUrl = Deno.env.get('R2_PUBLIC_BASE_URL')?.replace(/\/$/, '') ?? '';
const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const adminKey = Deno.env.get('MALLINOI_SERVICE_ROLE_KEY')
  ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

if (!/^[0-9a-f]{32}$/.test(accountId) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)
  || !/^https:\/\/[a-z0-9.-]+\/post-video$/.test(publicBaseUrl)
  || !accessKeyId || !secretAccessKey || !supabaseUrl || !anonKey || !adminKey) {
  throw new Error('Post video storage configuration is incomplete');
}

const supabaseOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const auth = createClient(supabaseUrl, anonKey, supabaseOptions);
const db = createClient(supabaseUrl, adminKey, supabaseOptions);
const r2 = new AwsClient({ accessKeyId, secretAccessKey, region: 'auto', service: 's3', retries: 1 });

function objectUrl(path: string) {
  return `https://${accountId}.r2.cloudflarestorage.com/${bucket}/${path}`;
}

Deno.serve(createPostVideoStorage({
  publicBaseUrl,
  signingSecret: `post-video-ticket:${secretAccessKey}`,
  onError: () => console.error('Post video storage operation failed'),
  authorize: async (jwt: string) => {
    const { data, error } = await auth.auth.getUser(jwt);
    if (error || data.user?.is_anonymous) return null;
    return data.user?.id;
  },
  reserveUpload: async (owner: string, size: number) => {
    const { data, error } = await db.rpc('reserve_post_video_upload', {
      p_owner: owner, p_bytes: size,
    });
    if (error) throw new Error('Upload authorization failed');
    return data === true;
  },
  signUpload: async (path: string, headers: Record<string, string>, seconds: number) => {
    const url = `${objectUrl(path)}?X-Amz-Expires=${seconds}`;
    const request = await r2.sign(url, {
      method: 'PUT', headers, aws: { signQuery: true, allHeaders: true },
    });
    return request.url;
  },
  headObject: async (path: string) => {
    const response = await r2.fetch(objectUrl(path), { method: 'HEAD' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Object verification failed');
    return {
      size: Number(response.headers.get('content-length')),
      contentType: response.headers.get('content-type'),
    };
  },
  isReferenced: async (path: string, url: string) => {
    const { data, error } = await db.rpc('post_video_is_referenced', {
      p_path: path, p_url: url,
    });
    if (error) throw new Error('Post attachment reference lookup failed');
    return data !== false;
  },
  deleteObject: async (path: string) => {
    const response = await r2.fetch(objectUrl(path), { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      await response.body?.cancel();
      throw new Error('Object removal failed');
    }
  },
}));
