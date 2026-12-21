import { supabase } from './supabase-client.js';
import { getBlockedMemberIds } from './community-safety.js';

export const ALLOWED_CATEGORIES = new Set(['general', 'study', 'work', 'event', 'career']);

const LATEST_FIELDS = 'id, title, category, views, total_reactions_count, author_id, author_nickname, created_at, is_private';
const SUMMARY_FIELDS = `${LATEST_FIELDS}, excerpt, tags, pinned, likes_count, dislikes_count, updated_at`;
const pendingSummaries = new WeakMap();
const pendingCommentCounts = new WeakMap();

function normalizeCategory(category) {
  const value = String(category || '')
    .trim()
    .toLowerCase();

  return ALLOWED_CATEGORIES.has(value) ? value : 'general';
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [
      ...new Set(tags.map((t) => String(t || '').trim()).filter(Boolean)),
    ];
  }

  if (typeof tags === 'string') {
    return [
      ...new Set(
        tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
  }

  return [];
}

function normalizeMediaItems(items) {
  let source = items;

  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch {
      source = [];
    }
  }

  if (!Array.isArray(source)) return [];

  return source
    .map((item) => {
      if (!item || typeof item !== 'object') return null;

      return {
        id: String(item.id || '').trim(),
        type: String(item.type || '').trim(),
        embedKind: String(item.embedKind || '').trim(),
        title: String(item.title || '').trim(),
        url: String(item.url || '').trim(),
        originalUrl: String(item.originalUrl || '').trim(),
        path: String(item.path || '').trim(),
        fileName: String(item.fileName || '').trim(),
        mimeType: String(item.mimeType || '').trim(),
        size: Number(item.size || 0),
      };
    })
    .filter(
      (item) =>
        item && item.type && (item.url || item.path || item.originalUrl),
    );
}

