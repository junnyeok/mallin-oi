let unlockedPost = null;

// Keep the password in this document only, so PJAX can open and return from the list.
export function rememberReactionPostSecret(postId, password) {
  unlockedPost = password ? { postId: String(postId), password } : null;
}

export function getReactionPostSecret(postId) {
  return unlockedPost?.postId === String(postId) ? unlockedPost.password : null;
}

window.addEventListener('mallin:before-pjax-swap', ({ detail }) => {
  if (!unlockedPost || !detail?.to) return;

  const target = new URL(detail.to, window.location.href);
  const isPostPage = /\/(?:post|post-reaction-members)\.html$/.test(target.pathname);
  if (!isPostPage || target.searchParams.get('id') !== unlockedPost.postId) {
    unlockedPost = null;
  }
});

window.addEventListener('pagehide', () => {
  unlockedPost = null;
});
