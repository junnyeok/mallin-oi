import { renderPostListCommentCount } from './post-list-counts.js';

export function renderPostListStats(post, { views, reactions, commentCount = post.commentCount }) {
  return `<span class="post-stats">
    <span class="post-stat post-stat--views">
      <span class="sr-only">조회수 </span><span data-post-views>${Number(views)}</span>
    </span>
    <span class="post-stat post-stat--reactions">
      <span class="sr-only">좋아요·참신해요 합계 </span><span>${Number(reactions)}</span>
    </span>
    <span class="post-stat post-stat--comments">
      <span class="sr-only">댓글 수 </span>${renderPostListCommentCount({ id: post.id, commentCount })}
    </span>
  </span>`;
}
