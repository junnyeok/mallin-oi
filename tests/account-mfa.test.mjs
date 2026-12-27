import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { hasSecondFactor, hasNativeSecondFactor, restoreSecondFactor, usesEmailMfa, sessionAllowsAccess, mfaEnabled, safeMfaReturn, sessionClaims } from '../assets/js/modules/mfa-session.js';

const claims = (aal, sub = 'member') => ({
  access_token: 'test.' + Buffer.from(JSON.stringify({ aal, sub, session_id: 'session' })).toString('base64url') + '.test',
  user: { id: 'member', app_metadata: { mallinoi_mfa_method: 'totp' } },
});

test('primary and malformed sessions never count as completed second factors', () => {
  assert.equal(hasSecondFactor(claims('aal1')), false);
  assert.equal(hasSecondFactor(claims('aal2', 'another-member')), false);
  assert.equal(hasSecondFactor({ user: { id: 'member' } }), false);
  assert.equal(hasSecondFactor(claims('aal2')), true);
});

test('optional protection follows verified enrollment, never pending QR setups or editable profile fields', () => {
  const session = claims('aal1');
  session.user.app_metadata = {mallinoi_auth: {kind: 'social'}};
  session.user.user_metadata = {mallinoi_mfa_method: 'totp'};
  session.user.factors = [{status: 'unverified'}];
  assert.equal(mfaEnabled(session.user), false);
  assert.equal(sessionAllowsAccess(session), true);
  session.user.factors[0].status = 'verified';
  assert.equal(sessionAllowsAccess(session), false);
  session.user.factors = [];
  session.user.app_metadata = {mallinoi_mfa_method: 'email'};
  assert.equal(sessionAllowsAccess(session), false);
  assert.equal(sessionAllowsAccess(null), false);
});

test('post-verification destinations stay on site and discard callback credentials', () => {
  const base = 'https://member.test/account/mfa.html';
  for (const url of ['https://other.test', '//other.test', 'https://member.test//other.test',
    'javascript:alert(1)', '/account/mfa.html', '/account/social-callback.html#request=secret']) {
    assert.equal(safeMfaReturn(url, base, '/index.html'), '/index.html');
  }
  assert.equal(safeMfaReturn('/account/reset-password.html?app=calendar&code=secret#access_token=secret', base, '/'), '/account/reset-password.html?app=calendar');
  assert.equal(safeMfaReturn('/post.html?id=4#comments', base, '/'), '/post.html?id=4#comments');
});

