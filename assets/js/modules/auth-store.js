// assets/js/modules/auth-store.js

import {
  checkPasswordWithoutReplacingSession,
  clearStoredAuthSession,
  readStoredAuthSession,
  supabase,
} from './supabase-client.js';

import { sessionAllowsAccess, restoreSecondFactor, safeMfaReturn, sessionClaims, usesEmailMfa } from './mfa-session.js';

export const SUPABASE_AUTH_STORAGE_KEY = 'sb-tfztkeihdqkfzwpilyky-auth-token';
export const REDIRECT_KEY = 'authRedirectTo';
export const MYPAGE_VERIFY_KEY = 'mypageVerified_v1';
export const AUTH_POLICY_KEY = 'mallinAuthPolicy_v2';
export const AUTO_LOGIN_POLICY_KEY = AUTH_POLICY_KEY;
const CALENDAR_APP_MODE_KEY = 'mallin:calendar-app-mode';
const APP_MODE_PARAM = 'app';
const APP_MODE_VALUE = 'calendar';
const AUTH_STATE_KEY = '__mallinAuthStoreState';

const authState = (globalThis[AUTH_STATE_KEY] ||= {
  authUiBound: false,
  authChangedBound: false,
  cachedSession: null,
  status: 'loading',
  initializationPromise: null,
});

