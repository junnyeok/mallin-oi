import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const moduleSource = name => readFile(new URL(`../assets/js/modules/${name}.js`, import.meta.url), 'utf8');
const [detailSource, routerSource] = await Promise.all([moduleSource('post-detail'), moduleSource('pjax-router')]);
const listRedirectSource = detailSource.slice(
  detailSource.indexOf('function redirectToPostList()'),
  detailSource.indexOf('function escapeHtml('),
);
const ownerActionsSource = detailSource.slice(
  detailSource.indexOf('async function bindOwnerActions('),
  detailSource.indexOf('function showSecretBox('),
);

async function fixture({ isAdmin = false, confirmDeletion = true, error = null } = {}) {
  const actionWrap = { isConnected: true };
  const editButton = {};
  const deleteButton = {};
  const elements = { postOwnerActions: actionWrap, postEditBtn: editButton, postDeleteBtn: deleteButton };
  const deletions = [];
  const navigations = [];
  const replacements = [];
  const notices = [];
  const window = {
    confirm: () => confirmDeletion,
    location: { replace: href => replacements.push(href) },
    __mallinNavigate: async (href, { replace }) => navigations.push({ href, replace }),
  };
  const supabase = {
    from: table => ({
      delete: () => ({
        eq: async (column, value) => {
          deletions.push({ table, column, value });
          return { error };
        },
      }),
    }),
  };
  const bindOwnerActions = runInNewContext(`${routerSource.replace(/^import .*\n/gm, '').replace(/^export /gm, '')}
    ${listRedirectSource}
    ${ownerActionsSource}
    bindOwnerActions;`, {
    window,
    supabase,
    $: id => elements[id],
    getCurrentUser: async () => ({ id: isAdmin ? 'admin' : 'author' }),
    getMyRole: async () => ({ isAdmin }),
    alert: message => notices.push(message),
    console: { error() {} },
  });
  await bindOwnerActions({ id: 42, authorId: 'author' });
  return { actionWrap, editButton, deleteButton, deletions, navigations, replacements, notices };
}

test('an owner or admin who deletes a post returns to the list within the current document', async () => {
  for (const isAdmin of [false, true]) {
    const h = await fixture({ isAdmin });
    await h.deleteButton.onclick();
    assert.deepEqual(h.deletions, [{ table: 'posts', column: 'id', value: 42 }]);
    assert.deepEqual(h.navigations, [{ href: './posts-all.html', replace: true }]);
    assert.deepEqual(h.replacements, []);
  }
});

test('cancelling a deletion leaves the post and playback document in place', async () => {
  const h = await fixture({ confirmDeletion: false });
  await h.deleteButton.onclick();
  assert.deepEqual(h.deletions, []);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.replacements, []);
});

test('a failed deletion restores the owner buttons and leaves the post open', async () => {
  const h = await fixture({ error: new Error('Delete failed') });
  await h.deleteButton.onclick();
  assert.equal(h.deletions.length, 1);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.replacements, []);
  assert.equal(h.deleteButton.disabled, false);
  assert.equal(h.editButton.disabled, false);
});

test('a completed deletion cannot redirect the page navigated to while the request was pending', async () => {
  const h = await fixture();
  const pending = h.deleteButton.onclick();
  h.actionWrap.isConnected = false;
  await pending;
  assert.equal(h.deletions.length, 1);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.replacements, []);
  assert.deepEqual(h.notices, []);
});
