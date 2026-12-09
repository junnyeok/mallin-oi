import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { getPhonePlatform } from '../assets/js/modules/site-app-download-popup.js';

const moduleUrl = 'https://mallin-oi.com/assets/js/modules/site-app-download-popup.js';
const source = readFileSync(new URL('../assets/js/modules/site-app-download-popup.js', import.meta.url), 'utf8')
  .replace(/^export /gm, '')
  .replaceAll('import.meta.url', 'moduleUrl');

async function openPage(navigator, search = '') {
  const storage = new Map();
  const main = { isConnected: true };
  let shown;
  let stylesheetLoads = 0;
  const document = {
    getElementById: () => null,
    querySelector: () => main,
    head: { append(link) { stylesheetLoads++; link.onload(); } },
    body: { append(dialog) { shown = dialog; } },
    createElement(tag) {
      if (tag === 'link') {
        return { addEventListener(event, listener) { if (event === 'load') this.onload = listener; } };
      }
      return {
        showModal() {},
        setAttribute() {},
        addEventListener() {},
        querySelector: () => ({ addEventListener() {} }),
        querySelectorAll: () => [],
      };
    },
  };
  const window = {
    location: { href: `https://mallin-oi.com/index.html${search}` },
    history: { replaceState(_state, _title, url) { window.location.href = url.href; } },
    sessionStorage: { getItem: (name) => storage.get(name), setItem: (name, value) => storage.set(name, value) },
    localStorage: { getItem: () => null },
    matchMedia: () => ({ matches: false }),
  };

  const init = runInNewContext(`${source}\ninitSiteAppDownloadPopup;`, { document, window, navigator, URL, moduleUrl });
  await init();
  return { html: shown?.innerHTML || '', stylesheetLoads, url: window.location.href };
}

const desktopsAndTablets = [
  { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/145.0' },
  { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605', platform: 'MacIntel', maxTouchPoints: 5 },
  { userAgent: 'Mozilla/5.0 (iPad; CPU OS 26_0) Mobile/15E148 Safari/604' },
  { userAgent: 'Mozilla/5.0 (Linux; Android 16; Tablet) Chrome/145.0 Safari/537.36' },
  {
    userAgent: 'Mozilla/5.0 (Linux; Android 16) Mobile Chrome/145.0',
    userAgentData: { platform: 'Android', mobile: false },
  },
];
const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) Mobile/15E148 Safari/604' };
const android = { userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0' };
const androidWithHints = {
  userAgent: 'Mozilla/5.0 Chrome/145.0',
  userAgentData: { platform: 'Android', mobile: true },
};

test('PC와 태블릿 웹은 앱 설치 안내의 스타일이나 팝업을 불러오지 않는다', async () => {
  for (const navigator of desktopsAndTablets) {
    const result = await openPage(navigator);
    assert.equal(result.html, '');
    assert.equal(result.stylesheetLoads, 0);
  }
});

test('iPhone 및 Android 휴대폰 웹은 각 기기의 설치 링크만 보인다', async () => {
  const ios = await openPage(iphone);
  assert.match(ios.html, /apps\.apple\.com/);
  assert.doesNotMatch(ios.html, /play\.google\.com/);
  const legacyAndroid = await openPage(android);
  assert.match(legacyAndroid.html, /play\.google\.com/);
  assert.doesNotMatch(legacyAndroid.html, /apps\.apple\.com/);
  const hints = await openPage(androidWithHints);
  assert.match(hints.html, /play\.google\.com/);
});

test('설치한 앱에서 열린 경우 휴대폰에서도 안내를 생략하고 진입 표시를 정리한다', async () => {
  const result = await openPage(
    { userAgent: 'Mozilla/5.0 (Linux; Android 16) Mobile Chrome/145.0' },
    '?_app_launch=android',
  );
  assert.equal(result.html, '');
  assert.equal(result.stylesheetLoads, 0);
  assert.equal(result.url, 'https://mallin-oi.com/index.html');
});

const calendarSource = readFileSync(new URL('../assets/js/modules/calendar-app-download-popup.js', import.meta.url), 'utf8')
  .replace(/^import .*;$/gm, '')
  .replace(/^export /gm, '');

function openCalendarPage(navigator, { page = 'calendar-study', search = '', native = false } = {}) {
  const storage = { getItem: () => null };
  const links = [];
  const popups = [];
  const document = {
    getElementById: () => null,
    body: { dataset: { page }, append(popup) { popups.push(popup); } },
    addEventListener() {},
    createElement(tag) {
      const element = {
        setAttribute() {},
        addEventListener() {},
        append() {},
        querySelector: () => null,
      };
      if (tag === 'a') links.push(element);
      return element;
    },
  };
  const window = {
    location: { search },
    setTimeout() {},
    Capacitor: { isNativePlatform: () => native },
  };
  const init = runInNewContext(`${calendarSource}\ninitCalendarAppDownloadPopup;`, {
    document, window, navigator, URLSearchParams,
    sessionStorage: storage, localStorage: storage,
    getPhonePlatform: () => getPhonePlatform(navigator),
  });
  init();
  return { links, popups };
}

test('캘린더 자동 설치 안내는 PC와 태블릿에서는 나타나지 않는다', () => {
  for (const navigator of desktopsAndTablets) {
    const { links, popups } = openCalendarPage(navigator);
    assert.equal(popups.length, 0);
    assert.equal(links.length, 0);
  }
});

test('휴대폰의 네 캘린더 웹 화면에서 자동 설치 안내가 뜨고 기존 스토어 링크가 연결된다', () => {
  for (const navigator of [iphone, android, androidWithHints]) {
    for (const page of ['calendar-study', 'calendar-work', 'calendar-event', 'calendar-groups']) {
      const { links, popups } = openCalendarPage(navigator, { page });
      assert.equal(popups.length, 1);
      assert.equal(links.length, 2);
      assert.match(links[0].href, /apps\.apple\.com.*id6774468038/);
      assert.match(links[1].href, /play\.google\.com.*com\.mallinoi\.calendar/);
    }
  }
});

test('휴대폰에서도 캘린더 앱 환경이나 다른 사이트 화면에서는 캘린더 설치 안내를 생략한다', () => {
  assert.equal(openCalendarPage(iphone, { search: '?app=calendar' }).popups.length, 0);
  assert.equal(openCalendarPage(android, { native: true }).popups.length, 0);
  assert.equal(openCalendarPage(iphone, { page: 'home' }).popups.length, 0);
});
