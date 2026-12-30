import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const readModule = async (name) => (
  await readFile(new URL(`../assets/js/modules/${name}.js`, import.meta.url), 'utf8')
).replace(/^import .*\n/gm, '').replace(/^export /gm, '');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test('post preload and initialization share a pending import per version and can retry a failure', async () => {
  const main = await readFile(new URL('../assets/js/main.js', import.meta.url), 'utf8');
  const requests = [];
  const window = { __SITE_VERSION__: '1' };
  const { preloadPageModules, loadModule } = runInNewContext(
    main.replaceAll('import(', 'requestModule(').replace(/^export /gm, '') + '\n({ preloadPageModules, loadModule })',
    {
      window,
      document: { readyState: 'loading', addEventListener() {} },
      requestModule(url) {
        const request = deferred();
        requests.push({ url, ...request });
        return request.promise;
      },
    },
  );

  preloadPageModules('post');
  const detail = loadModule('./modules/post-detail.js');
  const comments = loadModule('./modules/post-comments.js');
  assert.deepEqual(requests.map(({ url }) => url), [
    './modules/post-detail.js?v=1', './modules/post-comments.js?v=1',
  ]);
  assert.equal(loadModule('./modules/post-comments.js'), comments);
  window.__SITE_VERSION__ = '2';
  const nextVersion = loadModule('./modules/post-comments.js');
  assert.equal(requests[2].url, './modules/post-comments.js?v=2');

  requests[0].resolve('detail');
  requests[1].reject(new Error('interrupted'));
  requests[2].resolve('new comments');
  assert.equal(await detail, 'detail');
  await assert.rejects(comments, /interrupted/);
  assert.equal(await nextVersion, 'new comments');

  window.__SITE_VERSION__ = '1';
  const retry = loadModule('./modules/post-comments.js');
  assert.equal(requests[3].url, './modules/post-comments.js?v=1');
  requests[3].resolve('comments');
  assert.equal(await retry, 'comments');
});

test('게시물은 공통 로딩 화면에서 본문과 첨부 사진을 화면 밖까지 미리 불러온다', async () => {
  const html = await readFile(new URL('../post.html', import.meta.url), 'utf8');
  assert.match(html, /id="postLoadStatus" class="site-loading-screen" role="status"[^>]*>\s*오이가 게시물을 살짝 펼치고 있어\s*<img/);
  assert.doesNotMatch(html, /본문을 불러오는 중|로딩중\.\.\./);
  const source = await readModule('post-detail');
  assert.match(source, /if \(tag === 'img'\)[^}]+setAttribute\('loading', 'eager'\)/);
  assert.match(source, /post-attach--image[\s\S]*?<img[^>]+loading="eager"/);
});

