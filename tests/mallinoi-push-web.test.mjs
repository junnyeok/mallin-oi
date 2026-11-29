import assert from 'node:assert/strict';
import test from 'node:test';
import { disconnectNativePush, initNativePush, prepareAndroidPush } from '../assets/js/modules/native-push.js';

const code = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const installationId = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const proof = 'cccccccc-3333-4333-8333-cccccccccccc';
const bindingKey = 'mallin:native-push-binding:v1';
const pairKey = 'mallin:android-push-pair:v1';
const session = { user: { id: 'test-account' } };
const settle = () => new Promise(resolve => setTimeout(resolve, 15));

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

test('an Android web link needs the native app and a confirmed binding before it is recorded', async () => {
  const fragment = encodeURIComponent('mallinoi-push=' + code + '&installation=' + installationId);
  const browser = browserFor('https://mallin-oi.com/#' + fragment);
  const methods = [];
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
  assert.ok(!methods.includes('claim_mallinoi_push_device'));
});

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
