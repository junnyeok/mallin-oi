const BATCH_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ROW_ID = /^[1-9]\d{0,18}$/;
const COMMENT_TYPES = ['post_comment', 'post_participant_comment'];
const OPENED_PUSH_COMMENT = 'mallinoiOpenedPushComment';

export async function openPostPush({ supabase, auth }, browser = window) {
  const source = new URL(browser.location.href);
  const batches = source.searchParams.getAll('pushBatch');
  if (!source.pathname.endsWith('/post.html') || !ROW_ID.test(source.searchParams.get('id')) ||
      batches.length !== 1 || !BATCH_ID.test(batches[0])) return false;

  const user = await auth.getCurrentUser();
  if (browser.location.href !== source.href) return false;
  if (!user) {
    if (auth.getAuthStatus() !== 'anonymous') return false;
    auth.saveRedirect(`${source.pathname}${source.search}${source.hash}`);
    browser.location.replace(auth.loginHref());
    return true;
  }

  const controller = new AbortController();
  const timeout = browser.setTimeout(() => controller.abort(), 5000);
  let receipt;
  try {
    const { data, error } = await supabase
      .rpc('open_mallinoi_post_push', { p_batch_id: batches[0] })
      .abortSignal(controller.signal);
    if (error) throw error;
    receipt = data;
  } finally {
    browser.clearTimeout(timeout);
  }

  if (browser.location.href !== source.href) return false;
  source.searchParams.delete('pushBatch');
  const isComment = receipt?.kind === 'comment';
  const postId = String(receipt?.post_id ?? '');
  if (ROW_ID.test(postId)) {
    if (receipt.kind === 'like' || receipt.kind === 'dislike') {
      const target = new URL('post-reaction-members.html', source);
      target.search = new URLSearchParams({ id: postId, type: receipt.kind });
      browser.location.replace(target.href);
      return true;
    }
    if (isComment) {
      source.searchParams.set('id', postId);
      source.searchParams.delete('comment');
      if (ROW_ID.test(receipt.comment_id)) source.searchParams.set('comment', receipt.comment_id);
      else source.hash = 'comments';
    }
  }

  browser.history.replaceState({
    ...browser.history.state,
    [OPENED_PUSH_COMMENT]: source.searchParams.get('comment'),
  }, '', source.href);
  return false;
}

export async function acknowledgeOpenedComment({ supabase, getCurrentUser, postId, commentId }, browser = window) {
  const url = new URL(browser.location.href);
  if (url.searchParams.get('comment') !== String(commentId) ||
      url.searchParams.get('id') !== String(postId) ||
      url.searchParams.has('pushBatch') ||
      browser.history.state?.[OPENED_PUSH_COMMENT] === String(commentId)) return [];

  const user = await getCurrentUser();
  if (!user || browser.location.href !== url.href) return [];

  const { data, error } = await supabase.from('user_notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_user_id', user.id)
    .eq('post_id', postId)
    .eq('comment_id', commentId)
    .eq('is_read', false)
    .in('notification_type', COMMENT_TYPES)
    .select('id');
  if (error) throw error;
  return (data || []).map(({ id }) => String(id));
}
