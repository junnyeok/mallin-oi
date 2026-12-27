import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { disconnectNativePush, initNativePush, nativePushIsRelevant, prepareAndroidPush } from '../assets/js/modules/native-push.js';

const code = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const installationId = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const proof = 'cccccccc-3333-4333-8333-cccccccccccc';
const bindingKey = 'mallin:native-push-binding:v1';
const pairKey = 'mallin:android-push-pair:v1';
const session = { user: { id: 'test-account' } };
const settle = () => new Promise(resolve => setTimeout(resolve, 15));

test('the legacy notification page forwards only exact chat targets', async () => {
  const pages = await Promise.all(['../notifications.html', '../www/notifications.html']
    .map(file => readFile(new URL(file, import.meta.url), 'utf8')));
  for (const html of pages) {
    const script = html.match(/<script id="chat-notification-route">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(script);
    const redirected = (search, hash = '') => {
      const calls = [];
      runInNewContext(script, { location: { search, hash, replace: path => calls.push(path) } });
      return calls;
    };
    const route = '?chatRoom=' + code;
    const chat = './chat.html?room=' + code;
    assert.deepEqual(redirected(route), [chat]);
    const rawPair = 'mallinoi-push=' + proof + '&installation=' + installationId;
    for (const fragment of [rawPair, encodeURIComponent(rawPair)]) {
      assert.deepEqual(redirected(route, '#' + fragment), [chat + '#' + fragment]);
    }
    assert.deepEqual(redirected(route, '#access_token=unexpected'), [chat]);
    for (const invalid of ['', '?page=2', '?chatRoom=invalid', route + '&next=//example.invalid', route + '&chatRoom=' + code]) {
      assert.deepEqual(redirected(invalid), []);
    }
  }
});

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

class Element extends EventTarget {
  children = [];
  setAttribute() {}
  append(...children) { this.children.push(...children); }
  prepend(child) { this.children.unshift(child); }
  remove() { this.removed = true; }
}

function browserFor(url) {
  const browser = {
    location: new URL(url),
    history: { replaceState: (_, __, clean) => { browser.location = new URL(clean); } },
    localStorage: storage(),
    sessionStorage: storage(),
    setTimeout: (fn, delay) => setTimeout(fn, Math.min(delay, 5)),
    document: new EventTarget(),
  };
  browser.document.body = new Element();
  browser.document.createElement = () => new Element();
  browser.document.visibilityState = 'visible';
  return browser;
}

test('captures only exact Android app fragments on the trusted site', () => {
  const trusted = browserFor('https://mallin-oi.com/?context=1#mallinoi-push=' + code + '&installation=' + installationId);
  prepareAndroidPush(trusted);
  assert.equal(trusted.location.href, 'https://mallin-oi.com/?context=1');
  assert.equal(JSON.parse(trusted.sessionStorage.getItem(pairKey)).pairCode, code);

  const foreign = browserFor('https://other.test/#mallinoi-push=' + code + '&installation=' + installationId);
  prepareAndroidPush(foreign);
  assert.equal(foreign.sessionStorage.getItem(pairKey), null);

  const repeated = browserFor('https://mallin-oi.com/#mallinoi-push=' + code + '&mallinoi-push=' + code);
  prepareAndroidPush(repeated);
  assert.equal(repeated.sessionStorage.getItem(pairKey), null);
});

test('recognizes the percent-encoded Android fragment and rejects malformed input', () => {
  const encoded = encodeURIComponent('mallinoi-push=' + code + '&installation=' + installationId);
  const trusted = browserFor('https://mallin-oi.com/#' + encoded);
  prepareAndroidPush(trusted);
  assert.equal(trusted.location.hash, '');
  assert.equal(JSON.parse(trusted.sessionStorage.getItem(pairKey)).installationId, installationId);

  const malformed = browserFor('https://mallin-oi.com/#' + encoded + '%');
  prepareAndroidPush(malformed);
  assert.equal(malformed.location.hash, '');
  assert.equal(malformed.sessionStorage.getItem(pairKey), null);
});

for (const nativeWebView of [false, true]) {
test(`${nativeWebView ? 'Android WebView' : 'Android web link'} needs native confirmation before recording a binding`, async () => {
  const fragment = encodeURIComponent('mallinoi-push=' + code + '&installation=' + installationId);
  const browser = browserFor('https://mallin-oi.com/#' + fragment);
  const methods = [];
  if (nativeWebView) browser.webkit = { messageHandlers: { mallinoiSite: {
    platform: 'android',
    async postMessage() { assert.fail('Android must not call the iOS pushState bridge'); },
  } } };
  let attached = false;
  const supabase = {
    auth: { onAuthStateChange() {} },
    async rpc(name, params) {
      methods.push(name);
      if (name === 'is_mallinoi_push_device_linked') {
        assert.equal(params.p_installation_id, installationId);
        return { data: attached };
      }
      assert.equal(name, 'stage_android_mallinoi_push_pairing');
      assert.equal(params.p_pair_code, code);
      return { data: { installation_id: installationId, claim_proof: proof } };
    },
  };
  initNativePush({ supabase, getCurrentSession: async () => session }, browser);
  await settle();
  const banner = browser.document.body.children[0];
  const link = banner.children[1];
  assert.match(link.href, /^intent:\/\/push-pair\?/);
  assert.match(link.href, /package=com\.mallinoi\.site/);
  assert.equal(browser.localStorage.getItem(bindingKey), null);
  link.dispatchEvent(new Event('click'));
  assert.equal(browser.localStorage.getItem(bindingKey), null);
  attached = true;
  browser.document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.deepEqual(JSON.parse(browser.localStorage.getItem(bindingKey)), { userId: session.user.id, installationId });
  assert.ok(methods.includes('stage_android_mallinoi_push_pairing'));
  assert.ok(!methods.includes('claim_mallinoi_push_device'));
});
}

test('iOS pairs once for an authenticated browser and revokes before logout', async () => {
  const browser = browserFor('https://mallin-oi.com/');
  const calls = [];
  browser.webkit = { messageHandlers: { mallinoiSite: { async postMessage(message) {
    calls.push(message.action);
    return { pairCode: code };
  } } } };
  const supabase = {
    auth: { onAuthStateChange() {} },
    async rpc(name, params) {
      calls.push(name);
      if (name === 'claim_mallinoi_push_device') {
        assert.equal(params.p_pair_code, code);
        return { data: installationId };
      }
      assert.equal(name, 'unregister_mallinoi_push_device');
      assert.equal(params.p_installation_id, installationId);
      return {};
    },
  };
  initNativePush({ supabase, getCurrentSession: async () => session }, browser);
  await settle();
  await disconnectNativePush(supabase, browser);
  assert.deepEqual(calls, ['pushState', 'claim_mallinoi_push_device', 'unregister_mallinoi_push_device']);
  assert.equal(browser.localStorage.getItem(bindingKey), null);
});



const nextCode = 'dddddddd-4444-4444-8444-dddddddddddd';
function nativePairFixture({ initialSession = session, linked = false, nativeState = { pairCode: code, installationId }, stageError = null } = {}) {
  const browser = browserFor('https://mallin-oi.com/');
  const calls = [];
  let account = initialSession;
  let state = nativeState;
  let confirmed = linked;
  let authChange;
  browser.webkit = { messageHandlers: { mallinoiSite: { platform: 'android',
    async postMessage(message) {
      calls.push(message);
      assert.notEqual(message.action, 'pushState');
      return message.action === 'androidPushState' ? state : true;
    },
  } } };
  const supabase = {
    auth: { onAuthStateChange(callback) { authChange = callback; } },
    async rpc(name, params) {
      calls.push({ name, params });
      if (name === 'is_mallinoi_push_device_linked') return { data: confirmed };
      if (name === 'unregister_mallinoi_push_device') return {};
      assert.equal(name, 'stage_android_mallinoi_push_pairing');
      if (stageError && params.p_pair_code === code) return { error: { message: stageError } };
      return { data: { installation_id: installationId, claim_proof: proof } };
    },
  };
  return { browser, calls, supabase,
    start() { initNativePush({ supabase, getCurrentSession: async () => account }, browser); },
    change(event, next) { account = next; authChange(event, next); },
    confirm() { confirmed = true; },
    setNativeState(value) { state = value; },
  };
}

for (const expired of [false, true]) {
  test(`Android WebView requests pairing on demand for a ${expired ? 'expired' : 'missing'} launch fragment`, async () => {
    const fixture = nativePairFixture();
    const { browser, calls } = fixture;
    if (expired) browser.sessionStorage.setItem(pairKey, JSON.stringify({ pairCode: nextCode, installationId, expiresAt: Date.now() - 1 }));
    assert.equal(nativePushIsRelevant(browser), true);
    fixture.start();
    await settle();
    assert.deepEqual(calls.map(call => call.action ?? call.name), ['androidPushState', 'is_mallinoi_push_device_linked', 'stage_android_mallinoi_push_pairing']);
    const link = browser.document.body.children[0].children[1];
    assert.match(link.href, new RegExp(`code=${code}`));
    assert.equal(browser.localStorage.getItem(bindingKey), null);
    link.dispatchEvent(new Event('click'));
    fixture.confirm();
    browser.document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.deepEqual(JSON.parse(browser.localStorage.getItem(bindingKey)), { userId: session.user.id, installationId });
    assert.ok(!calls.some(call => call.name === 'claim_mallinoi_push_device'));
    assert.equal(calls.filter(call => call.action === 'androidPushState').length, 1);
  });
}

test('Android WebView checks existing bindings before requesting native pairing', async () => {
  const fixture = nativePairFixture({ linked: true });
  fixture.browser.localStorage.setItem(bindingKey, JSON.stringify({ userId: session.user.id, installationId }));
  fixture.start();
  await settle();
  assert.deepEqual(fixture.calls, [{ name: 'is_mallinoi_push_device_linked', params: { p_installation_id: installationId } }]);
  fixture.change('SIGNED_IN', session);
  fixture.browser.document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(fixture.calls.length, 1);
});

test('Android WebView only checks the same installation once during a fresh pairing refresh', async () => {
  const fixture = nativePairFixture();
  fixture.browser.localStorage.setItem(bindingKey, JSON.stringify({ userId: session.user.id, installationId }));
  fixture.start();
  await settle();
  assert.deepEqual(fixture.calls.map(call => call.action ?? call.name), ['is_mallinoi_push_device_linked', 'androidPushState', 'stage_android_mallinoi_push_pairing']);
});

test('Android WebView requests a new native pairing when a signed out user signs in again', async () => {
  const fixture = nativePairFixture({ initialSession: null });
  fixture.start();
  await settle();
  assert.deepEqual(fixture.calls, []);
  fixture.change('SIGNED_IN', session);
  await settle();
  assert.equal(fixture.calls[0].action, 'androidPushState');
  assert.equal(fixture.calls[0].forceNewPair, false);
  fixture.change('SIGNED_OUT', null);
  assert.equal(fixture.browser.sessionStorage.getItem(pairKey), null);
  fixture.setNativeState({ pairCode: nextCode, installationId });
  fixture.change('SIGNED_IN', session);
  await settle();
  const nativeCalls = fixture.calls.filter(call => call.action === 'androidPushState');
  assert.equal(nativeCalls.length, 2);
  assert.equal(nativeCalls[1].forceNewPair, true);
  assert.match(fixture.browser.document.body.children[0].children[1].href, new RegExp(`code=${nextCode}`));
});

test('Android WebView recovers only once when the launch code was staged to a prior session', async () => {
  const fixture = nativePairFixture({ nativeState: { pairCode: nextCode, installationId }, stageError: 'PUSH_PAIRING_ALREADY_STAGED' });
  fixture.browser.location.hash = 'mallinoi-push=' + code + '&installation=' + installationId;
  fixture.start();
  await settle();
  assert.deepEqual(fixture.calls.map(call => call.action ?? call.name), ['is_mallinoi_push_device_linked', 'stage_android_mallinoi_push_pairing', 'androidPushState', 'is_mallinoi_push_device_linked', 'stage_android_mallinoi_push_pairing']);
  assert.deepEqual(fixture.calls[2], { action: 'androidPushState', forceNewPair: true });
  assert.match(fixture.browser.document.body.children[0].children[1].href, new RegExp(`code=${nextCode}`));
});

test('Android WebView avoids repeated requests after permission denial and retries when settings allow notifications', async () => {
  const fixture = nativePairFixture({ nativeState: null });
  fixture.start();
  await settle();
  fixture.change('SIGNED_IN', session);
  fixture.browser.document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.deepEqual(fixture.calls, [{ action: 'androidPushState', forceNewPair: false }]);
  fixture.setNativeState({ pairCode: code, installationId });
  fixture.browser.document.dispatchEvent(new CustomEvent('mallin:push-state-changed', { detail: { enabled: true } }));
  await settle();
  assert.equal(fixture.calls.filter(call => call.action === 'androidPushState').length, 2);
  assert.equal(fixture.browser.document.body.children.length, 1);
  fixture.browser.document.dispatchEvent(new CustomEvent('mallin:push-state-changed', { detail: { enabled: false } }));
  assert.equal(fixture.browser.document.body.children[0].removed, true);
  assert.equal(fixture.browser.sessionStorage.getItem(pairKey), null);
});

test('Android WebView logout disconnects native installation even without a local binding', async () => {
  const fixture = nativePairFixture();
  await disconnectNativePush(fixture.supabase, fixture.browser);
  assert.deepEqual(fixture.calls, [{ action: 'androidPushDisconnect' }]);
  fixture.browser.localStorage.setItem(bindingKey, JSON.stringify({ userId: session.user.id, installationId }));
  await disconnectNativePush(fixture.supabase, fixture.browser);
  assert.ok(fixture.calls.some(call => call.name === 'unregister_mallinoi_push_device'));
  assert.equal(fixture.calls.filter(call => call.action === 'androidPushDisconnect').length, 2);
  assert.equal(fixture.browser.localStorage.getItem(bindingKey), null);
});
