import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('old category URLs show the unified board with search and ranking preserved', async () => {
  const source = (await read('assets/js/modules/posts-all.js'))
    .replace(/^import .*\n/gm, '')
    .replace(/^export /gm, '');
  const posts = [
    { category: 'study', title: '첫 기록', authorNickname: '새싹' },
    { category: 'career', title: '첫 경험', authorNickname: '새싹' },
    { category: 'general', title: '오늘 기록', authorNickname: '토마토' },
  ];
  const navigations = [];
  const window = {
    location: {
      search: '?tab=study&category=study&q=첫&type=title&rank=month',
      pathname: '/posts-all.html',
    },
    history: {
      replaceState(_state, _title, url) { navigations.push(url); },
    },
  };
  const { getState, setState, filterPosts } = runInNewContext(
    source + '\n({ getState, setState, filterPosts })',
    { window, URLSearchParams },
  );
  const state = getState();
  assert.equal(state.featured, 'month');
  assert.equal(state.q, '첫');
  assert.equal('tab' in state, false);
  assert.deepEqual(filterPosts(posts, state), posts.slice(0, 2));
  assert.deepEqual(filterPosts(posts, { q: '', type: 'title' }), posts);
  assert.deepEqual(filterPosts(posts, { q: '토마토', type: 'author' }), posts.slice(2));
  setState(state);
  const normalized = new URL(navigations[0], 'https://mallin-oi.com');
  assert.equal(normalized.searchParams.has('tab'), false);
  assert.equal(normalized.searchParams.has('category'), false);
  assert.equal(normalized.searchParams.get('rank'), 'month');
  assert.equal(normalized.searchParams.get('q'), '첫');
});

test('post composition creates general posts and preserves historic categories on edit', async () => {
  const html = await read('write.html');
  const source = await read('assets/js/modules/write.js');
  assert.doesNotMatch(html, /id="category"|for="category"/);
  const editPayload = source.match(/if \(editPostId\) \{\s*const payload = \{([\s\S]*?)\n        \};/)?.[1];
  assert.ok(editPayload);
  assert.doesNotMatch(editPayload, /\bcategory\b/);
  const createPayload = source.match(/\n      const payload = \{([\s\S]*?)\n      \};\n\n      writeRequestPending = true;/)?.[1];
  assert.ok(createPayload);
  assert.match(createPayload, /category:\s*'general'/);
});

test('post detail displays its private badge without assigning a category theme', async () => {
  const html = await read('post.html');
  const source = await read('assets/js/modules/post-detail.js');
  assert.doesNotMatch(html, /id="postCategory"/);
  assert.match(html, /id="postPrivateBadge" hidden>비밀글</);
  assert.match(source, /privateBadge\.hidden = !post\.isPrivate/);
  assert.match(source, /body\.classList\.add\('theme-home'\)/);
  assert.doesNotMatch(source, /post\.category|syncThemeByCategory/);
});
