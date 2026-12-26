import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = (
  await readFile(new URL('../assets/js/modules/post-comment-sheet.js', import.meta.url), 'utf8')
).replace(/^export /gm, '');

function fixture(address = 'https://example.test/post.html?id=5') {
  const visualViewport = Object.assign(new EventTarget(), { height: 720, offsetTop: 0 });
  const window = Object.assign(new EventTarget(), {
    innerHeight: 720,
    visualViewport,
    location: { href: address },
    matchMedia: () => ({ matches: true }),
    history: {
      replaceState(_, __, url) {
        window.location.href = url.href;
      },
    },
    clearTimeout,
  });
  let focused;
  function element() {
    const attributes = new Map();
    const styles = new Map();
    return Object.assign(new EventTarget(), {
      getAttribute: (name) => attributes.get(name),
      setAttribute: (name, value) => attributes.set(name, value),
      focus() {
        focused = this;
      },
      classList: { add() {}, remove() {} },
      style: {
        setProperty: (name, value) => styles.set(name, value),
        getPropertyValue: (name) => styles.get(name),
        removeProperty: (name) => styles.delete(name),
      },
      isConnected: true,
      click() {
        this.dispatchEvent(new Event('click'));
      },
    });
  }

  const header = element();
  const sheet = Object.assign(element(), {
    open: false,
    querySelector: () => header,
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const composer = Object.assign(element(), { open: false });
  const topTrigger = element();
  const bottomTrigger = element();
  const closeButton = element();
  const title = element();
  const topCount = element();
  const bottomCount = element();
  const elements = {
    postCommentsSection: sheet,
    postCommentsLink: topTrigger,
    postCommentsActionBtn: bottomTrigger,
    postCommentsCloseBtn: closeButton,
    postCommentsTitle: title,
    postCommentMeta: topCount,
    postCommentActionCount: bottomCount,
  };
  const { initPostCommentSheet, getPostCommentTargetId, syncPostCommentCounts } = runInNewContext(
    `${source}\n({ initPostCommentSheet, getPostCommentTargetId, syncPostCommentCounts });`,
    { window, document: { documentElement: element(), getElementById: (id) => elements[id] }, URL, AbortController },
  );
  const targetIds = [];
  initPostCommentSheet({
    onTarget: () => targetIds.push(getPostCommentTargetId()),
    composerDialog: composer,
    onBeforeClose: () => { composer.open = false; },
  });
  return {
    window, topTrigger, bottomTrigger, closeButton, title, sheet, composer, targetIds,
    topCount, bottomCount, syncPostCommentCounts,
    get focused() { return focused; },
  };
}

test('both comment buttons open the same dialog and closing returns focus to the button used', () => {
  const page = fixture('https://example.test/post.html?id=5#previous-location');
  const { topTrigger, bottomTrigger, closeButton, sheet, title, window } = page;
  for (const trigger of [bottomTrigger, topTrigger]) {
    trigger.click();
    assert.equal(sheet.open, true);
    assert.equal(page.focused, title);
    assert.equal(new URL(window.location.href).hash, '#comments');
    assert.equal(topTrigger.getAttribute('aria-expanded'), 'true');
    assert.equal(bottomTrigger.getAttribute('aria-expanded'), 'true');

    closeButton.click();
    assert.equal(sheet.open, false);
    assert.equal(page.focused, trigger);
    assert.equal(new URL(window.location.href).hash, '#previous-location');
    assert.equal(topTrigger.getAttribute('aria-expanded'), 'false');
    assert.equal(bottomTrigger.getAttribute('aria-expanded'), 'false');
  }
});

test('deep links still open the sheet and partial navigation clears listeners without editing the URL', () => {
  const address = 'https://example.test/post.html?id=5#comment-42';
  const page = fixture(address);
  const { window, sheet, title, targetIds, topTrigger, bottomTrigger } = page;
  assert.equal(sheet.open, true);
  assert.equal(topTrigger.getAttribute('aria-expanded'), 'true');
  assert.equal(bottomTrigger.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(targetIds, [42]);

  window.dispatchEvent(new Event('mallin:before-pjax-swap'));
  assert.equal(sheet.open, false);
  assert.equal(window.location.href, address);
  assert.equal(page.focused, title);
  assert.equal(topTrigger.getAttribute('aria-expanded'), 'false');
  assert.equal(bottomTrigger.getAttribute('aria-expanded'), 'false');
  bottomTrigger.click();
  assert.equal(sheet.open, false);
});

test('both badges reflect updated counts and private comment visibility', () => {
  const { topCount, bottomCount, syncPostCommentCounts } = fixture();
  for (const [count, locked, expected] of [[3, false, '3'], [2, true, '비공개'], [0, false, '0']]) {
    syncPostCommentCounts(count, locked);
    assert.equal(topCount.textContent, expected);
    assert.equal(bottomCount.textContent, expected);
  }
});

test('keyboard viewport changes resize the list and composer, and navigation closes both', () => {
  const { window, sheet, composer, bottomTrigger } = fixture();
  bottomTrigger.click();
  composer.open = true;

  Object.assign(window.visualViewport, { height: 420, offsetTop: 40 });
  window.visualViewport.dispatchEvent(new Event('resize'));

  for (const dialog of [sheet, composer]) {
    assert.equal(dialog.style.getPropertyValue('--post-comments-viewport-height'), '420px');
    assert.equal(dialog.style.getPropertyValue('--post-comments-bottom-offset'), '260px');
  }

  window.dispatchEvent(new Event('mallin:before-pjax-swap'));
  assert.equal(composer.open, false);
  assert.equal(sheet.open, false);
});
