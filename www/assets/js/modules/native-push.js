const ORIGIN = 'https://mallin-oi.com';
const PAIR_KEY = 'mallin:android-push-pair:v1';
const BINDING_KEY = 'mallin:native-push-binding:v1';
const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const ANDROID_PAIR_FRAGMENT = /^#mallinoi-push(?:=|%3d)/i;

function read(storage, key) {
  try {
    return JSON.parse(storage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {
    // A storage restriction must not block the rest of the site.
  }
}

function getBridge(browser) {
  const bridge = browser.webkit?.messageHandlers?.mallinoiSite;
  return typeof bridge?.postMessage === 'function' ? bridge : null;
}

export function prepareAndroidPush(browser = window) {
  if (browser.location.origin !== ORIGIN || !ANDROID_PAIR_FRAGMENT.test(browser.location.hash)) return;
  const url = new URL(browser.location.href);
  let fragment = url.hash.slice(1);
  url.hash = '';
  browser.history.replaceState(browser.history.state, '', url.href);
  // Android Uri.Builder.fragment encodes the separators in the whole fragment.
  if (/^mallinoi-push%3d/i.test(fragment)) {
    try {
      fragment = decodeURIComponent(fragment);
    } catch {
      return;
    }
  }
  const params = new URLSearchParams(fragment);
  const pairCode = params.get('mallinoi-push');
  const installationId = params.get('installation');
  if (params.size !== 2 || !UUID.test(pairCode) || !UUID.test(installationId)) return;
  write(browser.sessionStorage, PAIR_KEY, {
    pairCode, installationId, expiresAt: Date.now() + 5 * 60_000,
  });
}

export function nativePushIsRelevant(browser = window) {
  return browser.location.origin === ORIGIN && (
    Boolean(getBridge(browser)) ||
    ANDROID_PAIR_FRAGMENT.test(browser.location.hash) ||
    Boolean(read(browser.sessionStorage, PAIR_KEY))
  );
}

function getPendingPair(browser) {
  const pair = read(browser.sessionStorage, PAIR_KEY);
  if (pair?.expiresAt > Date.now() && UUID.test(pair.pairCode) && UUID.test(pair.installationId)) return pair;
  if (pair) write(browser.sessionStorage, PAIR_KEY, null);
  return null;
}

function androidPairHref(pairCode, proof) {
  if (!UUID.test(pairCode) || !UUID.test(proof)) return null;
  const query = new URLSearchParams({ code: pairCode, proof });
  return 'intent://push-pair?' + query + '#Intent;scheme=mallinoisite;package=com.mallinoi.site;end';
}

function getBinding(browser) {
  const binding = read(browser.localStorage, BINDING_KEY);
  return UUID.test(binding?.installationId) ? binding : null;
}

export async function disconnectNativePush(supabase, browser = window) {
  if (browser.location.origin !== ORIGIN) return;
  write(browser.sessionStorage, PAIR_KEY, null);
  const binding = getBinding(browser);
  const bridge = getBridge(browser);
  const disconnectAndroid = bridge?.platform === 'android'
    ? Promise.resolve().then(() => bridge.postMessage({ action: 'androidPushDisconnect' })).catch(() => {})
    : null;
  try {
    if (!binding) return;
    write(browser.localStorage, BINDING_KEY, null);
    const { error } = await supabase.rpc('unregister_mallinoi_push_device', {
      p_installation_id: binding.installationId,
    });
    if (error) throw error;
  } finally {
    await disconnectAndroid;
  }
}

function renderAndroidConnection(browser, href, onOpen, onDismiss) {
  const document = browser.document;
  const banner = document.createElement('aside');
  banner.className = 'native-push-link';
  banner.setAttribute('aria-label', '시스템 알림 연결');

  const message = document.createElement('span');
  message.textContent = '이 계정의 알림을 휴대폰으로 받으려면 이 기기에 연결해 주세요.';
  const open = document.createElement('a');
  open.className = 'btn';
  open.href = href;
  open.textContent = '알림 연결';
  open.addEventListener('click', onOpen, { once: true });
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'btn btn--ghost';
  dismiss.textContent = '닫기';
  dismiss.addEventListener('click', onDismiss, { once: true });

  banner.append(message, open, dismiss);
  document.body.prepend(banner);
  return banner;
}

export function initNativePush({ supabase, getCurrentSession }, browser = window) {
  if (browser.location.origin !== ORIGIN) return;
  prepareAndroidPush(browser);
  const native = getBridge(browser);
  // Android can request a fresh pairing code, but only the two-phase Android
  // confirmation may bind it to the current authenticated session.
  const androidBridge = native?.platform === 'android' ? native : null;
  const bridge = androidBridge ? null : native;
  if (!native && !getPendingPair(browser)) return;

  let lastUserId = '';
  let attempted = '';
  let androidAttemptedUser = '';
  let androidForceNewPair = false;
  let generation = 0;
  let forcePending = false;
  let working = false;
  let changed = false;
  let banner;
  const removeBanner = () => {
    banner?.remove();
    banner = null;
  };
  const clearPair = () => write(browser.sessionStorage, PAIR_KEY, null);

  async function refresh(force = false) {
    if (working) {
      changed = true;
      forcePending ||= force;
      return;
    }
    working = true;
    const requestGeneration = generation;
    try {
      const session = await getCurrentSession();
      const userId = session?.user?.id || '';
      if (requestGeneration !== generation) return;
      if (lastUserId !== userId) {
        if (lastUserId) {
          clearPair();
          androidForceNewPair = true;
        }
        lastUserId = userId;
        attempted = '';
        androidAttemptedUser = '';
        removeBanner();
      }
      if (!userId) return;

      if (bridge) {
        if (attempted === userId && !force) return;
        attempted = userId;
        const binding = getBinding(browser);
        if (!force && binding?.userId === userId) {
          const { data: linked } = await supabase.rpc('is_mallinoi_push_device_linked', {
            p_installation_id: binding.installationId,
          });
          if (requestGeneration !== generation || linked === true) return;
        }
        const state = await bridge.postMessage({ action: 'pushState' });
        if (requestGeneration !== generation || !UUID.test(state?.pairCode)) return;
        const { data, error } = await supabase.rpc('claim_mallinoi_push_device', {
          p_pair_code: state.pairCode,
        });
        if (requestGeneration !== generation || error || !UUID.test(data)) return;
        write(browser.localStorage, BINDING_KEY, { userId, installationId: data });
        return;
      }

      let pair = getPendingPair(browser);
      let forcedPairRequest = false;
      let checkedInstallation = null;
      if (banner && !pair) removeBanner();
      if (banner) return;
      if (androidBridge && !pair) {
        if (androidAttemptedUser === userId && !force) return;
        androidAttemptedUser = userId;
        // A previous confirmed binding may still be valid; no new native pairing
        // or permission request is needed unless the server rejects that binding.
        const binding = getBinding(browser);
        if (binding?.userId === userId) {
          const { data: linked, error } = await supabase.rpc('is_mallinoi_push_device_linked', {
            p_installation_id: binding.installationId,
          });
          if (requestGeneration !== generation || error || linked === true) return;
          checkedInstallation = binding.installationId;
        }
        forcedPairRequest = androidForceNewPair;
        const state = await androidBridge.postMessage({ action: 'androidPushState', forceNewPair: forcedPairRequest });
        if (requestGeneration !== generation || !UUID.test(state?.pairCode) || !UUID.test(state?.installationId)) return;
        pair = { pairCode: state.pairCode, installationId: state.installationId, expiresAt: Date.now() + 5 * 60_000 };
        write(browser.sessionStorage, PAIR_KEY, pair);
        androidAttemptedUser = '';
        androidForceNewPair = false;
      }
      if (!pair || (attempted === pair.pairCode && !force)) return;
      attempted = pair.pairCode;
      const { data: linked, error: linkError } = checkedInstallation === pair.installationId
        ? { data: false }
        : await supabase.rpc('is_mallinoi_push_device_linked', { p_installation_id: pair.installationId });
      if (requestGeneration !== generation || linkError) return;
      if (linked === true) {
        write(browser.localStorage, BINDING_KEY, { userId, installationId: pair.installationId });
        clearPair();
        androidAttemptedUser = userId;
        return;
      }
      if (pair.opened) {
        attempted = '';
        return;
      }

      const { data, error } = await supabase.rpc('stage_android_mallinoi_push_pairing', {
        p_pair_code: pair.pairCode,
      });
      if (requestGeneration !== generation) return;
      if (error) {
        // A launch fragment may have expired or belonged to another signed-in
        // browser session. Recover once via the native app, rather than retrying
        // the unusable code or ever using the iOS claim RPC.
        if (androidBridge && !forcedPairRequest && ['PUSH_PAIRING_UNAVAILABLE', 'PUSH_PAIRING_ALREADY_STAGED'].includes(error.message)) {
          clearPair();
          attempted = '';
          androidAttemptedUser = '';
          androidForceNewPair = true;
          schedule();
        }
        return;
      }
      if (data?.installation_id !== pair.installationId) return;
      const href = androidPairHref(pair.pairCode, data.claim_proof);
      if (!href) return;

      banner = renderAndroidConnection(browser, href, event => {
        if (androidBridge && pair.expiresAt <= Date.now()) {
          event.preventDefault();
          clearPair();
          removeBanner();
          schedule();
          return;
        }
        // Persist only the attempt. A server check on return confirms the native handoff.
        write(browser.sessionStorage, PAIR_KEY, { ...pair, opened: true });
        attempted = '';
        // Keep the link in the DOM until Chrome follows the user-initiated intent.
        browser.setTimeout(removeBanner, 0);
        browser.setTimeout(() => schedule(), 750);
        browser.setTimeout(() => schedule(), 5_500);
      }, () => {
        clearPair();
        androidAttemptedUser = userId;
        removeBanner();
      });
    } catch {
      // Older builds and offline sessions continue to use the in-app notification list.
    } finally {
      working = false;
      if (changed) {
        changed = false;
        const forceNext = forcePending;
        forcePending = false;
        schedule(forceNext);
      }
    }
  }

  function schedule(force = false) {
    browser.setTimeout(() => { void refresh(force); }, 0);
  }

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (lastUserId && session?.user?.id !== lastUserId)) {
      generation += 1;
      clearPair();
      attempted = '';
      androidAttemptedUser = '';
      androidForceNewPair = true;
      removeBanner();
    }
    if (event === 'SIGNED_OUT') {
      lastUserId = '';
      return;
    }
    if (['SIGNED_IN', 'INITIAL_SESSION', 'MFA_CHALLENGE_VERIFIED'].includes(event)) {
      schedule(event === 'MFA_CHALLENGE_VERIFIED');
    }
  });
  if (bridge) {
    browser.document.addEventListener('mallin:push-state-changed', () => schedule(true));
  } else {
    browser.document.addEventListener('visibilitychange', () => {
      if (browser.document.visibilityState !== 'visible') return;
      const pair = getPendingPair(browser);
      if (pair?.opened) {
        schedule();
        // The tab can become visible before Android's network request completes.
        browser.setTimeout(() => schedule(), 1_500);
      } else if (androidBridge && !pair) {
        schedule();
      }
    });
  }
  if (androidBridge) browser.document.addEventListener('mallin:push-state-changed', event => {
    if (event.detail?.enabled === false) {
      generation += 1;
      clearPair();
      removeBanner();
      androidAttemptedUser = lastUserId;
      return;
    }
    schedule(true);
  });
  browser.addEventListener?.('online', () => schedule(true));
  schedule();
}
