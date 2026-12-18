import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile('assets/js/modules/store.js', 'utf8');
const accountCode = source.slice(
  source.indexOf('async function loadMyPickles('),
  source.indexOf('function bindStoreFilter('),
);

const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function harness({
  getUser = () => ({ id: 'a' }),
  authStatus = 'authenticated',
  profile = () => ({ data: { pickles: 120 }, error: null }),
  loadDetails,
} = {}) {
  const window = new EventTarget();
  const document = new EventTarget();
  document.hidden = false;
  const root = { isConnected: true };
  const calls = [];
  const states = [];
  let subscription;
  let unsubscribed = false;
  let timerId = 0;
  const timers = new Map();
  const account = {
    getCurrentUser: async () => getUser(),
    getAuthStatus: () => authStatus,
    loginHref: () => './login.html',
    supabase: {
      auth: {
        onAuthStateChange(callback) {
          subscription = callback;
          return { data: { subscription: { unsubscribe() { unsubscribed = true; } } } };
        },
      },
      from(table) {
        const call = { table };
        const query = {
          select(columns) { call.columns = columns; return query; },
          eq(column, value) { call.userId = value; return query; },
          abortSignal(signal) { call.signal = signal; return query; },
          maybeSingle() { return query; },
          then(resolve, reject) {
            calls.push(call);
            return Promise.resolve().then(() => profile(call)).then(resolve, reject);
          },
        };
        return query;
      },
    },
  };
  const context = vm.createContext({
    window, document, AbortController,
    console: { warn() {}, error() {} },
    STORE_ACCOUNT_TIMEOUT_MS: 12_000,
    STORE_ACCOUNT_RETRY_MS: 1500,
    BEFORE_PJAX_SWAP_EVENT: 'mallin:before-pjax-swap',
    loadStoreAccount: async () => account,
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(`let storeAccountCleanup = null; ${accountCode}`, context);
  context.bindStoreAccount(root, { render: state => states.push(state), loadDetails });

  return {
    states, calls, timers, window, root,
    latest: () => states.at(-1),
    readUser: next => { getUser = next; },
    authStatus: next => { authStatus = next; },
    profile: next => { profile = next; },
    event: (event, userId) => subscription(event, userId ? { user: { id: userId } } : null),
    async runTimer(delay) {
      for (const [id, timer] of [...timers]) {
        if (timer.delay !== delay) continue;
        timers.delete(id);
        timer.callback();
      }
      await settle();
    },
    dispose() { window.dispatchEvent(new Event('mallin:before-pjax-swap')); },
    unsubscribed: () => unsubscribed,
  };
}

test('상점 첫 화면에는 로그인 확인 전부터 로그인 필요 문구를 표시하지 않는다', async () => {
  const html = await readFile('store.html', 'utf8');
  assert.match(html, /id="storeBalanceValue">\s*확인 중/);
  assert.doesNotMatch(html, /id="storeBalanceValue">\s*로그인 필요/);
  assert.equal(html, await readFile('www/store.html', 'utf8'));
  const pending = deferred();
  const h = harness({ profile: () => pending.promise });
  await settle();
  assert.equal(h.latest().status, 'checking');
  pending.resolve({ data: { pickles: 0 } });
  await settle();
  assert.equal(h.latest().status, 'ready');
  assert.equal(h.latest().balance, 0);
  h.dispose();
});

test('실제로 로그아웃한 경우에만 로그인 안내를 표시하고 피클 조회를 하지 않는다', async () => {
  const h = harness({ getUser: () => null, authStatus: 'anonymous' });
  await settle();
  assert.equal(h.latest().status, 'anonymous');
  assert.equal(h.calls.length, 0);
  h.dispose();
});

test('인증 확인이 지연되면 자동으로 한 번 다시 확인하고 정상 잔액을 표시한다', async () => {
  const h = harness({ getUser: () => null, authStatus: 'loading' });
  await settle();
  assert.equal(h.latest().status, 'unavailable');
  h.readUser(() => ({ id: 'a' }));
  h.authStatus('authenticated');
  await h.runTimer(1500);
  assert.equal(h.latest().status, 'ready');
  assert.equal(h.latest().balance, 120);
  assert.ok(!h.states.some(state => state.status === 'anonymous'));
  h.dispose();
});

test('인증 이벤트에 계정이 있지만 접근 확인이 끝나지 않았다면 로그인 안내를 보류한다', async () => {
  const pending = deferred();
  const h = harness({ getUser: () => pending.promise, authStatus: 'anonymous' });
  await settle();
  h.event('INITIAL_SESSION', 'a');
  pending.resolve(null);
  await settle();
  assert.equal(h.latest().status, 'unavailable');
  assert.equal(h.calls.length, 0);
  h.readUser(() => ({ id: 'a' }));
  h.authStatus('authenticated');
  h.event('SIGNED_IN', 'a');
  await h.runTimer(0);
  assert.equal(h.latest().balance, 120);
  h.dispose();
});

test('조회 오류와 누락된 프로필은 실제 0피클이나 로그아웃으로 처리하지 않는다', async () => {
  for (const reply of [{ error: new Error('offline') }, { data: null }]) {
    const h = harness({ profile: () => reply });
    await settle();
    assert.equal(h.latest().status, 'unavailable');
    await h.runTimer(1500);
    assert.equal(h.latest().status, 'unavailable');
    assert.equal(h.timers.size, 0);
    h.profile(() => ({ data: { pickles: 450 } }));
    h.window.dispatchEvent(new Event('online'));
    await h.runTimer(0);
    assert.equal(h.latest().balance, 450);
    h.dispose();
  }
});

test('조회 제한 시간을 지나면 이전 요청을 중단하고 늦은 응답이 새 잔액을 덮지 못한다', async () => {
  const pending = deferred();
  const h = harness({ profile: () => pending.promise });
  await settle();
  await h.runTimer(12_000);
  assert.equal(h.latest().status, 'unavailable');
  assert.equal(h.calls[0].signal.aborted, true);
  h.profile(() => ({ data: { pickles: 987 } }));
  await h.runTimer(1500);
  assert.equal(h.latest().balance, 987);
  pending.resolve({ data: { pickles: 1 } });
  await settle();
  assert.equal(h.latest().balance, 987);
  h.dispose();
});

test('처음 계정 변경 또는 로그아웃이 조회 중 발생하면 이전 계정의 잔액을 표시하지 않는다', async () => {
  const oldUser = deferred();
  const h = harness({ getUser: () => oldUser.promise });
  await settle();
  h.readUser(() => ({ id: 'b' }));
  h.event('SIGNED_IN', 'b');
  await h.runTimer(0);
  assert.equal(h.latest().user.id, 'b');
  oldUser.resolve({ id: 'a' });
  await settle();
  assert.ok(!h.calls.some(call => call.userId === 'a'));

  const pending = deferred();
  h.profile(() => pending.promise);
  h.window.dispatchEvent(new Event('pickle-balance-changed'));
  await h.runTimer(0);
  h.readUser(() => null);
  h.authStatus('anonymous');
  h.event('SIGNED_OUT');
  assert.equal(h.latest().status, 'checking');
  await h.runTimer(0);
  pending.resolve({ data: { pickles: 500 } });
  await settle();
  assert.equal(h.latest().status, 'anonymous');
  h.dispose();
});

test('같은 계정의 정상 토큰 갱신은 잔액을 반복 조회하지 않고 페이지 이탈 시 구독을 정리한다', async () => {
  const h = harness();
  await settle();
  h.event('TOKEN_REFRESHED', 'a');
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.length, 1);
  h.dispose();
  assert.equal(h.unsubscribed(), true);
  h.window.dispatchEvent(new Event('pickle-balance-changed'));
  assert.equal(h.timers.size, 0);
});

test('상품의 보유 정보 조회에 실패하면 구매 가능한 상태를 만들지 않는다', async () => {
  let failed = true;
  const h = harness({
    loadDetails(account, userId) {
      assert.equal(userId, 'a');
      if (failed) throw new Error('ownership lookup failed');
      return { ownedIds: new Set(['emo-test']) };
    },
  });
  await settle();
  assert.equal(h.latest().status, 'unavailable');
  failed = false;
  await h.runTimer(1500);
  assert.equal(h.latest().status, 'ready');
  assert.equal(h.latest().details.ownedIds.has('emo-test'), true);
  h.dispose();
});
