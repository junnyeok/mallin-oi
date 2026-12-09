import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const moduleUrl = 'https://mallin-oi.com/assets/js/modules/site-app-download-popup.js';
const source = readFileSync(new URL('../assets/js/modules/site-app-download-popup.js', import.meta.url), 'utf8')
  .replace('export async function', 'async function')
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

test('PC와 태블릿 웹은 앱 설치 안내의 스타일이나 팝업을 불러오지 않는다', async () => {
  for (const navigator of [
    { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/145.0' },
    { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605', platform: 'MacIntel', maxTouchPoints: 5 },
    { userAgent: 'Mozilla/5.0 (iPad; CPU OS 26_0) Mobile/15E148 Safari/604' },
    { userAgent: 'Mozilla/5.0 (Linux; Android 16; Tablet) Chrome/145.0 Safari/537.36' },
  ]) {
    const result = await openPage(navigator);
    assert.equal(result.html, '');
    assert.equal(result.stylesheetLoads, 0);
  }
});

test('iPhone 및 Android 휴대폰 웹은 각 기기의 설치 링크만 보인다', async () => {
  const iphone = await openPage({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) Mobile/15E148 Safari/604' });
  assert.match(iphone.html, /apps\.apple\.com/);
  assert.doesNotMatch(iphone.html, /play\.google\.com/);
  const android = await openPage({ userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0' });
  assert.match(android.html, /play\.google\.com/);
  assert.doesNotMatch(android.html, /apps\.apple\.com/);
  const hints = await openPage({
    userAgent: 'Mozilla/5.0 Chrome/145.0',
    userAgentData: { platform: 'Android', mobile: true },
  });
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