function formatDateOnly(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function createCommentCountMap(rows = []) {
  const map = new Map();

  rows.forEach((row) => {
    const postId = Number(row?.post_id || 0);
    const count = Number(row?.comment_count || 0);

    if (!Number.isFinite(postId) || postId <= 0) return;
    map.set(postId, Number.isFinite(count) ? count : 0);
  });

  return map;
}

async function loadCommentCountMap(postIds = []) {
  const safeIds = [
    ...new Set(
      postIds
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  if (!safeIds.length) return new Map();

  const { data, error } = await supabase.rpc('get_post_comment_counts', {
    p_post_ids: safeIds,
  });

  if (error) throw error;

  return createCommentCountMap(data || []);
}

export function mapPostRow(row, commentCount = 0) {
  const mediaItems = normalizeMediaItems(row?.media_items);
  const isPrivate = !!row?.is_private;
  const isUnlocked = isPrivate ? row?.is_unlocked === true : true;
  const safeBody = isUnlocked ? String(row?.body || '') : '';

  return {
    id: row.id,
    title: String(row?.title || ''),
    excerpt: String(row?.excerpt || ''),
    body: safeBody,
    category: normalizeCategory(row?.category),
    date: formatDateOnly(row?.created_at),
    createdAt: row?.created_at,
    updatedAt: row?.updated_at,
    views: Number(row?.views || 0),
    likesCount: Number(row?.likes_count || 0),
    dislikesCount: Number(row?.dislikes_count || 0),
    totalReactionsCount: Number(row?.total_reactions_count || 0),
    commentCount: commentCount === null ? null : Number(commentCount || 0),
    pinned: !!row?.pinned,
    tags: normalizeTags(row?.tags),
    mediaItems,
    hasAttachments: mediaItems.length > 0,
    authorId: row?.author_id || '',
    authorNickname: String(row?.author_nickname || '익명'),
    isPrivate,
    isUnlocked,
    url: `./post.html?id=${encodeURIComponent(row.id)}`,
  };
}

export function formatMMDD(dateStr) {
  const d = new Date(dateStr);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

export function getIdNum(id) {
  return Number(id || 0);
}

export function sortByDateDesc(posts) {
  return [...posts].sort((a, b) => {
    const bt = new Date(b.createdAt || b.date || 0).getTime();
    const at = new Date(a.createdAt || a.date || 0).getTime();
    if (bt !== at) return bt - at;

    const bn = getIdNum(b.id);
    const an = getIdNum(a.id);
    if (bn !== an) return bn - an;

    return String(b.title || '').localeCompare(String(a.title || ''), 'ko');
  });
}

async function readVisibleRows(query, blockedRequest = getBlockedMemberIds()) {
  const [{ data, error }, blocked] = await Promise.all([query, blockedRequest]);
  if (error) throw error;
  const rows = data || [];
  return { rows: rows.filter((row) => !blocked.has(row.author_id)), total: rows.length };
}

function mapPostSummary(row) {
  return mapPostRow(row, null);
}

export async function fillPostCommentCounts(posts) {
  const requests = new Set();
  const missing = [];
  for (const post of posts) {
    if (post.commentCount !== null) continue;
    const pending = pendingCommentCounts.get(post);
    if (pending) requests.add(pending);
    else missing.push(post);
  }

  if (missing.length) {
    const request = loadCommentCountMap(missing.map(({ id }) => id))
      .then((counts) => {
        missing.forEach((post) => { post.commentCount = counts.get(Number(post.id)) ?? 0; });
      })
      .finally(() => missing.forEach((post) => pendingCommentCounts.delete(post)));
    missing.forEach((post) => pendingCommentCounts.set(post, request));
    requests.add(request);
  }
  await Promise.all(requests);
}

export async function loadPosts({ includeMedia = true, includeCommentCounts = true } = {}) {
  const { rows } = await readVisibleRows(
    supabase.from('posts_public_list')
      .select(includeMedia ? `${SUMMARY_FIELDS}, media_items` : SUMMARY_FIELDS)
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  );
  const posts = rows.map(mapPostSummary);
  if (includeCommentCounts) await fillPostCommentCounts(posts);
  return posts;
}

export function loadPostSummaries(view) {
  const load = () => loadPosts({ includeMedia: false, includeCommentCounts: false });
  if (!view) return load();

  // The two navigation widgets on the same detail page can share their first request.
  if (!pendingSummaries.has(view)) {
    const request = load().finally(() => pendingSummaries.delete(view));
    pendingSummaries.set(view, request);
  }
  return pendingSummaries.get(view);
}

export async function loadLatestPosts({ category } = {}) {
  const limit = 12;
  const blockedRequest = getBlockedMemberIds();
  const visible = [];

  // Read farther only when a blocked author left a gap in the visible window.
  for (let offset = 0; visible.length < limit; offset += limit) {
    let query = supabase.from('posts_public_list').select(LATEST_FIELDS);
    if (category) query = query.eq('category', category);
    const { rows, total } = await readVisibleRows(
      query.order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1),
      blockedRequest,
    );
    visible.push(...rows);
    if (total < limit) break;
  }
  return visible.slice(0, limit).map(mapPostSummary);
}

export async function loadCareerMonthlyBest(awardMonth, limit = 5) {
  const { rows: visiblePosts } = await readVisibleRows(
    supabase.rpc('get_career_monthly_best', {
      p_award_month: awardMonth,
      p_limit: Math.max(0, Math.min(Number(limit) || 5, 100)),
    }),
  );
  return visiblePosts.map((row) => {
    const post = mapPostRow(
      {
        id: row.post_id,
        title: row.post_title,
        excerpt: '',
        body: '',
        category: row.category || 'general',
        created_at: row.created_at,
        views: row.views,
        likes_count: row.likes_count,
        dislikes_count: row.fresh_count,
        total_reactions_count:
          Number(row.likes_count || 0) + Number(row.fresh_count || 0),
        media_items: row.media_items,
        author_id: row.author_id,
        author_nickname: row.author_nickname,
        is_private: false,
        is_unlocked: true,
      },
      Number(row.comment_count || 0),
    );

    return {
      ...post,
      rankNo: Number(row.rank_no || 0),
      bestViews: Number(row.views || 0),
      bestLikesCount: Number(row.likes_count || 0),
      bestFreshCount: Number(row.fresh_count || 0),
      bestCommentCount: Number(row.comment_count || 0),
      bestScore: Number(row.score || 0),
    };
  });
}

export async function loadPostById(id, secretPassword = null, { includeCommentCount = true } = {}) {
  const safeId = Number(id);
  if (!Number.isFinite(safeId)) return null;

  const [{ data, error }, blocked] = await Promise.all([
    supabase.rpc('get_post_detail', {
      p_post_id: safeId,
      p_secret_password: secretPassword || null,
    }),
    getBlockedMemberIds(),
  ]);

  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || blocked.has(row.author_id)) return null;
  if (!includeCommentCount) return mapPostRow(row);

  const commentCountMap = await loadCommentCountMap([safeId]);
  return mapPostRow(row, commentCountMap.get(safeId) || 0);
}

export async function loadEditablePostById(id) {
  const safeId = Number(id);
  if (!Number.isFinite(safeId)) return null;

  let row = null;
  try {
    const { data, error } = await supabase.rpc('get_post_for_edit', {
      p_post_id: safeId,
    });

    if (error) throw error;
    row = Array.isArray(data) ? data[0] : data;
  } catch (rpcError) {
    console.warn(
      '[posts-repo] get_post_for_edit rpc failed, fallback 사용:',
      rpcError,
    );

    const { data: fallbackData, error: fallbackError } = await supabase
      .from('posts')
      .select(
        'id, title, excerpt, body, category, tags, pinned, media_items, author_id, author_nickname, is_private',
      )
      .eq('id', safeId)
      .maybeSingle();

    if (fallbackError) {
      throw fallbackError;
    }

    row = fallbackData || null;
  }

  if (!row) return null;

  return {
    ...row,
    tags: normalizeTags(row.tags),
    media_items: normalizeMediaItems(row.media_items),
    is_private: !!row.is_private,
  };
}

export async function loadPostsByAuthorId(authorId) {
  if (!authorId) return [];

  const { rows } = await readVisibleRows(
    supabase.from('posts_public_list').select(`${SUMMARY_FIELDS}, media_items`)
      .eq('author_id', authorId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  );
  const commentCountMap = await loadCommentCountMap(rows.map((row) => row.id));

  return rows.map((row) =>
    mapPostRow(
      {
        ...row,
        body: '',
        is_unlocked: true,
      },
      commentCountMap.get(Number(row.id)) || 0,
    ),
  );
}
