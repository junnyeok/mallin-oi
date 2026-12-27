// Served only by this preview server in place of the site's Supabase module.
// The server prepends account and people from the synthetic profile list.
import { BASIC_EMOTICON_PACK } from './store-data.js';

const mode = new URLSearchParams(location.search).get('preview');
const guest = 'preview:guest';
if (mode === 'guest') sessionStorage.setItem(guest, '1');
if (mode === 'member') sessionStorage.removeItem(guest);
sessionStorage.setItem('mallinoi:site-app-download:dismissed', '1');
const user = {
  id: account.id,
  email: 'preview@example.test',
  app_metadata: { mallinoi_auth: { kind: 'social' } },
  user_metadata: { nickname: account.nickname },
};
const claims = btoa(JSON.stringify({ sub: user.id, session_id: 'preview', aal: 'aal1' }));
const session = { user, access_token: 'test.' + claims + '.test', refresh_token: 'preview-only' };
const observers = new Set();
export const SUPABASE_AUTH_STORAGE_KEY = 'preview:auth';
export const readStoredAuthSession = () => (sessionStorage.getItem(guest) ? null : session);
export const clearStoredAuthSession = () => sessionStorage.setItem(guest, '1');
export const checkPasswordWithoutReplacingSession = async () => false;
const auth = {
  getSession: async () => ({ data: { session: readStoredAuthSession() } }),
  getUser: async () => ({ data: { user: readStoredAuthSession()?.user || null } }),
  onAuthStateChange(callback) {
    observers.add(callback);
    return { data: { subscription: { unsubscribe: () => observers.delete(callback) } } };
  },
  async signOut() {
    clearStoredAuthSession();
    for (const callback of observers) callback('SIGNED_OUT', null);
    return { error: null };
  },
};

async function request(name, args = {}) {
  if (!readStoredAuthSession()) return { error: { message: 'Sign-in required', code: '42501' } };
  const result = await fetch('/preview-rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args }),
  });
  return result.json();
}

const posts = ['오늘의 산책길에서 만난 것들', '작은 화분에 새잎이 났어', '우리 동네 작은 빵집'].map(
  (title, i) => ({
    title,
    id: i + 1,
    author_id: people[i].id,
    author_nickname: people[i].nickname,
    category: 'general',
    created_at: new Date(Date.now() - (i + 1) * 3600000).toISOString(),
    views: 32 - i,
    total_reactions_count: 6 - i,
    is_private: false,
    media_items: i ? [] : [{ type: 'image', url: '/images/home-village-welcome.webp' }],
  }),
);
const tables = {
  pickle_ledger: [
    {
      user_id: user.id,
      reason_code: 'attendance',
      awarded_on: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
    },
  ],
  profiles: [account],
  public_profiles: people,
  posts,
  posts_public_list: posts,
  user_emoticons: BASIC_EMOTICON_PACK.map((item) => ({
    item_id: 'emo-basic-01',
    user_id: user.id,
    is_equipped: true,
    display_order: item.displayOrder,
    image_path: item.imagePath,
    emoticon_code: item.code,
    emoticon_label: item.label,
  })),
};

function from(name) {
  const args = {};
  let single = false;
  let rows = tables[name] || [];
  const builder = {
    select() {
      return this;
    },
    order() {
      return this;
    },
    abortSignal() {
      return this;
    },
    eq(key, value) {
      if (key === 'is_read' || key === 'blocked_id') args[key] = value;
      rows = rows.filter((item) => item[key] === value);
      return this;
    },
    neq(key, value) {
      if (key === 'notification_type') args.exclude_notification_type = value;
      rows = rows.filter((item) => item[key] !== value);
      return this;
    },
    in(key, values) {
      if (key === 'id') args.ids = values;
      rows = rows.filter((item) => values.includes(item[key]));
      return this;
    },
    insert(item) {
      args.block = item.blocked_id;
      return this;
    },
    delete() {
      args.unblock = true;
      return this;
    },
    update(item) {
      args.markRead = item.is_read;
      return this;
    },
    range(a, b) {
      rows = rows.slice(a, b + 1);
      return this;
    },
    limit(n) {
      rows = rows.slice(0, n);
      return this;
    },
    maybeSingle() {
      single = true;
      return this;
    },
    single() {
      return this.maybeSingle();
    },
    then(resolve, reject) {
      if (['user_notifications', 'community_member_blocks'].includes(name)) {
        return request(name, args).then(resolve, reject);
      }
      resolve({ data: single ? rows[0] || null : rows, error: null, count: rows.length });
    },
  };
  return builder;
}

async function rpc(name, args) {
  if (name.startsWith('chat_') || name === 'get_my_notifications_current')
    return request(name, args);
  if (name === 'report_community_content') return { error: { message: 'Local preview only' } };
  const samples = {
    get_site_stats: [{ member_count: people.length, today_visit_count: 4 }],
    get_my_role: [{ is_admin: account.id === people[0].id }],
    get_post_comment_counts: posts.map((p) => ({ post_id: p.id, comment_count: 2 })),
    get_career_monthly_best: posts.map((p, i) => ({
      ...p,
      post_id: p.id,
      post_title: p.title,
      likes_count: 6 - i,
      fresh_count: 1,
      comment_count: 2,
      score: 41 - i * 2,
      rank_no: i + 1,
    })),
  };
  return { data: samples[name] || [], error: null };
}

// Poll this account's notification stream in place of Supabase Realtime.
function channel() {
  const subscriptions = [];
  let timer, seen;
  async function poll() {
    try {
      const { data, error } = await request('user_notifications');
      if (error || !timer) return;
      const next = new Map(data.map((item) => [item.id, item.is_read]));
      for (const item of seen ? data : []) {
        if (seen.get(item.id) === item.is_read) continue;
        const eventType = seen.has(item.id) ? 'UPDATE' : 'INSERT';
        for (const { filter, callback } of subscriptions) {
          if (filter.event === '*' || filter.event === eventType) {
            callback({ eventType, new: item, old: {}, table: 'user_notifications' });
          }
        }
      }
      seen = next;
    } catch {
      /* The demo server may be restarting. */
    }
  }
  return {
    on(event, filter, callback) {
      if (filter.table === 'user_notifications') subscriptions.push({ filter, callback });
      return this;
    },
    subscribe(callback) {
      if (subscriptions.length) {
        timer = setInterval(poll, 1000);
        void poll();
      }
      callback?.('SUBSCRIBED');
      return this;
    },
    unsubscribe() {
      clearInterval(timer);
      timer = null;
    },
  };
}

const functions = {
  async invoke(name, { body, signal }) {
    if (name !== 'community-media' || !readStoredAuthSession()) {
      return {
        error: { message: 'Sign-in required', context: new Response(null, { status: 401 }) },
      };
    }
    const response = await fetch('/preview-media/invoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) return { error: { context: response } };
    return { data: await response.json(), error: null };
  },
};

export const supabase = {
  auth,
  from,
  rpc,
  functions,
  channel,
  removeChannel: async (c) => c.unsubscribe(),
};
