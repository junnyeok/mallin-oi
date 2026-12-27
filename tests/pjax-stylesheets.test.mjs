import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const router = await readFile(new URL('../assets/js/modules/pjax-router.js', import.meta.url), 'utf8');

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

test('navigation replaces versioned styles in the head even when the boot script is in the body', () => {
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
    head: { appendChild: link => headLinks.push(link) },
    createElement: createLink,
    querySelector: () => boot,
    querySelectorAll: () => headLinks.filter(link => link.getAttribute('data-pjax-managed') === 'true'),
  };
  const sync = runInNewContext(
    router.replaceAll('export ', '') + '\nsyncManagedStylesheets',
    { window: { location }, document, URL },
  );

  const scrollCss = './assets/css/components/scroll-buttons.css';
  const updatedLink = createLink(scrollCss + '?v=test');
  updatedLink.setAttribute('data-pjax-managed', 'true');
  headLinks.push(updatedLink);

  const swap = (file, ...styles) => {
    sync({ querySelectorAll: () => styles.map(createLink) }, new URL(file, location));
  };
  swap('inventory.html', scrollCss);
  assert.deepEqual(headLinks.map(link => new URL(link.href).pathname), [
    '/assets/css/components/scroll-buttons.css',
  ]);
  assert.equal(headLinks[0].getAttribute('data-pjax-managed'), 'true');
  assert.equal(bodyLinks.length, 0);

  const sharedLink = headLinks[0];
  swap('profile.html', scrollCss);
  assert.deepEqual(headLinks, [sharedLink]);
  swap('offline.html');
  assert.equal(headLinks.length, 0);
  swap('post-reaction-members.html', scrollCss);
  assert.equal(headLinks.length, 1);
  assert.equal(bodyLinks.length, 0);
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
