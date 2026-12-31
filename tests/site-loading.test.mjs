import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const moduleUrl = new URL('assets/js/modules/site-loading.js', root);
const source = (await readFile(moduleUrl, 'utf8'))
  .replace(/^export /gm, '')
  .replaceAll('import.meta.url', JSON.stringify(moduleUrl.href));
const show = runInNewContext(source + '\nshowSiteLoadingScreen', {
  URL,
  window: { location: root },
  document: {
    body: { append() {} },
    createElement: () => ({ setAttribute() {}, append(...parts) { this.parts = parts; } }),
  },
});

function loadingDocument({ path = '/chat.html', headerColor = 'rgb(255, 255, 255)' } = {}) {
  const observers = [];
  const frames = [];
  const messages = [];
  class Element {
    constructor(className = '', backgroundColor = 'transparent') {
      this.className = className;
      this.backgroundColor = backgroundColor;
      this.visibility = 'visible';
      this.children = [];
    }
    matches(selector) { return selector === '.' + this.className; }
    querySelectorAll(selector) {
      return this.children.flatMap(child => [
        ...(child.matches(selector) ? [child] : []),
        ...child.querySelectorAll(selector),
      ]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    getClientRects() {
      return this.hidden || (this.parent && !this.parent.getClientRects().length) ? [] : [{}];
    }
    append(child) { child.parent = this; this.children.push(child); }
  }
  const body = new Element();
  body.classList = new Set();
  const header = new Element('site-header', headerColor);
  header.getBoundingClientRect = () => ({ top: 0, bottom: 44 });
  body.append(header);
  const wrapper = new Element();
  const cover = new Element('site-loading-screen', 'rgb(248, 252, 233)');
  wrapper.hidden = true;
  wrapper.append(cover);
  body.append(wrapper);
  const classes = new Set();
  const documentElement = {
    classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
    style: { setProperty() {} },
  };
  const pixel = {
    clearRect() {},
    fillRect() {},
    getImageData() {
      const rgb = this.fillStyle.match(/\d+/g)?.map(Number);
      return { data: rgb ? [...rgb, 255] : [0, 0, 0, 0] };
    },
  };
  const document = {
    body, documentElement, head: { append() {} },
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    createElement: () => ({ getContext: () => pixel }),
    addEventListener() {},
  };
  const context = {
    document, Element,
    getComputedStyle: (node) => ({ ...node, getPropertyValue: () => '' }),
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        this.targets = new Map();
        observers.push(this);
      }
      observe(target, options) { this.targets.set(target, options); }
    },
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    location: { pathname: path },
    scrollY: 0, innerWidth: 390, innerHeight: 844,
    window: {
      addEventListener() {},
      webkit: { messageHandlers: { mallinoiTheme: {
        postMessage({ rgb, isLoading }) {
          messages.push({ rgb: [...rgb], isLoading });
          return Promise.resolve(34);
        },
      } } },
    },
  };
  const flushFrames = () => { while (frames.length) frames.shift()(); };
  function publish(record) {
    for (const observer of observers) {
      let target = record.target;
      while (target) {
        const options = observer.targets.get(target);
        if (options && (target === record.target || options.subtree)) {
          const interested = record.type === 'childList' ? options.childList : options.attributeFilter?.includes(record.attributeName);
          if (interested) observer.callback([record]);
          break;
        }
        target = target.parent;
      }
    }
    flushFrames();
  }
  return {
    context, cover, wrapper, messages, flushFrames,
    loading: () => classes.has('is-site-loading'),
    setHidden(target, hidden) {
      target.hidden = hidden;
      publish({ type: 'attributes', target, attributeName: 'hidden' });
    },
    removeWrapper() {
      body.children.splice(body.children.indexOf(wrapper), 1);
      wrapper.parent = null;
      publish({ type: 'childList', target: body, removedNodes: [wrapper], addedNodes: [] });
    },
    addWrapper() {
      body.append(wrapper);
      publish({ type: 'childList', target: body, addedNodes: [wrapper], removedNodes: [] });
    },
  };
}

test('a visible loading cover colors the web surface only until hidden or removed', () => {
  const page = loadingDocument();
  runInNewContext(source + '\nbindSiteLoadingSurface()', page.context);
  assert.equal(page.loading(), false);
  page.setHidden(page.wrapper, false);
  assert.equal(page.loading(), true);
  page.setHidden(page.cover, true);
  assert.equal(page.loading(), false);
  page.setHidden(page.cover, false);
  assert.equal(page.loading(), true);
  page.removeWrapper();
  assert.equal(page.loading(), false);
  page.addWrapper();
  assert.equal(page.loading(), true);
});

