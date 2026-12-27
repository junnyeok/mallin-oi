import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { AwsClient } from 'npm:aws4fetch@1.0.20';
import { CustomSource, Input, MP4, QTFF, WEBM } from 'npm:mediabunny@1.66.8';
import { createCommunityMedia, createR2 } from './service.mjs';

const account = Deno.env.get('R2_ACCOUNT_ID') ?? '';
const bucket = Deno.env.get('R2_BUCKET') ?? '';
const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID') ?? '';
const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY') ?? '';
const publicBaseUrl = Deno.env.get('R2_PUBLIC_BASE_URL')?.replace(/\/$/, '') ?? '';
const url = Deno.env.get('SUPABASE_URL') ?? '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const adminKey =
  Deno.env.get('MALLINOI_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const cleanupSecret = Deno.env.get('MEDIA_CLEANUP_SECRET') ?? '';

if (
  !/^[0-9a-f]{32}$/.test(account) ||
  !/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket) ||
  !/^https:\/\/[a-z0-9.-]+\/post-video$/.test(publicBaseUrl) ||
  !accessKeyId ||
  !secretAccessKey ||
  !url ||
  !anonKey ||
  !adminKey
) {
  throw new Error('Community media configuration is incomplete');
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const auth = createClient(url, anonKey, options);
const service = createClient(url, adminKey, options);
const client = new AwsClient({
  accessKeyId,
  secretAccessKey,
  region: 'auto',
  service: 's3',
  retries: 1,
});

async function invoke(db: typeof service, name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

Deno.serve(
  createCommunityMedia({
    r2: createR2(client, `https://${account}.r2.cloudflarestorage.com/${bucket}`),
    media: { CustomSource, Input, MP4, QTFF, WEBM },
    publicBaseUrl,
    cleanupSecret,
    signingSecret: `community-media:v1:${secretAccessKey}`,
    authorize: async (token: string) => {
      const { data, error } = await auth.auth.getUser(token);
      return error || data.user?.is_anonymous ? null : data.user?.id;
    },
    rpc: async (token: string, name: string, args: Record<string, unknown>) => {
      const currentUser = createClient(url, anonKey, {
        ...options,
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
      return invoke(currentUser, name, args);
    },
    admin: (name: string, args: Record<string, unknown>) => invoke(service, name, args),
    // Never log request bodies, signed URLs, room IDs or raw upstream errors.
    onError: (error: { code?: string; message?: string }) => {
      const detail =
        /^(R2 (GET|POST|DELETE|HEAD) [0-9]{3}|ListParts|CompleteMultipartUpload|R2 range|Multipart id|Part metadata)$/.test(
          error?.message || '',
        )
          ? error.message
          : /^(PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(error?.code || '')
            ? error.code
            : 'unknown';
      console.error('Community media operation failed', detail);
    },
  }),
);
