import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script id="homeAppLaunchScript">([\s\S]*?)<\/script>/)[1];

function launchHome({ android = false, ios = false } = {}) {
  const classes = new Set();
  const root = { dataset: {}, classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
  const progress = { value: 25 };
  const mark = { loading: 'lazy' };
  const cover = { hidden: true, querySelector: tag => tag === 'progress' ? progress : mark };
  const placeholders = [{ textContent: '상품 로딩' }, { textContent: '글 로딩' }];
  const document = Object.assign(new EventTarget(), {
    documentElement: root,
    getElementById: () => cover,
    querySelectorAll: () => placeholders,
  });
  const messages = [];
  const urls = [];
  let deadline;
  let ends = 0;
  document.addEventListener('mallin:home-launch-end', () => ends++);
  const window = Object.assign(new EventTarget(), {
    location: { href: 'https://mallin-oi.com/' + (android ? '?_app_launch=android&keep=1#mallinoi-push=a' : '') },
    history: { state: null, replaceState: (_, __, url) => urls.push(url.href) },
    setTimeout(callback, delay) {
      assert.equal(delay, 2500);
      deadline = callback;
      return 1;
    },
    clearTimeout() { deadline = undefined; },
    __MALLINOI_HOME_LAUNCH__: ios,
    webkit: { messageHandlers: { mallinoiSite: {
      postMessage(body) { messages.push(body); return Promise.resolve(); },
    } } },
  });
  vm.runInNewContext(script, { window, document, URL, Event });
  return {
    root, classes, cover, mark, progress, urls, messages, placeholders,
    step: detail => document.dispatchEvent(new CustomEvent('mallin:home-launch-step', { detail })),
    expire: () => deadline?.(),
    swap: () => window.dispatchEvent(new Event('mallin:before-pjax-swap')),
    ends: () => ends,
  };
}

test('Android startup waits for all three home sections and retains the push pairing fragment', () => {
  const home = launchHome({ android: true });
  assert.equal(home.cover.hidden, false);
  assert.equal(home.mark.loading, 'eager');
  assert.deepEqual(home.urls, ['https://mallin-oi.com/?keep=1#mallinoi-push=a']);
  home.step('posts');
  home.step('posts');
  assert.equal(home.progress.value, 50);
  home.step('store');
  assert.equal(home.progress.value, 75);
  assert.equal(home.cover.hidden, false);
  home.step('layout');
  assert.equal(home.progress.value, 100);
  assert.equal(home.cover.hidden, true);
  assert.equal(home.classes.size, 0);
  assert.equal(home.ends(), 1);
  home.expire();
  home.swap();
  assert.equal(home.ends(), 1);
});

test('iOS sends progress to its native cover and ordinary web visits remain visible', () => {
  const ios = launchHome({ ios: true });
  assert.equal(ios.cover.hidden, true);
  for (const step of ['layout', 'store', 'posts']) ios.step(step);
  assert.deepEqual(ios.messages.map(item => item.progress), [50, 75, 100]);
  assert.ok(ios.messages.every(item => item.action === 'homeLaunchProgress'));
  assert.equal(ios.root.dataset.homeLaunch, undefined);
  const browser = launchHome();
  browser.step('store');
  assert.equal(browser.cover.hidden, true);
  assert.equal(browser.root.dataset.homeLaunch, undefined);
  assert.equal(browser.ends(), 0);
});

test('timeout reveals the home and leaves a message in sections still awaiting data', () => {
  const home = launchHome({ android: true });
  home.step('layout');
  home.expire();
  assert.equal(home.cover.hidden, true);
  assert.ok(home.placeholders.every(placeholder => placeholder.textContent.includes('조금 더 걸리고')));
  home.step('posts');
  assert.equal(home.progress.value, 50);
  assert.equal(home.ends(), 1);
});