function readAuthPolicy() {
  try {
    const raw = localStorage.getItem(AUTH_POLICY_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    return parsed;
  } catch (error) {
    console.error('[auth-store] readAuthPolicy error:', error);
    return null;
  }
}

export function clearLoginPolicy() {
  localStorage.removeItem(AUTH_POLICY_KEY);
}

function clearSupabaseAuthStorage() {
  try {
    clearStoredAuthSession();
  } catch (error) {
    console.warn('[auth-store] clear auth storage failed:', error);
  }
}

export function saveLoginPolicy({ autoLogin = false } = {}) {
  const now = Date.now();

  const policy = {
    mode: autoLogin ? 'auto' : 'normal',
    loginAt: now,
    autoLogin: !!autoLogin,
  };

  localStorage.setItem(AUTH_POLICY_KEY, JSON.stringify(policy));
  return policy;
}

export function getLoginPolicy() {
  return readAuthPolicy();
}

function allowsPersistentSessionRecovery(policy = readAuthPolicy()) {
  if (!policy) return true;

  return (
    policy.autoLogin === true ||
    policy.mode === 'auto' ||
    policy.mode === 'remember'
  );
}

function isRecoverableStoredSession(session) {
  return Boolean(
    session?.user?.id &&
      typeof session.refresh_token === 'string' &&
      session.refresh_token,
  );
}

function getRetainedAutoLoginSession(preferredSession = null) {
  if (!allowsPersistentSessionRecovery()) return null;

  const storedSession = readStoredAuthSession();
  if (!isRecoverableStoredSession(storedSession)) return null;

  if (
    preferredSession?.user &&
    preferredSession.refresh_token === storedSession.refresh_token
  ) {
    return preferredSession;
  }

  return storedSession;
}

function isHomePage() {
  const path = window.location.pathname.toLowerCase();
  return path.endsWith('/index.html') || path.endsWith('/');
}

function hasRecoveryParamsInUrl() {
  const hash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;

  const hashParams = new URLSearchParams(hash);
  const searchParams = new URLSearchParams(window.location.search);

  return (
    searchParams.has('code') ||
    searchParams.get('type') === 'recovery' ||
    hashParams.has('access_token') ||
    hashParams.has('refresh_token') ||
    hashParams.get('type') === 'recovery'
  );
}

function isResetPasswordPage() {
  return document.body?.dataset?.page === 'reset-password';
}

function shouldBypassLoginPolicy() {
  return isResetPasswordPage() || hasRecoveryParamsInUrl();
}

async function enforceLoginPolicy() {
  const session = await getCurrentSession();

  if (!session?.user) {
    clearMypageVerified();
    return null;
  }

  if (shouldBypassLoginPolicy()) {
    return {
      session,
      policy: readAuthPolicy(),
    };
  }

  const policy = readAuthPolicy();

  // 예전 v1(30일 만료 정책)이나 정책 누락 상태에서도
  // 이미 살아있는 Supabase 세션이 있으면 강제 로그아웃시키지 않고
  // 새 정책으로 자동 마이그레이션
  if (!policy || typeof policy !== 'object') {
    const nextPolicy = saveLoginPolicy({ autoLogin: true });

    return {
      session,
      policy: nextPolicy,
    };
  }

  // 예전 remember 정책도 새 auto 정책으로 승격
  if (policy.mode === 'remember') {
    const nextPolicy = saveLoginPolicy({ autoLogin: true });

    return {
      session,
      policy: nextPolicy,
    };
  }

  return {
    session,
    policy,
  };
}

function normalizePath(path) {
  return String(path || '').replace(/^\.?\//, '');
}

function hasCalendarAppQuery() {
  return (
    new URLSearchParams(window.location.search || '').get(APP_MODE_PARAM) ===
    APP_MODE_VALUE
  );
}

function getSessionValue(key) {
  try {
    return sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function hasStoredCalendarAppMode() {
  return getSessionValue(CALENDAR_APP_MODE_KEY) === APP_MODE_VALUE;
}

function hasCalendarRedirect() {
  return [REDIRECT_KEY, 'redirectAfterLogin'].some((key) =>
    getSessionValue(key).includes('app=calendar'),
  );
}

function isNativeCapacitor() {
  return window.Capacitor?.isNativePlatform?.() === true;
}

function isCalendarAppMode() {
  return (
    document.body?.dataset?.appMode === APP_MODE_VALUE ||
    document.documentElement.classList.contains('is-calendar-app-mode') ||
    hasCalendarAppQuery() ||
    hasStoredCalendarAppMode() ||
    hasCalendarRedirect() ||
    isNativeCapacitor()
  );
}

function withCalendarAppParam(href) {
  if (!isCalendarAppMode()) return href;

  const url = new URL(href, window.location.href);
  url.searchParams.set(APP_MODE_PARAM, APP_MODE_VALUE);

  return `${url.pathname}${url.search}${url.hash}`;
}

export function getSiteBasePath() {
  const parts = window.location.pathname.split('/').filter(Boolean);

  if (window.location.hostname.endsWith('github.io') && parts.length > 0) {
    return `/${parts[0]}/`;
  }

  return '/';
}

export function resolveSitePath(path = '') {
  const clean = normalizePath(path);
  return `${getSiteBasePath()}${clean}`;
}

export function homeHref() {
  return isCalendarAppMode()
    ? withCalendarAppParam(resolveSitePath('app-calendar.html'))
    : resolveSitePath('index.html');
}

export function loginHref() {
  return withCalendarAppParam(resolveSitePath('login.html'));
}

export function signupHref() {
  return withCalendarAppParam(resolveSitePath('account/signup.html'));
}

export function beginSecondFactor(destination, session) {
  clearMypageVerified();
  const next = safeMfaReturn(destination, window.location.href, homeHref());
  if (sessionAllowsAccess(session)) {
    window.location.replace(next);
    return;
  }
  saveRedirect(next);
  window.location.replace(withCalendarAppParam(resolveSitePath('account/mfa.html')));
}

// Recover an unfinished login even on a direct URL, reload or email confirmation.
export async function routePendingSecondFactor({ canRedirect = () => true } = {}) {
  const { data, error } = await supabase.auth.getSession();
  if (!canRedirect()) return false;
  const session = error ? readStoredAuthSession() : data.session;
  if (!session) return false;
  const recovery = isResetPasswordPage() && usesEmailMfa(session.user) &&
    sessionClaims(session).amr?.some(p => ['otp', 'recovery'].includes(p.method));
  const page = document.body.dataset.page;
  const needsPassword = usesEmailMfa(session.user) && !sessionClaims(session).amr?.some(p => p.method === 'password');
  if (recovery || (page === 'login' && needsPassword)) return false;
  if (sessionAllowsAccess(session)) {
    // A member can enable protection on a different device while this token is still valid.
    const { error: gateError } = await supabase.rpc('require_account_mfa');
    if (gateError?.message !== 'MFA_REQUIRED' || !canRedirect()) return false;
    await supabase.auth.refreshSession();
  } else if (await restoreSecondFactor(session, supabase)) return false;
  if (!canRedirect()) return false;
  const destination = ['login', 'signup'].includes(page)
    ? new URLSearchParams(location.search).get('redirect') || consumeRedirect()
    : location.href;
  beginSecondFactor(destination);
  return true;
}

export function mypageHref() {
  return withCalendarAppParam(resolveSitePath('mypage.html'));
}

export function prevMypageHref() {
  return withCalendarAppParam(resolveSitePath('prev-mypage.html'));
}

export function profileHref() {
  return resolveSitePath('profile.html');
}

export function publicProfileHref(userId = '') {
  const base = profileHref();
  const safeUserId = String(userId || '').trim();

  if (!safeUserId) return base;
  return `${base}?user=${encodeURIComponent(safeUserId)}`;
}

export function writeHref() {
  return resolveSitePath('write.html');
}

export function findPasswordHref() {
  return withCalendarAppParam(resolveSitePath('account/find-password.html'));
}

export function resetPasswordHref() {
  return withCalendarAppParam(resolveSitePath('account/reset-password.html'));
}

const LOGIN_REQUIRED_POPUP_ID = 'loginRequiredPopup';

export function closeLoginRequiredPopup() {
  const popup = document.getElementById(LOGIN_REQUIRED_POPUP_ID);
  if (!popup) return;

  const onKeydown = popup._onKeydown;
  if (onKeydown) {
    document.removeEventListener('keydown', onKeydown);
  }

  popup.classList.remove('is-open');

  window.setTimeout(() => {
    popup.remove();
  }, 180);
}

export function showLoginRequiredPopup({
  title = '로그인이 필요해',
  message = '로그인 후 이용할 수 있어.',
  confirmText = '로그인하러 가기',
  cancelText = '닫기',
} = {}) {
  closeLoginRequiredPopup();

  const overlay = document.createElement('div');
  overlay.id = LOGIN_REQUIRED_POPUP_ID;
  overlay.className = 'login-required-popup';
  overlay.innerHTML = `
    <div class="login-required-popup__backdrop"></div>
    <section
      class="login-required-popup__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loginRequiredPopupTitle"
      aria-describedby="loginRequiredPopupDesc"
    >
      <strong class="login-required-popup__title" id="loginRequiredPopupTitle"></strong>
      <p class="login-required-popup__desc" id="loginRequiredPopupDesc"></p>

      <div class="login-required-popup__actions">
        <button
          type="button"
          class="login-required-popup__btn login-required-popup__btn--ghost"
          data-login-popup-close
        ></button>
        <button
          type="button"
          class="login-required-popup__btn login-required-popup__btn--primary"
          data-login-popup-confirm
        ></button>
      </div>
    </section>
  `;

  const titleEl = overlay.querySelector('#loginRequiredPopupTitle');
  const descEl = overlay.querySelector('#loginRequiredPopupDesc');
  const closeBtn = overlay.querySelector('[data-login-popup-close]');
  const confirmBtn = overlay.querySelector('[data-login-popup-confirm]');
  const backdrop = overlay.querySelector('.login-required-popup__backdrop');

  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = message;
  if (closeBtn) closeBtn.textContent = cancelText;
  if (confirmBtn) confirmBtn.textContent = confirmText;

  const handleClose = () => {
    closeLoginRequiredPopup();
  };

  const handleConfirm = () => {
    saveRedirect();
    window.location.href = loginHref();
  };

  const handleKeydown = (event) => {
    if (event.key === 'Escape') {
      handleClose();
    }
  };

  overlay._onKeydown = handleKeydown;

  closeBtn?.addEventListener('click', handleClose);
  confirmBtn?.addEventListener('click', handleConfirm);
  backdrop?.addEventListener('click', handleClose);
  document.addEventListener('keydown', handleKeydown);

  document.body.appendChild(overlay);

  window.requestAnimationFrame(() => {
    overlay.classList.add('is-open');
  });
}

export function saveRedirect(url) {
  const next =
    url ||
    `${window.location.pathname}${window.location.search}${window.location.hash}`;
  sessionStorage.setItem(REDIRECT_KEY, next);
}

export function consumeRedirect(defaultUrl = homeHref()) {
  const saved = sessionStorage.getItem(REDIRECT_KEY);
  sessionStorage.removeItem(REDIRECT_KEY);
  return saved || defaultUrl;
}

export function setMypageVerified(value = true, session = authState.cachedSession) {
  const id = sessionClaims(session).session_id;
  if (value && id) sessionStorage.setItem(MYPAGE_VERIFY_KEY, id);
  else clearMypageVerified();
}

export function clearMypageVerified() {
  sessionStorage.removeItem(MYPAGE_VERIFY_KEY);
}

export function isMypageVerified() {
  const id = sessionClaims(authState.cachedSession).session_id;
  return !!id && sessionStorage.getItem(MYPAGE_VERIFY_KEY) === id;
}

function applySession(session) {
  const canAccess = sessionAllowsAccess(session);
  const accountId = canAccess ? session.user.id : '';
  const capacitor = globalThis.window?.Capacitor;
  const widgetPlugin = capacitor?.Plugins?.CalendarWidgets;
  if (capacitor?.isNativePlatform?.() && typeof widgetPlugin?.setWidgetAccount === 'function' && authState.widgetAccount !== accountId) {
    authState.widgetAccount = accountId;
    widgetPlugin.setWidgetAccount({ accountId }).catch(() => {
      if (authState.widgetAccount === accountId) delete authState.widgetAccount;
    });
  }
  if (canAccess) {
    authState.cachedSession = session;
    authState.status = 'authenticated';
    return session;
  }

  authState.cachedSession = null;
  authState.status = 'anonymous';
  return null;
}

export function getAuthStatus() {
  return authState.status;
}

export function initializeAuthSession() {
  if (authState.initializationPromise) return authState.initializationPromise;

  authState.status = 'loading';
  authState.initializationPromise = supabase.auth
    .getSession()
    .then(({ data, error }) => {
      if (error) throw error;
      return applySession(data?.session || null);
    })
    .catch((error) => {
      const retainedSession = getRetainedAutoLoginSession(
        authState.cachedSession,
      );

      if (retainedSession) {
        console.warn(
          '[auth-store] initial session refresh deferred; retained stored auto-login session',
        );
        return applySession(retainedSession);
      }

      console.warn(
        '[auth-store] initial session recovery deferred:',
        String(error?.code || error?.name || 'unknown'),
      );
      authState.status = 'loading';
      return null;
    });

  return authState.initializationPromise;
}

export async function getCurrentSession() {
  await initializeAuthSession();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error) {
    const retainedSession = getRetainedAutoLoginSession(
      authState.cachedSession,
    );
    if (retainedSession) return applySession(retainedSession);

    authState.status = 'loading';
    return null;
  }
  return applySession(session);
}

export async function getCurrentUser() {
  const session = await getCurrentSession();
  return session?.user || null;
}

export async function recoverAuthSession() {
  const previousSession = authState.cachedSession;
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    console.warn(
      '[auth-store] foreground session recovery failed:',
      String(error?.code || error?.name || 'unknown'),
    );
    return applySession(getRetainedAutoLoginSession(previousSession));
  }

  const session = data?.session || null;
  if (!session?.user) return applySession(null);

  const expiresAtMs = Number(session.expires_at || 0) * 1000;
  if (expiresAtMs > Date.now() + 5 * 60 * 1000) return applySession(session);

  const { data: refreshData, error: refreshError } =
    await supabase.auth.refreshSession(session);
  if (refreshError) {
    console.warn(
      '[auth-store] foreground token refresh deferred:',
      String(refreshError?.code || refreshError?.name || 'unknown'),
    );
    const retainedSession = getRetainedAutoLoginSession(
      previousSession || session,
    );
    if (retainedSession) return applySession(retainedSession);

    const { data: confirmedData, error: confirmError } =
      await supabase.auth.getSession();
    if (confirmError) return applySession(null);
    return applySession(confirmedData?.session || null);
  }

  return applySession(refreshData?.session || session);
}

export async function isLoggedIn() {
  const session = await getCurrentSession();
  return !!session?.user;
}

export function getUserMeta(user) {
  return user?.user_metadata || {};
}

export function getUserIdValue(user) {
  const meta = getUserMeta(user);
  return String(meta.userId || '').trim();
}

export function getNicknameValue(user) {
  const meta = getUserMeta(user);
  return String(meta.nickname || '').trim();
}

export function getUserEmail(user) {
  const account = user?.app_metadata?.mallinoi_auth;
  return String(account?.kind === 'social' ? account.contact_email || '' : user?.email || '').trim();
}

export function getDisplayName(user) {
  const nickname = getNicknameValue(user);
  if (nickname) return nickname;

  const customId = getUserIdValue(user);
  if (customId) return customId;

  const email = getUserEmail(user);
  if (email.includes('@')) return email.split('@')[0];

  return '회원';
}

export async function signOutUser() {
  if (window.location.origin === 'https://mallin-oi.com') {
    try {
      if (window.webkit?.messageHandlers?.mallinoiSite?.platform === 'android' ||
          localStorage.getItem('mallin:native-push-binding:v1')) {
        const disconnect = import('./native-push.js')
          .then(push => push.disconnectNativePush(supabase));
        await Promise.race([disconnect, new Promise(resolve => window.setTimeout(resolve, 1_000))]);
      }
    } catch {
      // Session revocation must still proceed if the device link cannot be reached.
    }
  }
  try {
    const { error } = await supabase.auth.signOut();
    if (error) {
      throw error;
    }
  } finally {
    applySession(null);
    clearMypageVerified();
    clearLoginPolicy();
    clearSupabaseAuthStorage();
  }
}

export async function requireLogin({ redirectTo = null } = {}) {
  const user = await getCurrentUser();

  if (!user) {
    saveRedirect(redirectTo || undefined);
    window.location.href = loginHref();
    return null;
  }

  return user;
}

export async function verifyCurrentPassword(password) {
  const user = await getCurrentUser();
  if (!user?.email) {
    return { ok: false, message: '현재 로그인 사용자 정보를 찾지 못했어.' };
  }

  const verified = await checkPasswordWithoutReplacingSession(user, password);

  if (!verified) {
    return { ok: false, message: '현재 비밀번호가 올바르지 않아.' };
  }

  return { ok: true, message: '' };
}

function removeOldNickname() {
  const old = document.querySelector(
    '.auth-nickname[data-auth-nickname="true"]',
  );
  if (old) old.remove();
}

function findLoginLink() {
  return (
    document.querySelector('[data-auth-link]') ||
    document.querySelector('.auth-links .auth-link[href$="login.html"]')
  );
}

function findMypageLink() {
  return (
    document.querySelector('[data-mypage-link]') ||
    document.querySelector('.auth-links .auth-link[href$="mypage.html"]')
  );
}

function findProfileButton() {
  return (
    document.querySelector('[data-profile-btn]') ||
    document.querySelector('.header-actions .write-btn[href$="profile.html"]')
  );
}

function findAuthText(loginLink) {
  if (!loginLink) return null;
  return loginLink.querySelector('[data-auth-text]') || loginLink;
}

function setLinkText(el, text) {
  if (!el) return;
  if (el === el.closest('a') && el.querySelector('*')) return;
  el.textContent = text;
}

function isCalendarShellAuthLink(link) {
  return !!link?.closest?.('.calendar-app-shell');
}

export async function updateAuthUI() {
  const loginLink = findLoginLink();
  const mypageLink = findMypageLink();
  const profileButton = findProfileButton();

  removeOldNickname();

  const user = await getCurrentUser();
  const authTextEl = findAuthText(loginLink);

  if (user) {
    const displayName = getDisplayName(user);

    if (loginLink) {
      loginLink.href = '#';
      setLinkText(authTextEl, '로그아웃');
      loginLink.onclick = async (e) => {
        e.preventDefault();

        try {
          await signOutUser();
          window.location.href = homeHref();
        } catch (err) {
          console.error(err);
          alert(`로그아웃 실패: ${err.message}`);
        }
      };

      // 앱의 계정 관리는 환경설정에서 제공한다. 사이트의 프로필 링크는 유지한다.
      if (!isCalendarShellAuthLink(loginLink)) {
        const nickEl = document.createElement('a');
        nickEl.className = 'auth-link auth-nickname';
        nickEl.dataset.authNickname = 'true';
        nickEl.href = profileHref();
        nickEl.textContent = `${displayName}님`;
        if (!loginLink.previousElementSibling?.matches('.auth-nickname')) {
          loginLink.before(nickEl);
        }
      }
    }

    if (mypageLink) {
      mypageLink.href = prevMypageHref();
      mypageLink.onclick = null;
    }

    if (profileButton) {
      profileButton.href = profileHref();
      profileButton.onclick = null;
    }

    return;
  }

  if (loginLink) {
    loginLink.href = loginHref();
    setLinkText(authTextEl, '로그인');
    loginLink.onclick = () => {
      saveRedirect();
    };
  }

  if (mypageLink) {
    mypageLink.href = loginHref();
    mypageLink.onclick = (e) => {
      e.preventDefault();
      saveRedirect();
      window.location.href = loginHref();
    };
  }

  if (profileButton) {
    profileButton.href = loginHref();
    profileButton.onclick = (e) => {
      e.preventDefault();
      saveRedirect();
      window.location.href = loginHref();
    };
  }
}

export async function initAuthUI({ updateHeader = true } = {}) {
  if (!authState.authUiBound) {
    authState.authUiBound = true;
    supabase.auth.onAuthStateChange((event, session) => {
      if (
        [
          'INITIAL_SESSION',
          'SIGNED_IN',
          'TOKEN_REFRESHED',
          'MFA_CHALLENGE_VERIFIED',
          'USER_UPDATED',
        ].includes(event)
      ) {
        const nextSession =
          event === 'INITIAL_SESSION' && !session?.user
            ? getRetainedAutoLoginSession(authState.cachedSession)
            : session;
        applySession(nextSession);
      }

      if (event === 'SIGNED_OUT') {
        window.setTimeout(() => {
          void supabase.auth
            .getSession()
            .then(({ data, error }) => {
              if (error) {
                const retainedSession = getRetainedAutoLoginSession(
                  authState.cachedSession,
                );
                if (retainedSession) applySession(retainedSession);
                console.warn(
                  '[auth-store] signed-out confirmation deferred:',
                  String(error?.code || error?.name || 'unknown'),
                );
                return;
              }
              applySession(data?.session || null);
              if (!data?.session) clearMypageVerified();
              return updateAuthUI();
            })
            .catch((error) => {
              console.error('[auth-store] signed-out UI update failed:', error);
            });
        }, 0);
      }

      if (event === 'SIGNED_IN' && session?.user) {
        const policy = readAuthPolicy();
        if (!policy) saveLoginPolicy({ autoLogin: true });
        if (!sessionAllowsAccess(session) && !['login', 'signup'].includes(document.body.dataset.page)) {
          window.setTimeout(() => { void routePendingSecondFactor(); }, 0);
        }
      }

      if (event !== 'SIGNED_OUT') {
        window.setTimeout(() => {
          updateAuthUI().catch((err) => {
            console.error('[auth-store] updateAuthUI failed:', err);
          });
        }, 0);
      }
    });
  }

  await initializeAuthSession();
  await enforceLoginPolicy();
  if (updateHeader) await updateAuthUI();
}

if (!authState.authChangedBound) {
  authState.authChangedBound = true;

  window.addEventListener('auth-changed', () => {
    updateAuthUI().catch((err) => {
      console.error('[auth-store] auth-changed update failed:', err);
    });
  });
}
