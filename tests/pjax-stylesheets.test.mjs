import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const router = (await readFile(new URL('../assets/js/modules/pjax-router.js', import.meta.url), 'utf8'))
  .replace(/^import .*\n/gm, '');

test('navigation applies the destination theme color and restores it when leaving chat', () => {
  let theme = { content: '#111111', remove() { theme = null; } };
  const document = {
    title: '홈',
    head: { querySelector: () => theme, append: (meta) => { theme = meta; } },
  };
  const sync = runInNewContext(router.replaceAll('export ', '') + '\nsyncDocumentHead', { document });
  const open = (title, content) => sync({
    title,
    head: { querySelector: () => content ? { content, cloneNode: () => ({ content }) } : null },
  });

  open('채팅', '#ffffff');
  assert.equal(theme.content, '#ffffff');
  open('홈', '#111111');
  assert.equal(theme.content, '#111111');
  open('테마 미지정');
  assert.equal(theme, null);
  open('채팅', '#ffffff');
  assert.equal(theme.content, '#ffffff');
  assert.equal(document.title, '채팅');
});

test('navigation replaces versioned styles in the head only after they have loaded', async () => {
  const location = new URL('https://mallin-oi.com/profile.html?_updated=test');
  const headLinks = [];
  const bodyLinks = [];

  function createLink(href) {
    const attributes = new Map([['rel', 'stylesheet']]);
    if (href) attributes.set('href', href);
    return {
      get href() { return new URL(this.getAttribute('href'), location).href; },
      get attributes() { return [...attributes].map(([name, value]) => ({ name, value })); },
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: name => attributes.delete(name),
      getAttribute: name => attributes.get(name),
      remove() {
        const index = headLinks.indexOf(this);
        assert.notEqual(index, -1);
        headLinks.splice(index, 1);
      },
    };
  }

  const boot = {};
  boot.parentNode = { insertBefore: element => bodyLinks.push(element) };
  const document = {
    head: { insertBefore: (link, before) => headLinks.splice(before ? headLinks.indexOf(before) : headLinks.length, 0, link) },
    createElement: createLink,
    querySelector: () => boot,
    querySelectorAll: () => headLinks.filter(link => link.getAttribute('data-pjax-managed') === 'true'),
  };
  const sync = runInNewContext(
    router.replaceAll('export ', '') + '\nsyncManagedStylesheets',
    { window: { location, setTimeout, clearTimeout }, document, URL },
  );

  const scrollCss = './assets/css/components/scroll-buttons.css';
  const updatedLink = createLink(scrollCss + '?v=test');
  updatedLink.setAttribute('data-pjax-managed', 'true');
  headLinks.push(updatedLink);

  let current = true;
  const swap = (file, ...styles) => {
    return sync({ querySelectorAll: () => styles.map(createLink) }, new URL(file, location), () => current);
  };
  const opening = swap('inventory.html', scrollCss);
  assert.equal(headLinks[0], updatedLink);
  assert.equal(headLinks[1].media, 'not all');
  headLinks[1].onload();
  await opening;
  assert.equal(headLinks[0].media, '');
  assert.deepEqual(headLinks.map(link => new URL(link.href).pathname), [
    '/assets/css/components/scroll-buttons.css',
  ]);
  assert.equal(headLinks[0].getAttribute('data-pjax-managed'), 'true');
  assert.equal(bodyLinks.length, 0);

  const sharedLink = headLinks[0];
  await swap('profile.html', scrollCss);
  assert.deepEqual(headLinks, [sharedLink]);
  const stale = swap('profile.html', './base.css', scrollCss);
  assert.equal(headLinks[1], sharedLink);
  current = false;
  headLinks[0].onload();
  await stale;
  assert.deepEqual(headLinks, [sharedLink]);
  current = true;
  const failed = swap('home.html', './a.css', './b.css');
  headLinks[1].onload();
  await Promise.resolve();
  assert.equal(headLinks[1].media, 'not all');
  headLinks[2].onerror();
  await assert.rejects(failed, /Stylesheet failed/);
  assert.deepEqual(headLinks, [sharedLink]);
  await swap('offline.html');
  assert.equal(headLinks.length, 0);
  const reopening = swap('post-reaction-members.html', scrollCss);
  headLinks[0].onload();
  await reopening;
  assert.equal(headLinks.length, 1);
  assert.equal(bodyLinks.length, 0);

  // A page opened through the automatic update path must not first load
  // unversioned CSS and then replace every link after showing its header.
  const refresh = sync({ querySelectorAll: () => [createLink(scrollCss)] },
    location, () => true, path => path + '?v=new');
  assert.equal(headLinks[1].href, new URL(scrollCss + '?v=new', location).href);
  headLinks[1].onload();
  await refresh;
  assert.equal(headLinks.length, 1);
  assert.equal(headLinks[0].href, new URL(scrollCss + '?v=new', location).href);
});

test('the loading cover skips fast visits and soft refreshes and stays until the page is ready', async () => {
  const loader = (await readFile(new URL('../assets/js/modules/site-loading.js', import.meta.url), 'utf8'))
    .replaceAll('export ', '')
    .replaceAll('import.meta.url', '"https://mallin-oi.com/assets/js/modules/site-loading.js"');
  const active = new Set();
  const timers = new Map();
  let counter = 0;
  const window = {
    location: new URL('https://mallin-oi.com/index.html'),
    setTimeout(fn, ms) { timers.set(++counter, { fn, ms }); return counter; },
    clearTimeout(id) { timers.delete(id); },
    matchMedia: () => ({ matches: true }),
  };
  const classList = { toggle() {} };
  const document = {
    body: { append: node => active.add(node), classList },
    documentElement: { classList },
    getElementById: () => null,
    createElement: () => ({
      style: {}, append(...parts) { this.parts = parts; },
      animate() { assert.fail('reduced motion'); },
      setAttribute(key, value) { this[key] = value; },
      remove() { active.delete(this); },
    }),
  };
  const loading = runInNewContext(loader + '\n' + router.replaceAll('export ', '') + '\nsetLoading', { window, document, URL });
  loading(true);
  loading(false);
  assert.equal(timers.size, 0);
  loading(true, true);
  assert.equal(timers.size, 0);
  loading(true, false, 'https://mallin-oi.com/posts-all.html');
  assert.equal(active.size, 0);
  const timer = timers.get(counter);
  assert.ok(timer.ms <= 250);
  timer.fn();
  assert.equal([...active][0].role, 'status');
  assert.equal([...active][0].className, 'site-loading-screen');
  assert.equal([...active][0].parts[0], '오이가 게시물들을 모아오고 있어');
  assert.equal([...active][0].parts[1].src, 'https://mallin-oi.com/images/loading/posts-cucumber-collecting.webp');
  assert.equal([...active][0].parts[2].href, 'https://mallin-oi.com/posts-all.html');
  assert.equal(timers.size, 1);
  loading(false);
  assert.equal(active.size, 0);
});

test('이전 캘린더 링크는 본문만 바꾸지 않고 전용 페이지의 이동 처리를 거친다', () => {
  const getNextMain = runInNewContext(
    router.replaceAll('export ', '') + '\ngetNextMain',
  );
  const main = {};
  const doc = page => ({ body: { dataset: { page } }, querySelector: () => main });
  for (const page of ['calendar-work', 'calendar-event', 'calendar-study', 'calendar-groups', 'app-calendar', 'app-calendar-settings']) {
    assert.equal(getNextMain(doc(page)), null);
  }
  for (const page of ['home', 'study', 'work', 'event', 'mallin-plus']) {
    assert.equal(getNextMain(doc(page)), main);
  }
});