test('the iOS theme skips a cover under a hidden ancestor and restores normal chat and home colors', async () => {
  const swift = await readFile(new URL('apps/mallinoi-site/ios/MallinoiSite/MallinoiSite.swift', root), 'utf8');
  const script = swift.match(/private static let themeScript = #"""([\s\S]*?)"""#/)[1];
  for (const [path, rgb] of [['/chat.html', [255, 255, 255]], ['/index.html', [182, 216, 106]]]) {
    const page = loadingDocument({ path, headerColor: `rgb(${rgb.join(', ')})` });
    runInNewContext(script, page.context);
    page.flushFrames();
    assert.deepEqual(page.messages, [{ rgb, isLoading: false }]);
    page.setHidden(page.wrapper, false);
    assert.deepEqual(page.messages.at(-1), { rgb: [248, 252, 233], isLoading: true });
    page.setHidden(page.cover, true);
    assert.deepEqual(page.messages.at(-1), { rgb, isLoading: false });
    page.setHidden(page.cover, false);
    assert.deepEqual(page.messages.at(-1), { rgb: [248, 252, 233], isLoading: true });
    page.removeWrapper();
    assert.deepEqual(page.messages.at(-1), { rgb, isLoading: false });
    page.addWrapper();
    assert.deepEqual(page.messages.at(-1), { rgb: [248, 252, 233], isLoading: true });
  }
});

const normalize = text => text.trim().replace(/\s+/g, ' ');
function transition(href) {
  const [text, image] = show(href).parts;
  return { text: normalize(text), src: image.src };
}

async function inline(href, className = 'site-loading-screen') {
  const file = new URL(href, root);
  const html = await readFile(file, 'utf8');
  const match = html.match(new RegExp(
    `class="${className}"[^>]*>\\s*(?:<span>)?([^<]+)(?:</span>)?\\s*<img\\b[^>]*\\ssrc="([^"]+)"`,
  ));
  assert.ok(match, href);
  return { text: normalize(match[1]), src: new URL(match[2].replace('__BASE__', root.href), file).href };
}

test('직접 진입과 페이지 이동의 로딩 문구와 스티커가 같다', async () => {
  for (const href of [
    'index.html?_app_launch=android', 'post.html', 'profile.html', 'profile.html?user=sample', 'inventory.html', 'chat.html',
    'account/mfa.html', 'account/verify.html', 'account/social-callback.html',
  ]) {
    assert.deepEqual(await inline(href), transition(href), href);
  }
  assert.deepEqual(transition('profile.html?user=sample'), {
    text: '오이소녀가 배경을 칠하고 테두리를 달고 있어',
    src: new URL('images/loading/decorate-cucumbergirl.webp', root).href,
  });
  assert.deepEqual(transition('profile-setting.html'), {
    text: '방울토마토리토가 신분증을 만들고 있어',
    src: new URL('images/loading/profile.webp', root).href,
  });
});

test('전체 글과 글 검색에 각각 맞는 로딩 그림을 표시한다', () => {
  const posts = {
    text: '오이가 게시물들을 모아오고 있어',
    src: new URL('images/loading/posts-cucumber-collecting.webp', root).href,
  };
  assert.deepEqual(transition('posts-all.html'), posts);
  assert.deepEqual(transition('posts-all.html?q=%20'), posts);
  assert.deepEqual(transition('posts-all.html?q=산책'), {
    text: '오이가 돋보기로 글을 찾고 있어',
    src: new URL('images/loading/search-cucumber.webp', root).href,
  });
});

test('서로 다른 페이지와 전체서비스는 각각 다른 스티커 파일과 이미지를 쓴다', async () => {
  const pages = [
    'index.html', 'posts-all.html', 'posts-all.html?q=산책', 'post.html', 'write.html', 'write.html?edit=1',
    'community-members.html', 'community-members.html?view=today', 'post-reaction-members.html',
    'profile.html', 'profile-setting.html', 'saved-articles.html', 'profile-history.html',
    'store.html', 'store-item.html', 'inventory.html', 'mallin-plus.html', 'suggestion.html', 'qna.html',
    'chat.html', 'notifications.html', 'mypage.html', 'prev-mypage.html', 'login.html',
    'account/signup.html', 'account/find-password.html', 'account/reset-password.html',
    'account/mfa.html', 'account/verify.html', 'account/social-callback.html',
    'privacy.html', 'community-guidelines.html',
  ];
  const scenes = pages.map(href => [href, transition(href)]);
  scenes.push(['services', await inline('partials/header.html', 'service-menu__loading')]);
  const seen = [];
  const duplicates = [];
  for (const [href, { text, src }] of scenes) {
    assert.ok(text, href);
    const file = new URL(src);
    const bytes = await readFile(file);
    assert.ok(bytes.length, href);
    const duplicate = seen.find(item => item.path === file.pathname || item.bytes.equals(bytes));
    if (duplicate) duplicates.push([href, duplicate.href]);
    seen.push({ href, path: file.pathname, bytes });
  }
  assert.deepEqual(duplicates, [], '같은 스티커를 사용하는 화면');
});
