import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

test('말린오이닷컴 일반 웹 페이지에는 공통 스크롤 버튼 스타일과 초기화 경로가 있다', async () => {
  const standaloneAppPages = new Set(['app-calendar.html', 'app-calendar-settings.html', 'ledger-privacy.html', 'offline.html']);
  const redirectPages = new Set(['study.html', 'work.html', 'event.html', 'career.html']);
  const rootPages = (await readdir('.')).filter(file => file.endsWith('.html') && !standaloneAppPages.has(file) && !redirectPages.has(file));
  for (const file of redirectPages) {
    assert.match(await readFile(file, 'utf8'), /http-equiv="refresh" content="0;url=\.\/posts-all\.html"/, file);
  }
  const accountPages = (await readdir('account')).filter(file => file.endsWith('.html')).map(file => `account/${file}`);
  for (const file of [...rootPages, ...accountPages]) {
    const html = await readFile(file, 'utf8');
    assert.match(html, /assets\/css\/components\/scroll-buttons\.css/, file);
    assert.match(html, /assets\/js\/(?:boot|scroll-buttons-entry)\.js/, file);
  }
});

const { runInNewContext } = await import('node:vm');

function createSiteNavHarness() {
  class Element extends EventTarget {
    constructor(tag) {
      super();
      this.tagName = tag;
      this.dataset = {};
      this.classList = {
        names: new Set(),
        add(name) { this.names.add(name); },
        remove(name) { this.names.delete(name); },
        contains(name) { return this.names.has(name); },
        toggle(name, force) { force ? this.names.add(name) : this.names.delete(name); },
      };
      this.attributes = new Map();
    }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    querySelectorAll() { return [...this.items.values()]; }
    querySelector(selector) {
      return this.items.get(selector.match(/"(.+)"/)?.[1] || 'notice');
    }
    set innerHTML(markup) {
      this.markup = markup;
      this.items = new Map([...markup.matchAll(/data-site-nav="(\w+)"/g)].map(([, id]) => {
        const item = new Element('link');
        item.dataset.siteNav = id;
        return [id, item];
      }));
      this.notice = new Element('notice');
    }
    remove() { this.removed = true; }
  }

  const document = new EventTarget();
  document.body = new Element('body');
  document.body.dataset.page = 'post';
  document.body.append = (...elements) => document.children.push(...elements);
  document.children = [];
  document.documentElement = new Element('html');
  document.head = { querySelector: () => ({}) };
  document.querySelector = () => null;
  document.createElement = tag => {
    const element = new Element(tag);
    if (tag === 'nav') {
      const getItem = element.querySelector.bind(element);
      element.querySelector = selector => selector.includes('__notice') ? element.notice : getItem(selector);
    }
    return element;
  };
  const window = new EventTarget();
  Object.assign(window, {
    location: new URL('https://mallin-oi.com/post.html?id=1'),
    scrollY: 480,
    scrollTo(options) { this.scrollY = options.top; this.lastScroll = options; },
    innerWidth: 390,
    innerHeight: 844,
    matchMedia: query => ({ matches: query === '(max-width: 700px)' }),
    clearTimeout() {},
    setTimeout() { return 1; },
  });
  return { document, window };
}

const scrollSource = (await readFile('assets/js/modules/scroll-buttons.js', 'utf8'))
  .replace(/\bimport\.meta\.url\b/g, '"https://mallin-oi.com/assets/js/modules/scroll-buttons.js"')
  .replace(/^export /gm, '');

test('하단 메뉴의 홈 버튼은 스크롤을 먼저 올리고 다음에 실제 홈으로 이동한다', () => {
  const { document, window } = createSiteNavHarness();
  const init = runInNewContext(`${scrollSource}\ninitScrollButtons`, { document, window, URL, URLSearchParams });
  init();
  const nav = document.children.find(element => element.tagName === 'nav');
  assert.match(nav.markup, /data-site-nav="home" href="https:\/\/mallin-oi\.com\/index\.html"/);
  assert.match(nav.markup, /data-site-nav="profile" data-profile-btn/);
  assert.equal(nav.items.size, 5);
  const home = nav.items.get('home');
  const posts = nav.items.get('posts');
  assert.equal(posts.attributes.get('aria-current'), 'location');
  assert.equal(home.classList.contains('is-scroll-top'), true);

  function clickHome() {
    const event = new Event('click', { cancelable: true });
    event.button = 0;
    home.dispatchEvent(event);
    return event.defaultPrevented;
  }
  assert.equal(clickHome(), true);
  assert.equal(window.lastScroll.top, 0);
  assert.equal(window.lastScroll.behavior, 'smooth');
  window.dispatchEvent(new Event('scroll'));
  assert.equal(home.classList.contains('is-scroll-top'), false);
  assert.equal(clickHome(), false, 'second tap lets the actual link navigate');

  document.body.dataset.page = 'home';
  window.location = new URL('https://mallin-oi.com/index.html');
  init();
  assert.equal(document.children.filter(element => element.tagName === 'nav').length, 1);
  assert.equal(home.attributes.get('aria-current'), 'page');
  assert.equal(posts.attributes.has('aria-current'), false);
  assert.equal(clickHome(), true, 'current home at top remains stable');
});

test('캘린더 네이티브 화면으로 전환하면 사이트 하단 메뉴가 정리된다', () => {
  const { document, window } = createSiteNavHarness();
  const init = runInNewContext(`${scrollSource}\ninitScrollButtons`, { document, window, URL, URLSearchParams });
  init();
  document.body.dataset.page = 'calendar-study';
  document.body.dataset.appMode = 'calendar';
  window.location = new URL('https://mallin-oi.com/calendar-study.html');
  window.Capacitor = { isNativePlatform: () => true };
  init();
  assert.equal(document.body.classList.contains('has-site-bottom-nav'), false);
  assert.ok(document.children.every(element => element.removed));
});

test('하단 채팅은 실제 목록으로 연결되고 대화에서 현재 탭으로 표시된다', () => {
  const { document, window } = createSiteNavHarness();
  const init = runInNewContext(`${scrollSource}\ninitScrollButtons`, { document, window, URL, URLSearchParams });
  init();
  const nav = document.children.find(element => element.tagName === 'nav');
  assert.match(nav.markup, /data-site-nav="chat" href="https:\/\/mallin-oi\.com\/chat\.html"/);
  assert.match(nav.markup, /id="chatNavBadge" hidden/);
  document.body.dataset.page = 'chat';
  window.location = new URL('https://mallin-oi.com/chat.html?room=123');
  init();
  assert.equal(nav.items.get('chat').attributes.get('aria-current'), 'page');
  assert.equal(nav.items.get('posts').attributes.has('aria-current'), false);
});