test('한 사진이 실패해도 다른 사진과 작성자 이미지가 준비된 뒤 해당 게시물만 표시한다', async () => {
  const source = await readModule('post-detail');
  const photo = deferred();
  const avatar = deferred();
  const attachment = deferred();
  const first = { hidden: true };
  let current = first;
  const author = { isConnected: true, querySelectorAll: () => [{ decode: () => avatar.promise }] };
  const reveal = runInNewContext(
    source.slice(source.indexOf('async function waitForPostImage('), source.indexOf('function applyPost('))
      + '\nrevealPostAfterImages',
    {
      $: id => id === 'postAuthor' ? author : current,
      renderAuthor: async () => {},
      document: {
        querySelectorAll(selector) {
          assert.match(selector, /#postBody img.*#postAttachments img/);
          return [
            { decode: () => photo.promise },
            { decode: async () => { throw new Error('Broken image'); } },
            { decode: () => attachment.promise },
          ];
        },
      },
    },
  );
  const ready = reveal({});
  photo.resolve();
  await new Promise(setImmediate);
  assert.equal(first.hidden, false);
  attachment.resolve();
  await new Promise(setImmediate);
  assert.equal(first.hidden, false);
  current = { hidden: false };
  avatar.resolve();
  await ready;
  assert.equal(first.hidden, true);
  assert.equal(current.hidden, false);
});

const rows = Array.from({ length: 25 }, (_, index) => ({
  id: 25 - index,
  category: 'career',
  title: `글 ${25 - index}`,
  author_id: index ? 'allowed' : 'blocked',
}));

const repoSource = await readModule('posts-repo');

function fixture({ getRows, getBlockedMemberIds, rpc = () => assert.fail('unexpected RPC') }) {
  const reads = [];
  const supabase = {
    rpc,
    from(table) {
      assert.equal(table, 'posts_public_list');
      const read = { fields: '', orders: [], filters: [] };
      const query = {
        select(fields) { read.fields = fields; return query; },
        eq(...filter) { read.filters.push(filter); return query; },
        order(field) { read.orders.push(field); return query; },
        range(start, end) { read.range = [start, end]; return query; },
        then(resolve, reject) {
          reads.push(read);
          return Promise.resolve(getRows(read)).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const repo = runInNewContext(repoSource + `
    ({ loadLatestPosts, loadPostSummaries, fillPostCommentCounts, loadPostById });
  `, { supabase, getBlockedMemberIds });
  return { repo, reads };
}

test('latest posts start reading rows while block data is pending and fill the twelve visible slots', async () => {
  const blocked = deferred();
  const firstRows = deferred();
  const { repo, reads } = fixture({
    getBlockedMemberIds: () => blocked.promise,
    getRows: ({ range }) => range[0] === 0 ? firstRows.promise : { data: rows.slice(range[0], range[1] + 1) },
  });
  const result = repo.loadLatestPosts({ category: 'career' });
  await Promise.resolve();
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].range, [0, 11]);
  assert.deepEqual(reads[0].filters, [['category', 'career']]);
  assert.deepEqual(reads[0].orders, ['created_at', 'id']);
  assert.doesNotMatch(reads[0].fields, /media_items|excerpt|tags/);
  firstRows.resolve({ data: rows.slice(0, 12) });
  blocked.resolve(new Set(['blocked']));

  const posts = await result;
  assert.deepEqual(reads[1].range, [12, 23]);
  assert.deepEqual(Array.from(posts, ({ id }) => id), Array.from({ length: 12 }, (_, index) => 24 - index));
  assert.ok(posts.every((post) => post.commentCount === null));
});

test('two article navigation widgets share a lightweight request for the same page', async () => {
  const { repo, reads } = fixture({
    getBlockedMemberIds: async () => new Set(['blocked']),
    getRows: () => ({ data: rows }),
  });
  const view = {};
  const otherPosts = repo.loadPostSummaries(view);
  assert.equal(repo.loadPostSummaries(view), otherPosts);
  const posts = await otherPosts;
  assert.equal(reads.length, 1);
  assert.doesNotMatch(reads[0].fields, /media_items/);
  assert.equal(posts.length, 24);
  await repo.loadPostSummaries(view);
  assert.equal(reads.length, 2);
});

test('comment counts are requested only for uncached rows and an overlapping batch reuses the request', async () => {
  const wait = deferred();
  const requested = [];
  const { repo } = fixture({
    getBlockedMemberIds: async () => new Set(),
    getRows: () => ({ data: rows }),
    rpc(name, { p_post_ids }) {
      assert.equal(name, 'get_post_comment_counts');
      requested.push(Array.from(p_post_ids));
      return wait.promise;
    },
  });
  const posts = await repo.loadPostSummaries();
  const first = repo.fillPostCommentCounts(posts.slice(0, 2));
  const overlap = repo.fillPostCommentCounts(posts.slice(1, 3));
  assert.deepEqual(requested, [[25, 24], [23]]);
  wait.resolve({ data: [{ post_id: 25, comment_count: 3 }] });
  await Promise.all([first, overlap]);
  assert.deepEqual(Array.from(posts.slice(0, 4), ({ commentCount }) => commentCount), [3, 0, 0, null]);
  await repo.fillPostCommentCounts(posts.slice(0, 3));
  assert.equal(requested.length, 2);
});

test('the home list renders links without waiting for their comments count', async () => {
  const list = { isConnected: true, innerHTML: '' };
  const hydrated = deferred();
  const updateStarted = deferred();
  const fakePost = { id: 25, url: './post.html?id=25', title: '최신 글' };
  const homeSource = await readModule('posts-ui');
  const listStats = await readModule('post-stats');
  const listCounts = await readModule('post-list-counts');
  const renderPostListStats = runInNewContext(`${listCounts}\n${listStats}\nrenderPostListStats`);
  const init = runInNewContext(homeSource + '\ninitPostsUI', {
    document: {
      body: { dataset: { page: 'home' } },
      querySelector: (selector) => selector === '#latestList' ? list : null,
    },
    loadLatestPosts: async () => [fakePost],
    updatePostListCommentCounts(posts, container) {
      assert.equal(posts[0], fakePost);
      assert.equal(container, list);
      updateStarted.resolve();
      return hydrated.promise;
    },
    renderPostListStats,
    getDisplayViews: () => 0,
    formatMMDD: () => '11/22',
    console,
  });
  const rendered = init();
  await updateStarted.promise;
  await rendered;
  assert.match(list.innerHTML, /post\.html\?id=25/);
  assert.match(list.innerHTML, /최신 글/);
  assert.match(list.innerHTML, /post-stat--views[\s\S]*data-post-views>0</);
  assert.match(list.innerHTML, /post-stat--reactions[\s\S]*좋아요·참신해요 합계/);
  assert.match(list.innerHTML, /post-stat--comments[\s\S]*data-post-comment-count="25">–</);
  hydrated.resolve();
});

test('monthly best includes general and every legacy post category within the Korean month', async () => {
  const source = await readModule('posts-ui');
  const api = runInNewContext(source + '\n({ getKstMonthRange, selectCareerMonthlyBest })');
  const month = api.getKstMonthRange(new Date('2026-12-20T12:00:00Z'));
  const post = (id, category, views, overrides = {}) => ({
    id, category, views, createdAt: '2026-12-05T00:00:00Z',
    likesCount: 2, dislikesCount: 1, commentCount: 3, ...overrides,
  });
  const ranked = api.selectCareerMonthlyBest([
    post(1, 'study', 15),
    post(2, 'work', 20),
    post(3, 'event', 10),
    post(4, 'career', 5),
    post(5, 'general', 30),
    post(6, 'general', 99, { isPrivate: true }),
    post(7, 'career', 99, { isDeleted: true }),
    post(8, 'event', 99, { createdAt: '2026-11-30T14:59:59Z' }),
    post(9, 'study', 99, { createdAt: '2026-12-31T15:00:00Z' }),
  ], month);
  assert.deepEqual(Array.from(ranked, p => p.id), [5, 2, 1, 3, 4]);
  assert.deepEqual(Array.from(ranked, p => p.bestScore), [36, 26, 21, 16, 11]);
});