const startupSource = (await readFile(new URL('../assets/js/main.js', import.meta.url), 'utf8'))
  .replace(/\bimport\(/g, 'mockModule(')
  .replace(/^export /gm, '');

function startupFixture(page, routePendingSecondFactor, loginForm = null, { appLaunch = false } = {}) {
  const calls = [];
  const auth = {
    routePendingSecondFactor,
    initAuthUI(options) { if (appLaunch) calls.push(options.updateHeader ? 'awaitHeader' : 'deferHeader'); },
    updateAuthUI() {},
  };
  const mockModule = async specifier => {
    if (specifier.split('?')[0].endsWith('/auth-store.js')) return auth;
    if (specifier.split('?')[0].endsWith('/posts-ui.js')) calls.push('downloadPostsModule');
    return new Proxy({}, {
      get: (_, method) => method === 'then' ? undefined : () => { calls.push(method); },
    });
  };
  const start = runInNewContext(startupSource + "\n() => runSafe('startup', initApp)", {
    mockModule, URLSearchParams, CustomEvent,
    console: { error() {} },
    sessionStorage: { getItem: () => null },
    window: { location: new URL('https://mallin-oi.com/' + page + '.html') },
    document: {
      readyState: 'loading',
      addEventListener() {},
      body: { dataset: { page } },
      querySelector: selector => appLaunch && ['main', '#latestList, #careerBestList'].includes(selector)
        ? { isConnected: true } : null,
      getElementById: id => id === 'loginForm' ? loginForm : null,
      dispatchEvent(event) { calls.push(event.detail); },
      documentElement: { classList: { contains: () => false }, dataset: appLaunch ? { homeLaunch: 'true' } : {} },
    },
  });
  return { calls, start: start() };
}

test('home controls and login form start while MFA recovery is pending', async () => {
  let finish;
  const pendingRoute = new Promise(resolve => { finish = resolve; });
  const home = startupFixture('home', () => pendingRoute);
  const login = startupFixture('login', () => pendingRoute);

  await new Promise(setImmediate);
  finish(false);
  assert.ok(home.calls.includes('initLayoutIncludes'));
  assert.ok(home.calls.includes('initScrollButtons'));
  assert.ok(home.calls.includes('initPickleStatus'));
  assert.ok(login.calls.includes('initLogin'));
  await Promise.all([home.start, login.start]);
});

test('app home prepares the catalog and downloads posts code during MFA without reading posts early', async () => {
  let finish;
  const pendingRoute = new Promise(resolve => { finish = resolve; });
  const home = startupFixture('home', () => pendingRoute, null, { appLaunch: true });

  await new Promise(setImmediate);
  assert.ok(home.calls.includes('initStore'));
  assert.ok(home.calls.includes('downloadPostsModule'));
  assert.equal(home.calls.includes('initPostsUI'), false);
  finish(false);
  await home.start;
  assert.ok(home.calls.includes('deferHeader'));
  assert.ok(home.calls.includes('initPostsUI'));
});

test('a rejected MFA recovery leaves home controls and the login form usable', async () => {
  const failRecovery = async () => { throw new Error('auth connection unavailable'); };
  const home = startupFixture('home', failRecovery);
  const login = startupFixture('login', failRecovery);

  await Promise.all([home.start, login.start]);
  await new Promise(setImmediate);
  assert.ok(home.calls.includes('initScrollButtons'));
  assert.ok(home.calls.includes('initPickleStatus'));
  assert.ok(login.calls.includes('initLogin'));
});

test('public controls mount while protected page initialization still waits for MFA routing', async () => {
  for (const redirected of [true, false]) {
    let finish;
    const pendingRoute = new Promise(resolve => { finish = resolve; });
    const page = startupFixture('write', () => pendingRoute);

    await new Promise(setImmediate);
    finish(redirected);
    assert.ok(page.calls.includes('initScrollButtons'));
    assert.equal(page.calls.includes('initWrite'), false);
    await page.start;
    assert.equal(page.calls.includes('initWrite'), !redirected);
  }
});

const appModeSource = (await readFile(new URL('../assets/js/modules/app-calendar-mode.js', import.meta.url), 'utf8'))
  .replace(/^export /gm, '');

const authSource = (await readFile(new URL('../assets/js/modules/auth-store.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*?from '[^']+';\n/gm, '').replace(/^export /gm, '');

function calendarModeFor(window) {
  return runInNewContext(appModeSource + '\nisCalendarAppMode', { window, URLSearchParams });
}

test('stale calendar state cannot take over site login, while app sign-in keeps its own destinations', () => {
  const staleStorage = { getItem: () => 'calendar' };
  for (const [url, app] of [
    ['https://mallin-oi.com/login.html?app=calendar', false],
    ['https://mallin-oi.com/mypage.html', false],
    ['capacitor://localhost/login.html', true],
    ['https://localhost/account/mfa.html?app=calendar', true],
    ['http://127.0.0.1:5500/account/mfa.html?app=calendar', true],
  ]) {
    const location = new URL(url);
    const window = { location, addEventListener() {} };
    if (location.protocol === 'capacitor:') window.Capacitor = { isNativePlatform: () => true };
    const routes = runInNewContext(authSource + '\n({ homeHref, loginHref, mypageHref })', {
      window, URL, URLSearchParams, sessionStorage: staleStorage,
      isCalendarAppMode: calendarModeFor(window),
    });
    assert.equal(routes.homeHref(), app ? '/app-calendar.html?app=calendar' : '/index.html');
    assert.equal(routes.loginHref(), app ? '/login.html?app=calendar' : '/login.html');
    assert.equal(routes.mypageHref(), app ? '/mypage.html?app=calendar' : '/mypage.html');
  }
});

test('startup MFA routing does not interrupt an email login submitted during recovery', async () => {
  for (const submitted of [true, false]) {
    let finish;
    const sessionReady = new Promise(resolve => { finish = resolve; });
    const navigations = [];
    const location = new URL('https://mallin-oi.com/login.html?redirect=/post.html');
    location.replace = href => navigations.push(href);
    const form = { dataset: {} };
    const getLoginForm = selector => ['loginForm', '#loginForm'].includes(selector) ? form : null;
    const route = runInNewContext(authSource + '\nroutePendingSecondFactor', {
      location, URL, URLSearchParams,
      isCalendarAppMode: calendarModeFor({ location }),
      window: { location, addEventListener() {} },
      document: {
        body: { dataset: { page: 'login' } },
        documentElement: { classList: { contains: () => false } },
        getElementById: getLoginForm,
        querySelector: getLoginForm,
      },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      supabase: { auth: { getSession: () => sessionReady } },
      restoreSecondFactor, safeMfaReturn, sessionAllowsAccess, sessionClaims, usesEmailMfa,
    });

    const login = startupFixture('login', route, form);
    await new Promise(setImmediate);
    if (submitted) form.dataset.loginSubmitted = 'true';
    finish({ data: { session: claims('aal1') }, error: null });
    await login.start;
    assert.deepEqual(navigations, submitted ? [] : ['/account/mfa.html']);
  }
});

const loginSource = (await readFile(new URL('../assets/js/modules/login.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*?from '[^']+';\n/gm, '').replace(/^export /gm, '');

function passwordLoginFixture(signInWithPassword) {
  const button = { disabled: true };
  const password = { value: 'fixture-password' };
  const message = { textContent: '로그인을 준비하고 있어.', style: {} };
  let onSubmit;
  const form = {
    dataset: {},
    querySelector: () => button,
    addEventListener(type, listener) {
      assert.equal(type, 'submit');
      assert.equal(button.disabled, true);
      onSubmit = listener;
    },
  };
  const elements = {
    loginForm: form,
    loginId: { value: 'member@example.test' },
    loginPw: password,
    loginMsg: message,
    rememberLogin: { checked: true },
  };
  const policies = [], destinations = [];
  const timers = new Map();
  const initLogin = runInNewContext(loginSource + '\ninitLogin', {
    document: { getElementById: id => elements[id] },
    window: {
      location: new URL('https://member.test/login.html?redirect=/post.html'),
      setTimeout(callback, delay) { timers.set(delay, callback); return delay; },
      clearTimeout(id) { timers.delete(id); },
    },
    URL, URLSearchParams,
    supabase: { auth: { signInWithPassword } },
    isCalendarAppMode: () => false,
    saveRedirect() {},
    saveLoginPolicy: ({ autoLogin }) => policies.push(autoLogin),
    consumeRedirect: fallback => fallback,
    homeHref: () => '/index.html',
    beginSecondFactor: (destination, session) => destinations.push([destination, session]),
    console: { error() {} },
  });
  initLogin();
  const submit = () => {
    let prevented = false;
    const result = onSubmit({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    return result;
  };
  return { button, password, message, policies, destinations, submit, timers };
}

test('the email login button stays disabled until its submit handler is installed', async () => {
  for (const path of ['../login.html', '../www/login.html']) {
    const html = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(html, /<button type="submit" class="login-btn" disabled>/);
  }
});

test('a pending password request blocks duplicate submissions and forwards the session to MFA routing', async () => {
  const session = claims('aal1');
  let finish, signIns = 0;
  const view = passwordLoginFixture(() => {
    signIns++;
    return new Promise(resolve => { finish = resolve; });
  });
  assert.equal(view.button.disabled, false);
  assert.equal(view.message.textContent, '');
  const first = view.submit();
  assert.equal(view.button.disabled, true);
  await view.submit();
  assert.equal(signIns, 1);
  finish({ data: { session }, error: null });
  await first;
  assert.deepEqual(view.destinations, [['/post.html', session]]);
  assert.deepEqual(view.policies, [true]);
  assert.equal(view.password.value, '');
});

test('login failures without navigation keep the form usable for a retry', async () => {
  for (const failedSignIn of [
    async () => { throw new Error('connection lost'); },
    async () => ({ data: { session: null }, error: null }),
    async () => ({ data: { session: null }, error: { code: 'invalid_credentials' } }),
  ]) {
    const session = claims('aal2');
    let attempts = 0;
    const view = passwordLoginFixture(async () =>
      ++attempts === 1 ? failedSignIn() : { data: { session }, error: null });

    await view.submit();
    assert.equal(view.button.disabled, false);
    assert.match(view.message.textContent, /실패|잘못/);
    assert.equal(view.password.value, 'fixture-password');
    assert.deepEqual(view.destinations, []);
    assert.deepEqual(view.policies, []);

    await view.submit();
    assert.deepEqual(view.destinations, [['/post.html', session]]);
  }
});

test('a slow password response and a gateway failure are distinguished from invalid credentials', async () => {
  let respond;
  let attempts = 0;
  const session = claims('aal1');
  const view = passwordLoginFixture(() => {
    attempts++;
    return attempts === 1
      ? new Promise(resolve => { respond = resolve; })
      : Promise.resolve({ data: { session }, error: null });
  });
  const first = view.submit();
  view.timers.get(5000)();
  assert.match(view.message.textContent, /응답을 기다리고/);
  respond({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 504 } });
  await first;
  assert.match(view.message.textContent, /서버에 연결이 지연/);
  assert.equal(view.button.disabled, false);
  assert.equal(view.password.value, 'fixture-password');
  assert.equal(view.timers.size, 0);
  await view.submit();
  assert.deepEqual(view.destinations, [['/post.html', session]]);
  assert.equal(view.timers.size, 0);
});

const source = (await readFile(new URL('../assets/js/modules/mfa.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');

async function fixture(mode, factors, session = claims('aal2'), {
  browser,
  memberMetadata = { mallinoi_auth: { kind: 'social' } },
} = {}) {
  const fields = new Map();
  function field(key) {
    if (!fields.has(key)) fields.set(key, { value: '', hidden: true, textContent: '', isConnected: true,
      add(option) { if (!this.value) this.value = option.value; }, focus() {}, removeAttribute() {} });
    return fields.get(key);
  }
  const form = { isConnected: true, querySelector: key => field(key),
    replaceChildren() { this.querySelector = () => null; } };
  const root = { querySelector: () => form };
  const calls = [], completed = [], emailModes = [];
  const supabase = { auth: {
    getUser: async () => ({ data: { user: { id: 'member', app_metadata: memberMetadata, factors } } }),
    mfa: {
      enroll: async options => { calls.push(options); return { data: { id: 'new', totp: { qr_code: 'data:image/svg+xml,qr', secret: 'test' } } }; },
      challengeAndVerify: async args => {
        calls.push(args);
        return args.code === '123456' ? { data: session } : { error: { code: 'mfa_verification_failed' } };
      },
    },
  } };
  const mount = runInNewContext(source + '\nmountMfa', {
    window: browser,
    mountEmailCode: (_, { mode }) => emailModes.push(mode),
    supabase, hasNativeSecondFactor, usesEmailMfa, Option: class { constructor(_, value) { this.value = value; } }, crypto,
  });
  await mount(root, { userId: 'member', mode, onVerified: id => completed.push(id) });
  const submit = () => form.onsubmit({ preventDefault() {} });
  return { calls, completed, emailModes, root, submit, field: key => field('[data-' + key + ']') };
}

const totp = [{ id: 'first', factor_type: 'totp', status: 'verified' }];
test('setup only succeeds after verifying the newly enrolled authenticator', async () => {
  const view = await fixture('activate', []);
  assert.equal(view.calls.length, 0);
  assert.equal(view.field('setup').hidden, true);
  await view.submit();
  assert.equal(view.calls[0].factorType, 'totp');
  assert.equal(view.field('setup').hidden, false);
  assert.equal(view.field('qr').src, 'data:image/svg+xml,qr');
  assert.equal(view.field('secret').textContent, 'test');
  assert.deepEqual(view.completed, []);
  view.field('code').value = '000000';
  await view.submit();
  assert.deepEqual(view.completed, []);
  view.field('code').value = '123456';
  await view.submit();
  assert.deepEqual(view.completed, ['new']);
  assert.equal(view.field('secret').textContent, '');
});

test('the Android shortcut targets Google Authenticator with its Play Store entry as fallback', () => {
  const mount = runInNewContext(source + '\nmountAuthenticatorShortcut');
  const fields = {};
  const el = key => fields[key] ??= {};
  mount(el, { browser: { navigator: { userAgent: 'Android' } } });
  const play = 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2';
  assert.equal(el('authenticator-app-store').hidden, true);
  assert.equal(el('authenticator-google-play').href, play);
  assert.equal(el('open-authenticator').href, 'intent://totp/#Intent;scheme=otpauth;package=com.google.android.apps.authenticator2;S.browser_fallback_url=' + encodeURIComponent(play) + ';end');
});

test('the iOS web shortcut falls back to the App Store only while the page is still active', () => {
  const mount = runInNewContext(source + '\nmountAuthenticatorShortcut');
  const fields = {};
  const el = key => fields[key] ??= { isConnected: true, removeAttribute() {} };
  const browser = new EventTarget();
  const opened = [];
  let timer;
  browser.navigator = { userAgent: 'Macintosh', maxTouchPoints: 5 };
  browser.document = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true });
  browser.location = { assign: url => opened.push(url) };
  browser.setTimeout = callback => { timer = callback; return 1; };
  browser.clearTimeout = () => { timer = null; };
  mount(el, { browser });

  const open = el('open-authenticator');
  assert.equal(open.href, 'googleauthenticator://');
  open.onclick();
  browser.document.hidden = true;
  browser.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(timer, null);
  assert.deepEqual(opened, []);

  browser.document.hidden = false;
  open.onclick();
  timer();
  assert.deepEqual(opened, ['itms-apps://apps.apple.com/kr/app/id388497605']);
});

test('TOTP login shows the app shortcut on mobile and skips it during email login', async () => {
  for (const userAgent of ['iPhone', 'Android', 'Macintosh']) {
    const browser = { navigator: { userAgent } };
    const view = await fixture('login', totp, undefined, { browser });
    assert.match(view.root.innerHTML, /<a [^>]*data-open-authenticator/);
    assert.equal(view.field('authenticator-links').hidden, userAgent === 'Macintosh');
    assert.equal(view.field('open-authenticator').hidden, userAgent === 'Macintosh');
    assert.equal(view.field('code').required, true);
  }

  const email = await fixture('login', [], undefined, {
    memberMetadata: { mallinoi_mfa_method: 'email' },
    browser: { navigator: { userAgent: 'iPhone' } },
  });
  assert.deepEqual(email.emailModes, ['login']);
  assert.equal(email.root.innerHTML, undefined);
});

test('login requests the iOS native app launch and keeps the code input on older app builds', async () => {
  const actions = [];
  let launchSupported = true;
  const browser = {
    navigator: { userAgent: 'iPhone' },
    webkit: { messageHandlers: { mallinoiSite: { async postMessage({ action }) {
      actions.push(action);
      if (!launchSupported) throw new Error('UNAVAILABLE');
      return true;
    } } } },
  };
  const view = await fixture('login', totp, undefined, { browser });
  const event = { preventDefault() {} };
  view.field('code').value = '123';
  view.field('open-authenticator').onclick(event);
  await new Promise(setImmediate);
  assert.deepEqual(actions, ['openGoogleAuthenticator']);
  assert.equal(view.field('status').textContent, '');

  launchSupported = false;
  view.field('authenticator-app-store').click = () => assert.fail('opened store after native bridge rejection');
  view.field('open-authenticator').onclick(event);
  await new Promise(setImmediate);
  assert.deepEqual(actions, ['openGoogleAuthenticator', 'openGoogleAuthenticator']);
  assert.match(view.field('status').textContent, /직접 열고/);
  assert.equal(view.field('code').value, '123');
  assert.deepEqual(view.calls, []);
});

for (const mode of ['login', 'entry']) {
  test(mode + ' requires proof from a verified factor for the same account', async () => {
    for (const [session, expected] of [[claims('aal1'), []], [claims('aal2', 'another'), []], [claims('aal2'), ['first']]]) {
      const view = await fixture(mode, totp, session);
      view.field('code').value = '123456';
      await view.submit();
      assert.equal(view.calls.length, 1);
      assert.equal(view.calls[0].factorId, 'first');
      assert.deepEqual(view.completed, expected);
    }
  });
}

test('social login forwards the provider session to second-factor verification before navigating back', async () => {
  const code = (await readFile(new URL('../assets/js/modules/social-auth.js', import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*?from '[^']+';\n/gm, '').replace(/^export /gm, '');
  const events = [];
  const accept = runInNewContext(code + '\nacceptSocialResult', {
    localStorage: { removeItem() {} },
    clearMypageVerified: () => events.push('clear'),
    supabase: { auth: { setSession: async () => { events.push('primary'); return { error: null }; } } },
    saveLoginPolicy() {}, homeHref: () => '/index.html', consumeRedirect: () => '/work.html',
    beginSecondFactor: destination => events.push(['mfa', destination]),
  });
  await accept({ session: { access_token: 'first-factor', refresh_token: 'test' } });
  assert.deepEqual(events, ['clear', 'primary', ['mfa', '/work.html']]);
});

test('email routing requires the password session confirmed by the server and never persists across logins', async () => {
  function member(id, method='password', aal='aal1') {
    const body = {sub:'member',session_id:id,aal,amr:[{method}]};
    return { user: {id:'member',email:'member@example.test'},
      access_token:'x.'+Buffer.from(JSON.stringify(body)).toString('base64url')+'.x' };
  }
  const one = member('first');
  const allow = {rpc: async () => ({data:'first'})};
  assert.equal(hasSecondFactor(one),false);
  assert.equal(await restoreSecondFactor(member('first','otp'),allow),false);
  assert.equal(await restoreSecondFactor(one,{rpc:async()=>({error:{code:'42501'}})}),false);
  assert.equal(await restoreSecondFactor(one,{rpc:async()=>({data:'different-session'})}),false);
  assert.equal(await restoreSecondFactor(one,allow),true);
  assert.equal(hasSecondFactor(one),true);
  assert.equal(hasSecondFactor(member('other','password','aal2')),false);
  assert.equal(hasSecondFactor({...one,user:{...one.user,email:'changed@example.test'}}),false);
});


test('the auth network deadline aborts the underlying request and leaves other Supabase loads alone', async () => {
  const clientSource = (await readFile(new URL('../assets/js/modules/supabase-client.js', import.meta.url), 'utf8'))
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  const timers = new Map();
  const requests = [];
  const boundedFetch = runInNewContext(clientSource + '\nfetchSupabase', {
    URL, Request, AbortController, createClient: () => ({}),
    setTimeout(callback, delay) {
      timers.set(callback, delay);
      return callback;
    },
    clearTimeout: timer => timers.delete(timer),
    fetch: async (input, options) => {
      const signal = options?.signal;
      requests.push(signal);
      if (!String(input).includes('/auth/v1/token')) return new Response('ready');
      return new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  const host = 'https://tfztkeihdqkfzwpilyky.supabase.co';
  const caller = new AbortController();
  assert.equal(await (await boundedFetch(host + '/storage/v1/test', { signal: caller.signal })).text(), 'ready');
  assert.equal(requests[0], caller.signal);
  assert.equal(timers.size, 0);

  const refresh = boundedFetch(host + '/auth/v1/token?grant_type=refresh_token');
  assert.deepEqual([...timers.values()], [12_000]);
  timers.keys().next().value();
  await assert.rejects(refresh, { name: 'AbortError' });
  assert.ok(requests[1].aborted);
  assert.equal(timers.size, 0);

  const login = boundedFetch(host + '/auth/v1/token?grant_type=password', { signal: caller.signal });
  assert.deepEqual([...timers.values()], [25_000]);
  const cancel = new Error('cancelled');
  caller.abort(cancel);
  await assert.rejects(login, error => error === cancel);
  assert.equal(timers.size, 0);
});
