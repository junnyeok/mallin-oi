import { supabase } from './supabase-client.js';
import { getBlockedMemberIds } from './community-safety.js?v=20261227-04';

export const postBookmarksChanged = 'mallin:post-bookmarks-changed';

function postId(value) {
  const id = String(value ?? '');
  if (!/^[1-9]\d*$/.test(id)) throw new Error('Invalid post ID');
  return id;
}

function postUrl(id) {
  const url = new URL('../../../post.html', import.meta.url);
  url.searchParams.set('id', id);
  return url.href;
}

function changed(userId) {
  document.dispatchEvent(new CustomEvent(postBookmarksChanged, { detail: { userId } }));
}

export async function isPostBookmarked(userId, id) {
  const { data, error } = await supabase.from('post_bookmarks').select('post_id')
    .eq('user_id', userId).eq('post_id', postId(id)).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function savePostBookmark(userId, id) {
  const { error } = await supabase.from('post_bookmarks').upsert(
    { user_id: userId, post_id: postId(id) },
    { onConflict: 'user_id,post_id', ignoreDuplicates: true },
  );
  if (error) throw error;
  changed(userId);
}

export async function removePostBookmark(userId, id) {
  const { error } = await supabase.from('post_bookmarks').delete()
    .eq('user_id', userId).eq('post_id', postId(id));
  if (error) throw error;
  changed(userId);
}

export async function loadPostBookmarks(userId) {
  const bookmarks = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('post_bookmarks')
      .select('post_id,saved_at').eq('user_id', userId)
      .order('saved_at', { ascending: false }).order('post_id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    bookmarks.push(...data);
    if (data.length < pageSize) break;
  }
  if (!bookmarks.length) return [];

  const blocked = await getBlockedMemberIds();
  const posts = new Map();
  for (let offset = 0; offset < bookmarks.length; offset += pageSize) {
    const ids = bookmarks.slice(offset, offset + pageSize).map(({ post_id }) => post_id);
    const { data, error } = await supabase.from('posts_public_list')
      .select('id,title,author_id,is_private').in('id', ids);
    if (error) throw error;
    for (const post of data) {
      if (!post.is_private && !blocked.has(post.author_id)) posts.set(String(post.id), post);
    }
  }

  return bookmarks.map(({ post_id, saved_at }) => {
    const id = String(post_id);
    const post = posts.get(id);
    return {
      id,
      savedAt: saved_at,
      title: post?.title || '현재 볼 수 없는 게시글',
      url: post ? postUrl(id) : '',
    };
  });
}
