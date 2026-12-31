import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { syncLeafFrameSize } from './profile-leaf-frame.js';
import { loadProfileLevel } from './profile-level.js';
import {
  configureBgmPlaybackSession,
  isBgmPlaybackForeground,
  releaseSiteMediaSession,
} from './bgm-audio-session.js';
import { loadItemOrder, getItemOrder, sortByItemOrder, appendItemOrderButton } from './inventory-order.js';
import { initEmoticonInventoryReturn } from './emoticon-inventory-return.js';
import { supabase } from './supabase-client.js';
import { mountCommunityActions } from './community-safety.js?v=20261227-05';
import { loadPostsByAuthorId, formatMMDD } from './posts-repo.js';
import { getCurrentUser, loginHref, getUserEmail, saveRedirect } from './auth-store.js';
import {
  applyBgmPreferencesToLocal,
  getBgmPreferencesFromProfileRow,
  getLocalCurrentBgmTrackId,
  getLocalSelectedBgmTrackIds,
  saveRemoteBgmPreferences,
} from './bgm-preferences.js';

const PROFILE_BUCKET = 'profile-images';
const PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_PROFILE_IMAGE = './images/logo-home.png';
const DEFAULT_CHARACTER_IMAGE = './images/characters/cucumber.png';
const DEFAULT_CHARACTER_CODE = 'char-cucumber';
const DEFAULT_CHARACTER_NAME = '기본오이';
const DEFAULT_SKIN_CODE = 'char-cucumber-basic';
const DEFAULT_SKIN_NAME = '기본오이';
const DEFAULT_BGM_TRACK_ID = 'mallin-oi-welcome';
const PROFILE_FEATURED_BGM_SOURCE = 'profile-featured-bgm';
const PROFILE_MEDIA_WAIT_MS = 10_000;
const INVENTORY_MEDIA_WAIT_MS = 10_000;
const PROFILE_REQUEST_TIMEOUT_MS = 10_000;

const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const [
  {
    loadOwnedEmoticonPacks,
    renderTextWithEmoticons,
    setEmoticonPackEquipped,
  },
  {
    BGM_CATALOG,
    CHARACTER_CATALOG,
    CHARACTER_SKIN_CATALOG,
    CHARACTER_EFFECT_CATALOG,
    PROFILE_BACKGROUND_CATALOG,
    getStoreItemDetailHref,
    getSkinParentRequirementBySkinCode,
    getCharacterEffectRenderMeta,
    getProfileBackgroundByItemId,
    PROFILE_FRAME_CATALOG,
    getProfileFrameByItemId,
  },
  { emitEquipmentChanged },
  { saveMyProfileFeaturedBgm },
  {
    getBgmPlaybackState,
    PERSONAL_BGM_PLAY_EVENT,
    pauseBgmForExternalAudio,
    restoreBgmAfterExternalAudio,
    waitForBgmResumeCheck,
  },
  { shouldPlaySecondaryAudio },
  {
    prepareCharacterEffects,
    renderCharacterEffectHtml,
    replaceCharacterEffect,
  },
  {
    createLatestProfileBioToneUpdater,
    createProfileBackgroundContrastAnalyzer,
    PROFILE_BIO_LIGHT_CLASS,
  },
  { navigateSitePage },
] = await Promise.all([
  import(`./emoticons.js?v=${MODULE_VERSION}`),
  import(`./store-data.js?v=${MODULE_VERSION}`),
  import(`./equipment-events.js?v=${MODULE_VERSION}`),
  import(`./bgm-preferences.js?v=${MODULE_VERSION}`),
  import(`./bgm-player.js?v=${MODULE_VERSION}`),
  import(`./completion-audio-session.js?v=${MODULE_VERSION}`),
  import(`./character-effects.js?v=${MODULE_VERSION}`),
  import(`./profile-background-contrast.js?v=${MODULE_VERSION}`),
  import(`./pjax-router.js?v=${MODULE_VERSION}`),
]);

let profileFeaturedBgmState = null;
let profileFeaturedBgmResumeHandle = null;
let profileBioContrastController = null;
const pendingInventorySaves = new Map();

const profileBackgroundContrastAnalyzer =
  createProfileBackgroundContrastAnalyzer();

function $(id) {
  return document.getElementById(id);
}

function isUsableProfileBgmTrack(track = null) {
  return Boolean(track?.audioPath && track?.coverPath);
}

function getDefaultProfileBgmTrack() {
  const markedDefault = BGM_CATALOG.find(
    (track) => track?.isDefault === true,
  );
  const defaultTrack = isUsableProfileBgmTrack(markedDefault)
    ? markedDefault
    : BGM_CATALOG.find(
        (track) =>
          String(track?.id || '').trim() === DEFAULT_BGM_TRACK_ID &&
          isUsableProfileBgmTrack(track),
      );

  return defaultTrack || null;
}

function getProfileFeaturedBgmTrack(itemId = '') {
  const normalizedItemId = String(itemId || '').trim();
  if (normalizedItemId) {
    const featuredTrack = BGM_CATALOG.find(
      (track) => String(track?.storeItemId || '').trim() === normalizedItemId,
    );

    if (isUsableProfileBgmTrack(featuredTrack)) {
      return featuredTrack;
    }

    console.warn(
      '[profile] featured BGM unavailable; using default:',
      normalizedItemId,
    );
  }

  const defaultTrack = getDefaultProfileBgmTrack();
  if (!defaultTrack) {
    console.warn('[profile] default profile BGM is unavailable');
  }

  return defaultTrack;
}

function updateProfileFeaturedBgmUi({
  track = null,
  isPlaying = false,
  isOwnProfile = profileFeaturedBgmState?.isOwnProfile === true,
} = {}) {
  const wrap = $('profileFeaturedBgmWrap');
  const button = $('profileFeaturedBgmBtn');
  const image = $('profileFeaturedBgmImage');
  const status = $('profileFeaturedBgmStatus');

  if (!wrap || !button) return;

  if (!track) {
    wrap.hidden = true;
    button.hidden = true;
    button.classList.remove('is-playing');
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', '프로필 대표 BGM 재생');
    if (image) image.removeAttribute('src');
    if (status) status.textContent = '';
    return;
  }

  const title = String(track.title || '대표 BGM').trim() || '대표 BGM';
  const actionText = isPlaying ? '일시정지' : '재생';

  wrap.hidden = false;
  button.hidden = false;
  button.classList.toggle('is-playing', isPlaying);
  button.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
  button.setAttribute('aria-label', `${title} 대표 BGM ${actionText}`);

  if (image && image.getAttribute('src') !== track.coverPath) {
    image.src = track.coverPath;
  }

  if (status) {
    status.textContent = `${title} 대표 BGM ${isPlaying ? '재생 중' : '일시정지됨'}`;
  }
}

async function releaseProfileFeaturedBgmSession({ resume = true } = {}) {
  const handle = profileFeaturedBgmResumeHandle;
  profileFeaturedBgmResumeHandle = null;
  if (!handle) return false;

  try {
    return await restoreBgmAfterExternalAudio(handle, { resume });
  } catch (error) {
    console.error('[profile] personal BGM restore failed:', error);
    return false;
  }
}

async function destroyProfileFeaturedBgm({
  hide = true,
  resumePersonal = true,
  preservePersonalSession = false,
} = {}) {
  const state = profileFeaturedBgmState;
  profileFeaturedBgmState = null;

  if (state) {
    state.controller.abort();

    try {
      state.audio.pause();
    } catch (error) {
      console.warn('[profile] featured BGM pause failed:', error);
    }

    try {
      state.audio.removeAttribute('src');
      state.audio.load();
    } catch (error) {
      console.warn('[profile] featured BGM unload failed:', error);
    }
  }

  if (hide) {
    updateProfileFeaturedBgmUi();
  } else if (state?.track) {
    updateProfileFeaturedBgmUi({ track: state.track, isPlaying: false });
  }

  if (!preservePersonalSession) {
    await releaseProfileFeaturedBgmSession({ resume: resumePersonal });
  }
}

function isProfilePageUrl(rawUrl = '') {
  try {
    const url = new URL(rawUrl, window.location.href);
    return /\/profile\.html$/i.test(url.pathname);
  } catch (error) {
    return false;
  }
}

async function playProfileFeaturedBgm(state, { autoPlay = false, resumeBackground = false } = {}) {
  if (!state || profileFeaturedBgmState !== state || !isBgmPlaybackForeground() ||
      (autoPlay && state.backgroundPaused && !resumeBackground)) return false;
  if (resumeBackground && (!state.resumeAfterBackground || !state.backgroundPaused)) return false;
  if (!resumeBackground) state.resumeAfterBackground = false;
  state.backgroundPaused = false;
  state.wantsPlayback = true;
  const request = ++state.playRequest;

  if (!resumeBackground || !profileFeaturedBgmResumeHandle) {
    profileFeaturedBgmResumeHandle = pauseBgmForExternalAudio(
      PROFILE_FEATURED_BGM_SOURCE,
    );
  }

  const playbackIsCurrent = () => profileFeaturedBgmState === state &&
    request === state.playRequest && isBgmPlaybackForeground() && !state.backgroundPaused &&
    state.wantsPlayback;

  try {
    configureBgmPlaybackSession(window);
    if (!state.audio.getAttribute('src')) state.audio.src = state.track.audioPath;
    if (state.backgroundPosition !== null) {
      const position = state.backgroundPosition;
      try {
        state.audio.currentTime = position;
      } catch {
        state.audio.addEventListener('loadedmetadata', () => {
          if (profileFeaturedBgmState === state && request === state.playRequest) {
            state.audio.currentTime = position;
          }
        }, { once: true, signal: state.controller.signal });
      }
    }
    try {
      await state.audio.play();
    } catch (error) {
      if (!resumeBackground || !playbackIsCurrent() ||
          !['AbortError', 'NotAllowedError'].includes(error?.name)) throw error;
      // Older native builds dispatch foreground before lifting WebKit media suspension.
      await new Promise(resolve => setTimeout(resolve, 100));
      if (!playbackIsCurrent()) return false;
      configureBgmPlaybackSession(window);
      await state.audio.play();
    }
    if (!playbackIsCurrent()) {
      if (profileFeaturedBgmState === state && (!isBgmPlaybackForeground() || state.backgroundPaused)) {
        releaseFeaturedBgmForBackground(state);
      } else if (!state.wantsPlayback) {
        state.audio.pause();
      }
      return false;
    }
    state.playing = true;
    state.resumeAfterBackground = false;
    state.backgroundPosition = null;
    return true;
  } catch (error) {
    if (profileFeaturedBgmState !== state || request !== state.playRequest) return false;
    state.playing = false;
    state.wantsPlayback = false;
    state.resumeAfterBackground = false;
    updateProfileFeaturedBgmUi({ track: state.track, isPlaying: false });

    console.warn('[profile] featured BGM autoplay blocked or failed:', error);
    await releaseProfileFeaturedBgmSession({ resume: true });
    return false;
  }
}

function releaseFeaturedBgmForBackground(state) {
  if (profileFeaturedBgmState !== state) return;
  const { audio, track } = state;
  if (!state.backgroundPaused) {
    // Native and document lifecycle events may report the same background transition.
    if (audio.readyState > 0 || state.backgroundPosition === null) {
      state.backgroundPosition = Math.max(0, Number(audio.currentTime) || 0);
    }
    state.resumeAfterBackground = state.resumeAfterBackground ||
      (state.playing && !audio.ended);
    state.backgroundPaused = true;
    state.wantsPlayback = false;
    state.playing = false;
    state.playRequest += 1;
  }
  audio.pause();
  if (audio.getAttribute('src')) {
    audio.removeAttribute('src');
    audio.load();
  }
  updateProfileFeaturedBgmUi({ track, isPlaying: false });
  if (!state.resumeAfterBackground) void releaseProfileFeaturedBgmSession({ resume: false });
  if (!isBgmPlaybackForeground()) releaseSiteMediaSession(window);
}

async function stopProfileFeaturedBgmForPersonalPlayer() {
  const state = profileFeaturedBgmState;
  if (!state) return;

  state.resumeAfterBackground = false;
  state.wantsPlayback = false;
  state.playing = false;
  state.playRequest += 1;
  try {
    state.audio.pause();
  } catch (error) {
    console.warn('[profile] featured BGM stop failed:', error);
  }

  updateProfileFeaturedBgmUi({ track: state.track, isPlaying: false });
  await releaseProfileFeaturedBgmSession({ resume: false });
}

async function initProfileFeaturedBgm(
  profileRow = null,
  { isOwnProfile = false } = {},
) {
  await destroyProfileFeaturedBgm({
    hide: true,
    resumePersonal: false,
    preservePersonalSession: true,
  });

  if (String(document.body?.dataset?.page || '') !== 'profile') {
    await releaseProfileFeaturedBgmSession({ resume: true });
    return;
  }

  const itemId = String(
    profileRow?.profile_featured_bgm_item_id || '',
  ).trim();

  const track = getProfileFeaturedBgmTrack(itemId);
  if (!isUsableProfileBgmTrack(track)) {
    await releaseProfileFeaturedBgmSession({ resume: true });
    return;
  }

  const button = $('profileFeaturedBgmBtn');
  const image = $('profileFeaturedBgmImage');
  if (!button || !image) {
    await releaseProfileFeaturedBgmSession({ resume: true });
    return;
  }

  const audio = new Audio();
  const controller = new AbortController();
  const { signal } = controller;

  audio.preload = 'none';
  audio.src = track.audioPath;
  audio.loop = true;
  audio.playsInline = true;

  const state = {
    audio,
    controller,
    itemId,
    isOwnProfile,
    track,
    playRequest: 0,
    backgroundPaused: false,
    backgroundPosition: null,
    resumeAfterBackground: false,
    wantsPlayback: false,
    playing: false,
  };

  profileFeaturedBgmState = state;

  audio.addEventListener(
    'play',
    () => {
      if (profileFeaturedBgmState !== state) return;
      if (!isBgmPlaybackForeground() || state.backgroundPaused) {
        releaseFeaturedBgmForBackground(state);
        return;
      }
      if (!state.wantsPlayback) {
        audio.pause();
        return;
      }
      state.playing = true;
      updateProfileFeaturedBgmUi({ track, isPlaying: true });
    },
    { signal },
  );

  audio.addEventListener(
    'pause',
    () => {
      if (profileFeaturedBgmState !== state) return;
      updateProfileFeaturedBgmUi({ track, isPlaying: false });
    },
    { signal },
  );

  audio.addEventListener(
    'error',
    () => {
      if (profileFeaturedBgmState !== state || state.backgroundPaused) return;
      state.playing = false;
      state.wantsPlayback = false;
      state.resumeAfterBackground = false;
      updateProfileFeaturedBgmUi({ track, isPlaying: false });
      void releaseProfileFeaturedBgmSession({ resume: true });
    },
    { signal },
  );

  image.addEventListener(
    'error',
    () => {
      if (profileFeaturedBgmState !== state) return;
      void destroyProfileFeaturedBgm({
        hide: true,
        resumePersonal: true,
      });
    },
    { signal, once: true },
  );

  updateProfileFeaturedBgmUi({ track, isPlaying: false, isOwnProfile });

  button.addEventListener(
    'click',
    async () => {
      if (profileFeaturedBgmState !== state) return;

      if (!audio.paused || (state.wantsPlayback && !state.playing)) {
        state.resumeAfterBackground = false;
        state.wantsPlayback = false;
        state.playing = false;
        state.playRequest += 1;
        audio.pause();
        updateProfileFeaturedBgmUi({ track, isPlaying: false });
        await releaseProfileFeaturedBgmSession({ resume: true });
        return;
      }

      await playProfileFeaturedBgm(state);
    },
    { signal },
  );

  const pauseFeaturedBgmForBackground = () => releaseFeaturedBgmForBackground(state);
  const resumeFeaturedBgmForForeground = () => {
    if (!state.resumeAfterBackground || !state.backgroundPaused || !isBgmPlaybackForeground()) return;
    const request = state.playRequest;
    // Both visibilitychange and the native lifecycle can report foreground.
    setTimeout(() => {
      if (state.playRequest !== request || signal.aborted) return;
      void playProfileFeaturedBgm(state, { resumeBackground: true });
    }, 0);
  };
  window.addEventListener('mallin:app-backgrounded', pauseFeaturedBgmForBackground, { signal });
  window.addEventListener('mallin:app-foregrounded', resumeFeaturedBgmForForeground, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!isBgmPlaybackForeground()) pauseFeaturedBgmForBackground();
    else resumeFeaturedBgmForForeground();
  }, { signal });

  window.addEventListener(
    PERSONAL_BGM_PLAY_EVENT,
    () => {
      void stopProfileFeaturedBgmForPersonalPlayer();
    },
    { signal },
  );

  window.addEventListener(
    'mallin:before-pjax-swap',
    (event) => {
      const preservePersonalSession = isProfilePageUrl(event?.detail?.to);
      void destroyProfileFeaturedBgm({
        hide: true,
        resumePersonal: !preservePersonalSession,
        preservePersonalSession,
      });
    },
    { signal },
  );

  window.addEventListener(
    'pagehide',
    () => {
      void destroyProfileFeaturedBgm({
        hide: true,
        resumePersonal: false,
        preservePersonalSession: true,
      });
    },
    { signal, once: true },
  );

  if (!isBgmPlaybackForeground()) pauseFeaturedBgmForBackground();

  const shouldAutoPlay = await shouldPlaySecondaryAudio(window);
  if (profileFeaturedBgmState !== state || !shouldAutoPlay || state.backgroundPaused || !isBgmPlaybackForeground()) return;
  await waitForBgmResumeCheck();
  if (profileFeaturedBgmState !== state || state.backgroundPaused || !isBgmPlaybackForeground()) return;
  const { isPlaying, isStarting } = getBgmPlaybackState();
  if (isPlaying || isStarting) return;

  await playProfileFeaturedBgm(state, { autoPlay: true });
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getTargetUserIdFromUrl() {
  const sp = new URLSearchParams(window.location.search);
  return String(sp.get('user') || '').trim();
}

function trimCommentPreview(text, max = 70) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return '(내용 없음)';

  const parts = clean.split(/(\[emo:[a-z0-9-]+\])/gi).filter(Boolean);

  let result = '';
  let length = 0;
  let truncated = false;

  for (const part of parts) {
    const isToken = /^\[emo:[a-z0-9-]+\]$/i.test(part);
    const unitLength = isToken ? 2 : part.length;

    if (length + unitLength > max) {
      if (!isToken) {
        const remain = Math.max(0, max - length);
        if (remain > 0) {
          result += part.slice(0, remain);
        }
      }
      truncated = true;
      break;
    }

    result += part;
    length += unitLength;
  }

  return truncated ? `${result}...` : result;
}

function formatDateTime(dateStr) {
  if (!dateStr) return '-';

  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '-';

  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(
    2,
    '0',
  )}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(
    2,
    '0',
  )}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function isValidNickname(v) {
  return String(v || '').trim().length >= 2;
}

function normalizeProfileBio(value, { preserveLineBreaks = false } = {}) {
  const raw = String(value ?? '');

  const normalized = preserveLineBreaks
    ? raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    : raw.replace(/\s+/g, ' ');

  const trimmed = normalized.trim();
  if (!trimmed) return '';

  return trimmed.slice(0, 100);
}

function getOwnProfileBioPlaceholder() {
  return '이 자리에 자기소개를 작성할 수 있어. 프로필 설정을 이용해!';
}

function setMsg(text, color = 'var(--color-text-sub)') {
  const el = $('profileMsg');
  if (!el) return;
  el.textContent = text;
  el.style.color = color;
}

async function saveInventoryChange(listEl, {
  apply, restore, persist, change, successMessage, failureMessage,
}) {
  const key = `${change.userId}:${listEl.id}`;
  if (pendingInventorySaves.has(key)) return false;

  listEl.setAttribute('aria-busy', 'true');
  const result = (async () => {
    try {
      apply();
      await persist();
    } catch (error) {
      console.error(`[profile] ${change.source} save failed:`, error);
      if (listEl.isConnected) {
        restore();
        setMsg(failureMessage, 'red');
      }
      return false;
    }

    if (listEl.isConnected) setMsg(successMessage, 'green');
    emitEquipmentChanged(change);
    return true;
  })();
  pendingInventorySaves.set(key, { userId: change.userId, result });

  try {
    return await result;
  } finally {
    pendingInventorySaves.delete(key);
    listEl.removeAttribute('aria-busy');
  }
}

function saveProfileEquipment(listEl, profileRow, patch, render, feedback) {
  return saveInventoryChange(listEl, {
    ...feedback,
    apply: () => render({ ...profileRow, ...patch }),
    restore: () => render(profileRow),
    persist: () => updateProfileRow(profileRow.id, {
      ...patch,
      updated_at: new Date().toISOString(),
    }),
  });
}

function getProfileImageSrc(url) {
  return String(url || '').trim() || DEFAULT_PROFILE_IMAGE;
}

function getCharacterImageSrc(url) {
  return String(url || '').trim() || DEFAULT_CHARACTER_IMAGE;
}

function formatPickleAmount(value) {
  return `${Number(value || 0)} 🥒`;
}

function getSeoulDateKey() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  return formatter.format(new Date());
}

function updateTodayPickleStatus(entries = []) {
  const postEl = $('profileTodayPostPickle');
  const commentEl = $('profileTodayCommentPickle');

  if (!postEl || !commentEl) return;

  const todayKey = getSeoulDateKey();

  const todayEntries = (entries || []).filter(
    (entry) => String(entry?.awarded_on || '') === todayKey,
  );

  const todayPostCount = todayEntries.filter(
    (entry) =>
      entry?.reason_code === 'post_create' && Number(entry?.amount || 0) > 0,
  ).length;

  postEl.textContent = `${Math.min(todayPostCount, 3)} / 3`;
  commentEl.textContent = '게시물당 1회';
}

function getTodayPicklePopupStats(entries = []) {
  const todayKey = getSeoulDateKey();

  const todayEntries = (entries || []).filter(
    (entry) => String(entry?.awarded_on || '') === todayKey,
  );

  const attendanceDone = todayEntries.some(
    (entry) =>
      entry?.reason_code === 'attendance' && Number(entry?.amount || 0) > 0,
  );

  const postCount = todayEntries.filter(
    (entry) =>
      entry?.reason_code === 'post_create' && Number(entry?.amount || 0) > 0,
  ).length;

  const commentCount = todayEntries.filter(
    (entry) =>
      entry?.reason_code === 'comment_post' && Number(entry?.amount || 0) > 0,
  ).length;

  return {
    attendanceDone,
    postCount,
    commentCount,
  };
}

function closePicklePanel() {
  const btn = $('pickleBtn');
  const panel = $('picklePanel');

  if (!btn || !panel) return;

  panel.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
}

function openPicklePanel() {
  const btn = $('pickleBtn');
  const panel = $('picklePanel');

  if (!btn || !panel) return;

  panel.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
}

function initPicklePopup({
  pageName = '',
  isOwnProfile = false,
  balance = 0,
  entries = [],
} = {}) {
  const menu = $('pickleMenu');
  const btn = $('pickleBtn');
  const panel = $('picklePanel');
  const closeBtn = $('pickleCloseBtn');
  const balanceEl = $('pickleBalanceValue');
  const attendanceEl = $('pickleAttendanceStatus');
  const postEl = $('picklePostStatus');
  const commentEl = $('pickleCommentStatus');

  if (!menu || !btn || !panel) return;

  const shouldShow = pageName === 'profile' && isOwnProfile;

  menu.hidden = !shouldShow;
  if (!shouldShow) {
    closePicklePanel();
    return;
  }

  const { attendanceDone, postCount, commentCount } =
    getTodayPicklePopupStats(entries);

  if (balanceEl) {
    balanceEl.textContent = formatPickleAmount(balance);
  }

  if (attendanceEl) {
    attendanceEl.textContent = attendanceDone ? '완료 ✅' : '미완료 ❌';
  }

  if (postEl) {
    postEl.textContent = `${Math.min(postCount, 3)} / 3`;
  }

  if (commentEl) {
    commentEl.textContent = '게시물당 1회';
  }

  btn.onclick = (event) => {
    event.preventDefault();

    const isOpen = !panel.hidden;
    if (isOpen) {
      closePicklePanel();
      return;
    }

    openPicklePanel();
  };

  closeBtn?.addEventListener('click', () => {
    closePicklePanel();
  });

  panel.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  document.addEventListener('click', (event) => {
    if (panel.hidden) return;
    if (menu.contains(event.target)) return;
    closePicklePanel();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closePicklePanel();
    }
  });
}

function updatePickleSummary(balance = 0, isVisible = false) {
  const balanceEl = $('profilePickleBalance');
  const sectionEl = $('profilePickleSection');

  if (balanceEl) {
    balanceEl.textContent = formatPickleAmount(balance);
  }

  if (sectionEl) {
    sectionEl.hidden = !isVisible;
  }
}

function getPickleReasonLabel(entry) {
  const label = String(entry?.reason_label || '').trim();
  if (label) return label;

  if (entry?.reason_code === 'weekly_attendance_bonus') {
    return '주간 출석 보너스';
  }

  return '피클 획득';
}

function getPickleDescription(entry) {
  const description = String(entry?.description || '').trim();
  if (description) return description;

  if (entry?.reason_code === 'weekly_attendance_bonus') {
    return '월요일부터 일요일까지 7일 출석을 완료해서 보너스를 받았어.';
  }

  return '피클 내역이야.';
}

function renderPickleRow(entry) {
  const amount = Number(entry?.amount || 0);
  const amountText = amount > 0 ? `+${amount} 피클` : `${amount} 피클`;
  const reasonLabel = getPickleReasonLabel(entry);
  const description = getPickleDescription(entry);

  return `
    <div class="profile-row profile-row--pickle">
      <div class="profile-row__main">
        <div class="profile-row__title">${escapeHtml(reasonLabel)}</div>
        <div class="profile-row__body">${escapeHtml(
          description,
        )}</div>
      </div>
      <div class="profile-row__side">
        <span class="profile-row__amount">${escapeHtml(amountText)}</span>
        <span class="profile-row__meta">${formatDateTime(
          entry?.created_at,
        )}</span>
      </div>
    </div>
  `;
}

function renderMyPostRow(post) {
  return `
    <a class="profile-row" href="${post.url}">
      <div class="profile-row__main">
        <div class="profile-row__title">${escapeHtml(post.title)}</div>
      </div>
      <span class="profile-row__meta">
        ${formatMMDD(post.date)}
      </span>
    </a>
  `;
}

function renderMyCommentRow(comment, postMap) {
  const post = postMap.get(Number(comment.post_id));
  const postTitle = post?.title || `게시물 #${comment.post_id}`;
  const postUrl = `./post.html?id=${encodeURIComponent(comment.post_id)}`;
  const isPrivatePost = !!post?.is_private;

  const preview = isPrivatePost
    ? '비밀 게시글의 댓글은 프로필에서 내용이 표시되지 않아.'
    : trimCommentPreview(comment.body);

  return `
    <a class="profile-row" href="${postUrl}">
      <div class="profile-row__main">
        <div class="profile-row__title">${escapeHtml(postTitle)}</div>
        <div class="profile-row__body">
          ${renderTextWithEmoticons(preview, {
            imageClass: 'inline-emoticon inline-emoticon--compact',
          })}
        </div>      </div>
      <span class="profile-row__meta">
        ${formatDateTime(comment.created_at)}
      </span>
    </a>
  `;
}

function renderPreviewList({
  items = [],
  limit = 3,
  listEl,
  emptyHtml = '',
  renderItem,
}) {
  if (!listEl) return;

  if (!items.length) {
    listEl.innerHTML = emptyHtml;
    return;
  }

  listEl.innerHTML = items.slice(0, limit).map(renderItem).join('');
}

async function loadProfileRowWithFeaturedBgmFallback(tableName, userId, fields) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROFILE_REQUEST_TIMEOUT_MS);
  const fetchRow = (columns) => supabase
    .from(tableName)
    .select(columns.join(', '))
    .eq('id', userId)
    .abortSignal(controller.signal)
    .maybeSingle();

  try {
    const { data, error } = await fetchRow(fields);
    if (!error) return data || null;
    if (controller.signal.aborted) throw error;

    const fallbackFields = fields.filter(
      (field) => field !== 'profile_featured_bgm_item_id',
    );
    const { data: fallbackData, error: fallbackError } = await fetchRow(fallbackFields);
    if (fallbackError) throw fallbackError;

    console.warn(
      '[profile] featured BGM field unavailable; using default profile BGM',
    );
    return fallbackData
      ? { ...fallbackData, profile_featured_bgm_item_id: null }
      : null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function loadProfileRow(userId) {
  const pending = [...pendingInventorySaves.values()]
    .filter((save) => save.userId === userId);
  if (pending.length) {
    await Promise.allSettled(pending.map((save) => save.result));
  }

  return loadProfileRowWithFeaturedBgmFallback('profiles', userId, [
    'id',
    'nickname',
    'bio',
    'profile_image_url',
    'equipped_character_image_url',
    'equipped_character_effect_item_id',
    'bgm_selected_track_ids',
    'bgm_current_track_id',
    'profile_featured_bgm_item_id',
    'created_at',
    'updated_at',
    'equipped_profile_background_item_id',
    'equipped_profile_frame_item_id',
  ]);
}

async function loadPublicProfileRow(userId) {
  return loadProfileRowWithFeaturedBgmFallback('public_profiles', userId, [
    'id',
    'nickname',
    'bio',
    'profile_image_url',
    'equipped_character_image_url',
    'equipped_character_effect_item_id',
    'equipped_profile_background_item_id',
    'equipped_profile_frame_item_id',
    'profile_featured_bgm_item_id',
    'created_at',
    'updated_at',
  ]);
}

async function loadOwnedCharacters(userId) {
  const { data, error } = await supabase
    .from('user_characters')
    .select(
      'id, character_code, character_name, base_image_path, preview_image_path, acquired_reason, acquired_at, display_order',
    )
    .eq('user_id', userId)
    .order('display_order', { ascending: true })
    .order('acquired_at', { ascending: true });

  if (error) throw error;
  return data || [];
}

async function loadCharacterInventory(userId) {
  const { data, error } = await supabase
    .from('user_character_skins')
    .select(
      'id, character_code, skin_code, skin_name, image_path, acquired_reason, acquired_at, display_order',
    )
    .eq('user_id', userId)
    .order('display_order', { ascending: true })
    .order('acquired_at', { ascending: true });

  if (error) throw error;
  return data || [];
}

async function loadOwnedStoreItemIdsByUserId(userId) {
  const { data, error } = await supabase
    .from('user_store_items')
    .select('item_id')
    .eq('user_id', userId);

  if (error) throw error;

  return new Set((data || []).map((row) => String(row?.item_id || '').trim()));
}

function getCharacterEffectContext() {
  return document.body?.dataset?.page === 'inventory'
    ? 'inventory'
    : 'profile';
}

function renderEquippedCharacterEffectOnPreview(effectItemId = '') {
  const previewEl = $('profileCharacterImage');
  if (!previewEl) return;

  const wrapEl = previewEl.closest('.character-effect-wrap');
  if (!wrapEl) return;

  const effect = getCharacterEffectRenderMeta(
    effectItemId,
    getCharacterEffectContext(),
  );
  replaceCharacterEffect(wrapEl, effect);
}

function getOwnedCharacterEffectRows(ownedStoreItemIds = new Set()) {
  return CHARACTER_EFFECT_CATALOG.map((item) => ({
    ...item,
    isOwned: ownedStoreItemIds.has(item.itemId),
  })).sort(
    (a, b) => Number(a?.displayOrder || 999) - Number(b?.displayOrder || 999),
  );
}

function renderCharacterEffectCard(item, equippedEffectItemId = '') {
  const isOwned = item?.isOwned === true;
  const isEquipped =
    String(item?.itemId || '').trim() ===
    String(equippedEffectItemId || '').trim();

  const detailHref = getStoreItemDetailHref(item.itemId);
  const effect = getCharacterEffectRenderMeta(item.itemId, 'inventory');

  const metaText = !isOwned
    ? '미보유 · 클릭하면 구매페이지로 이동'
    : isEquipped
      ? '현재 장착 중 · 클릭하면 해제'
      : '클릭해서 장착';

  return `
    <button
      type="button"
      class="profile-character-card profile-character-effect-card ${isEquipped ? 'is-equipped' : ''} ${!isOwned ? 'is-locked' : ''}"
      data-character-effect-item-id="${escapeHtml(item.itemId)}"
      data-owned="${isOwned ? 'true' : 'false'}"
      data-store-href="${escapeHtml(detailHref)}"
    >
      <div class="profile-character-effect-card__thumb">
        <span class="character-effect-wrap profile-character-effect-card__stage" aria-hidden="true">
          <img
            class="profile-character-effect-card__character character-effect-character"
            src="${DEFAULT_CHARACTER_IMAGE}"
            alt=""
          />
          ${renderCharacterEffectHtml(effect)}
        </span>
      </div>

      <div class="profile-character-card__name">
        ${escapeHtml(item.name)}
      </div>

      <div class="profile-character-card__meta ${!isOwned ? 'is-locked' : ''}">
        ${metaText}
      </div>
    </button>
  `;
}

function renderCharacterEffectSection({
  isOwnProfile = false,
  profileRow = null,
  ownedStoreItemIds = new Set(),
}) {
  const wrapEl = $('profileCharacterEffectWrap');
  const listEl = $('profileCharacterEffectList');

  renderEquippedCharacterEffectOnPreview(
    profileRow?.equipped_character_effect_item_id,
  );

  if (!wrapEl || !listEl) return;

  wrapEl.hidden = !isOwnProfile;
  if (!isOwnProfile) return;

  const rows = getOwnedCharacterEffectRows(ownedStoreItemIds);
  const equippedEffectItemId = String(
    profileRow?.equipped_character_effect_item_id || '',
  ).trim();

  const sortedRows = sortEquippedItemFirst(
    rows,
    (item) =>
      String(item?.itemId || '').trim() === String(equippedEffectItemId).trim(),
  );

  listEl.innerHTML = sortedRows
    .map((item) => renderCharacterEffectCard(item, equippedEffectItemId))
    .join('');
  prepareCharacterEffects(listEl);

  applyInventoryLimitByIds(
    'profileCharacterEffectWrap',
    'profileCharacterEffectList',
  );

  Array.from(
    listEl.querySelectorAll('[data-character-effect-item-id]'),
  ).forEach((button) => {
    button.addEventListener('click', async () => {
      const isOwned = button.dataset.owned === 'true';
      const storeHref = String(button.dataset.storeHref || '').trim();
      const effectItemId = String(
        button.dataset.characterEffectItemId || '',
      ).trim();

      if (!isOwned) {
        if (storeHref) await navigateSitePage(storeHref);
        return;
      }

      const isEquipped =
        effectItemId ===
        String(profileRow?.equipped_character_effect_item_id || '').trim();

      const nextEffectItemId = isEquipped ? null : effectItemId;

      await saveProfileEquipment(listEl, profileRow, {
        equipped_character_effect_item_id: nextEffectItemId,
      }, (row) => renderCharacterEffectSection({
        isOwnProfile, profileRow: row, ownedStoreItemIds,
      }), {
        change: {
          userId: profileRow.id,
          source: 'profile-character-effect',
          changed: ['characterEffect'],
        },
        successMessage: isEquipped ? '캐릭터 효과 해제 완료!' : '캐릭터 효과 장착 완료!',
        failureMessage: '캐릭터 효과 저장 중 오류가 발생했어.',
      });
    });
  });
}

function getDefaultBgmTrackId() {
  return (
    String(
      BGM_CATALOG.find((track) => track?.isDefault)?.id || DEFAULT_BGM_TRACK_ID,
    ).trim() || DEFAULT_BGM_TRACK_ID
  );
}

function normalizeCharacterCode(value) {
  return String(value || '').trim() || DEFAULT_CHARACTER_CODE;
}

function getSafeCharacterRows(characterRows = []) {
  const ownedMap = new Map(
    (characterRows || []).map((row) => [
      normalizeCharacterCode(row?.character_code),
      {
        ...row,
        character_code: normalizeCharacterCode(row?.character_code),
        character_name: String(row?.character_name || '').trim() || '캐릭터',
        base_image_path: getCharacterImageSrc(
          row?.base_image_path || row?.preview_image_path,
        ),
        preview_image_path: getCharacterImageSrc(
          row?.preview_image_path || row?.base_image_path,
        ),
        is_owned: true,
        store_item_id: null,
      },
    ]),
  );

  const merged = CHARACTER_CATALOG.map((item) => {
    const code = normalizeCharacterCode(item?.character_code);
    const owned = ownedMap.get(code);

    if (owned) {
      return {
        ...item,
        ...owned,
        is_owned: true,
        store_item_id: item?.store_item_id || null,
      };
    }

    return {
      character_code: code,
      character_name: String(item?.character_name || '').trim() || '캐릭터',
      base_image_path: getCharacterImageSrc(item?.base_image_path),
      preview_image_path: getCharacterImageSrc(item?.preview_image_path),
      display_order: Number(item?.display_order || 999),
      is_owned: code === DEFAULT_CHARACTER_CODE,
      store_item_id: item?.store_item_id || null,
    };
  });

  if (!merged.length) {
    merged.push({
      character_code: DEFAULT_CHARACTER_CODE,
      character_name: DEFAULT_CHARACTER_NAME,
      base_image_path: DEFAULT_CHARACTER_IMAGE,
      preview_image_path: DEFAULT_CHARACTER_IMAGE,
      display_order: 1,
      is_owned: true,
      store_item_id: null,
    });
  }

  return merged.sort((a, b) => {
    const orderDiff =
      Number(a?.display_order || 999) - Number(b?.display_order || 999);
    if (orderDiff !== 0) return orderDiff;

    return String(a?.character_name || '').localeCompare(
      String(b?.character_name || ''),
      'ko',
    );
  });
}

function getSafeSkinRows(skinRows = [], characterRows = []) {
  const ownedCharacterCodeSet = new Set(
    (characterRows || [])
      .filter((row) => row?.is_owned !== false)
      .map((row) => normalizeCharacterCode(row?.character_code)),
  );

  const ownedMap = new Map(
    (skinRows || []).map((row) => {
      const skinCode = String(row?.skin_code || '').trim() || DEFAULT_SKIN_CODE;
      const requirement = getSkinParentRequirementBySkinCode(skinCode);

      return [
        skinCode,
        {
          ...row,
          character_code: normalizeCharacterCode(row?.character_code),
          skin_code: skinCode,
          skin_name: String(row?.skin_name || '').trim() || DEFAULT_SKIN_NAME,
          image_path: getCharacterImageSrc(row?.image_path),
          is_owned: true,
          is_parent_owned:
            !requirement ||
            ownedCharacterCodeSet.has(
              normalizeCharacterCode(requirement.character_code),
            ),
          required_character_name: requirement?.character_name || '',
          required_store_item_id: requirement?.parent_store_item_id || null,
          store_item_id: null,
        },
      ];
    }),
  );

  const visibleSkins = CHARACTER_SKIN_CATALOG.filter(
    (item) => !item.random_box_reward || ownedMap.has(item.skin_code),
  );
  const merged = visibleSkins.map((item) => {
    const skinCode = String(item?.skin_code || '').trim() || DEFAULT_SKIN_CODE;
    const requirement = getSkinParentRequirementBySkinCode(skinCode);
    const owned = ownedMap.get(skinCode);

    if (owned) {
      return {
        ...item,
        ...owned,
        is_owned: true,
        is_parent_owned:
          !requirement ||
          ownedCharacterCodeSet.has(
            normalizeCharacterCode(requirement.character_code),
          ),
        required_character_name: requirement?.character_name || '',
        required_store_item_id: requirement?.parent_store_item_id || null,
        store_item_id: item?.store_item_id || null,
      };
    }

    return {
      character_code: normalizeCharacterCode(item?.character_code),
      skin_code: skinCode,
      skin_name: String(item?.skin_name || '').trim() || DEFAULT_SKIN_NAME,
      image_path: getCharacterImageSrc(item?.image_path),
      display_order: Number(item?.display_order || 999),
      is_owned: skinCode === DEFAULT_SKIN_CODE,
      is_parent_owned:
        !requirement ||
        ownedCharacterCodeSet.has(
          normalizeCharacterCode(requirement.character_code),
        ),
      required_character_name: requirement?.character_name || '',
      required_store_item_id: requirement?.parent_store_item_id || null,
      store_item_id: item?.store_item_id || null,
    };
  });

  (skinRows || []).forEach((row) => {
    const skinCode = String(row?.skin_code || '').trim() || DEFAULT_SKIN_CODE;
    if (
      merged.some((item) => String(item?.skin_code || '').trim() === skinCode)
    ) {
      return;
    }

    const requirement = getSkinParentRequirementBySkinCode(skinCode);

    merged.push({
      character_code: normalizeCharacterCode(row?.character_code),
      skin_code: skinCode,
      skin_name: String(row?.skin_name || '').trim() || DEFAULT_SKIN_NAME,
      image_path: getCharacterImageSrc(row?.image_path),
      display_order: Number(row?.display_order || 999),
      is_owned: true,
      is_parent_owned:
        !requirement ||
        ownedCharacterCodeSet.has(
          normalizeCharacterCode(requirement.character_code),
        ),
      required_character_name: requirement?.character_name || '',
      required_store_item_id: requirement?.parent_store_item_id || null,
      store_item_id: null,
    });
  });

  if (!merged.length) {
    merged.push({
      character_code: DEFAULT_CHARACTER_CODE,
      skin_code: DEFAULT_SKIN_CODE,
      skin_name: DEFAULT_SKIN_NAME,
      image_path: DEFAULT_CHARACTER_IMAGE,
      display_order: 1,
      is_owned: true,
      is_parent_owned: true,
      required_character_name: '',
      required_store_item_id: null,
      store_item_id: null,
    });
  }

  return merged.sort((a, b) => {
    const orderDiff =
      Number(a?.display_order || 999) - Number(b?.display_order || 999);
    if (orderDiff !== 0) return orderDiff;

    return String(a?.skin_name || '').localeCompare(
      String(b?.skin_name || ''),
      'ko',
    );
  });
}

const INVENTORY_MOBILE_QUERY = '(max-width: 700px)';

const INVENTORY_LIMIT_TARGETS = [
  {
    wrapId: 'profileCharacterCharacterWrap',
    listId: 'profileCharacterList',
  },
  {
    wrapId: 'profileCharacterSkinWrap',
    listId: 'profileCharacterSkinList',
  },
  {
    wrapId: 'profileCharacterEffectWrap',
    listId: 'profileCharacterEffectList',
  },
  {
    wrapId: 'profileBackgroundWrap',
    listId: 'profileBackgroundList',
  },
  {
    wrapId: 'profileFrameWrap',
    listId: 'profileFrameList',
  },
  {
    wrapId: 'profileBgmWrap',
    listId: 'profileBgmList',
  },
  {
    wrapId: 'profileEmoticonWrap',
    listId: 'profileEmoticonList',
  },
];

const INVENTORY_HASH_TARGET_MAP = {
  'character-inventory': 'profileCharacterCharacterWrap',
  'skin-inventory': 'profileCharacterSkinWrap',
  'character-effect-inventory': 'profileCharacterEffectWrap',
  'profile-background-inventory': 'profileBackgroundWrap',
  'profile-frame-inventory': 'profileFrameWrap',
  'bgm-inventory': 'profileBgmWrap',
  'emoticon-inventory': 'profileEmoticonWrap',
};

const INVENTORY_VISIBLE_LIMITS = {
  profileCharacterSkinList: 6,
  profileBackgroundList: 4,
  profileFrameList: 4,
  profileBgmList: 6,
  profileEmoticonList: 6,
};

let inventoryResizeTimer = null;
let inventoryLimitResizeBound = false;

function sortEquippedItemFirst(items = [], isEquippedFn) {
  return [...items]
    .map((item, index) => ({
      item,
      index,
      isEquipped: !!isEquippedFn?.(item),
    }))
    .sort((a, b) => {
      if (a.isEquipped !== b.isEquipped) {
        return a.isEquipped ? -1 : 1;
      }

      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function getInventoryGridColumnCount(listEl) {
  if (!listEl) return 0;

  const gridTemplateColumns = window
    .getComputedStyle(listEl)
    .gridTemplateColumns.trim();

  if (!gridTemplateColumns || gridTemplateColumns === 'none') {
    return 0;
  }

  return gridTemplateColumns.split(/\s+/).filter(Boolean).length;
}

function getInventoryVisibleLimitByViewport(listEl) {
  const columnCount = getInventoryGridColumnCount(listEl);
  const fixedLimit = INVENTORY_VISIBLE_LIMITS[listEl?.id];
  // These two sections use an exact item count on every screen size.
  if (listEl?.id === 'profileBgmList' || listEl?.id === 'profileEmoticonList') {
    return fixedLimit;
  }

  const isMobile = window.matchMedia(INVENTORY_MOBILE_QUERY).matches;
  let limit;

  if (Number.isFinite(fixedLimit)) {
    limit = fixedLimit;
  } else if (isMobile) {
    limit = 4;
  } else if (columnCount > 0) {
    limit = Math.max(columnCount * 2, 4);
  } else {
    limit = listEl?.classList?.contains('profile-character-grid--bgm') ? 8 : 6;
  }

  // Fill the last visible row before starting another page.
  return columnCount > 0
    ? Math.ceil(limit / columnCount) * columnCount
    : limit;
}

function applyInventoryLimit({ wrapEl, listEl, revealIndex = -1 } = {}) {
  if (!wrapEl || !listEl) return;

  bindInventoryLimitResize();

  const cards = Array.from(listEl.children).filter((card) =>
    card.classList.contains('profile-character-card'),
  );
  const perPage = getInventoryVisibleLimitByViewport(listEl);
  const totalPages = Math.ceil(cards.length / perPage);
  const requestedPage = revealIndex >= 0
    ? Math.floor(revealIndex / perPage) + 1
    : Number(listEl.dataset.inventoryPage) || 1;
  const page = Math.max(1, Math.min(requestedPage, totalPages));
  const start = (page - 1) * perPage;
  listEl.dataset.inventoryPage = String(page);

  cards.forEach((card, index) => {
    card.classList.toggle('inventory-item-hidden', index < start || index >= start + perPage);
  });

  let pager = wrapEl.querySelector(':scope > .inventory-pagination');
  if (!pager && totalPages <= 1) return;
  if (!pager) {
    pager = document.createElement('nav');
    pager.className = 'list-pagination inventory-pagination';
    pager.setAttribute('aria-controls', listEl.id);
    listEl.insertAdjacentElement('afterend', pager);
  }

  const title = wrapEl.querySelector('h3')?.textContent.trim();
  pager.setAttribute('aria-label', title ? `${title} 페이지 이동` : '인벤토리 페이지 이동');
  function changePage(nextPage) {
    listEl.dataset.inventoryPage = String(nextPage);
    applyInventoryLimit({ wrapEl, listEl });
  }

  renderListPagination(pager, { page, totalPages, onPageChange: changePage });
  syncListSwipe(listEl, {
    page,
    totalPages,
    onPageChange: changePage,
    renderPreview(nextPage, pane) {
      const firstIndex = (nextPage - 1) * perPage;
      for (const card of cards.slice(firstIndex, firstIndex + perPage)) {
        const previewCard = card.cloneNode(true);
        previewCard.classList.remove('inventory-item-hidden');
        pane.append(previewCard);
      }
    },
  });
}

function applyInventoryLimitByIds(wrapId, listId, revealIndex) {
  applyInventoryLimit({
    wrapEl: $(wrapId),
    listEl: $(listId),
    revealIndex,
  });
}

function refreshInventoryLimits() {
  INVENTORY_LIMIT_TARGETS.forEach(({ wrapId, listId }) => {
    applyInventoryLimitByIds(wrapId, listId);
  });
}

function bindInventoryLimitResize() {
  if (inventoryLimitResizeBound) return;

  inventoryLimitResizeBound = true;

  window.addEventListener('resize', () => {
    window.clearTimeout(inventoryResizeTimer);

    inventoryResizeTimer = window.setTimeout(() => {
      refreshInventoryLimits();
    }, 120);
  });
}

function getInventoryHashTargetElement() {
  const rawHash = decodeURIComponent(
    String(window.location.hash || '')
      .replace(/^#/, '')
      .trim(),
  );

  if (!rawHash) return null;

  return (
    document.getElementById(rawHash) ||
    document.getElementById(INVENTORY_HASH_TARGET_MAP[rawHash] || '')
  );
}

function getNormalizedEquippedImageUrl({
  characterRows = [],
  skinRows = [],
  equippedImageUrl = '',
}) {
  const safeEquippedImageUrl = getCharacterImageSrc(equippedImageUrl);

  const usableOwnedSkin = (skinRows || []).find((row) => {
    return (
      row?.is_owned !== false &&
      row?.is_parent_owned !== false &&
      getCharacterImageSrc(row?.image_path) === safeEquippedImageUrl
    );
  });

  if (usableOwnedSkin) {
    return safeEquippedImageUrl;
  }

  const ownedCharacter = (characterRows || []).find((row) => {
    if (row?.is_owned === false) return false;

    return (
      getCharacterImageSrc(row?.base_image_path) === safeEquippedImageUrl ||
      getCharacterImageSrc(row?.preview_image_path) === safeEquippedImageUrl
    );
  });

  if (ownedCharacter) {
    return getCharacterImageSrc(
      ownedCharacter?.preview_image_path || ownedCharacter?.base_image_path,
    );
  }

  return DEFAULT_CHARACTER_IMAGE;
}

function getEquippedCharacterCode({
  characterRows = [],
  skinRows = [],
  equippedImageUrl = '',
}) {
  const safeEquippedImageUrl = getCharacterImageSrc(equippedImageUrl);

  const matchedSkin = skinRows.find(
    (row) =>
      row?.is_owned !== false &&
      row?.is_parent_owned !== false &&
      getCharacterImageSrc(row?.image_path) === safeEquippedImageUrl,
  );

  if (matchedSkin) {
    return normalizeCharacterCode(matchedSkin.character_code);
  }

  return normalizeCharacterCode(characterRows?.[0]?.character_code);
}

function renderOwnedCharacterCard(
  item,
  { isSelected = false, isEquipped = false } = {},
) {
  const isOwned = item?.is_owned !== false;
  const storeItemId = String(item?.store_item_id || '').trim();
  const detailHref = storeItemId ? getStoreItemDetailHref(storeItemId) : '';
  const metaText = isOwned
    ? isEquipped
      ? '현재 착용 캐릭터'
      : '보유 중'
    : '미보유 · 클릭하면 구매페이지로 이동';
  const extraMetaClass = isOwned ? '' : ' is-locked';

  return `
    <button
      type="button"
      class="profile-character-card ${isSelected ? 'is-selected' : ''} ${
        isEquipped ? 'is-equipped' : ''
      } ${!isOwned ? 'is-locked' : ''}"
      data-character-code="${escapeHtml(normalizeCharacterCode(item?.character_code))}"
      data-owned="${isOwned ? 'true' : 'false'}"
      data-store-href="${escapeHtml(detailHref)}"
    >
      <img
        class="profile-character-card__thumb"
        src="${escapeHtml(
          getCharacterImageSrc(
            item?.preview_image_path || item?.base_image_path,
          ),
        )}"
        alt="${escapeHtml(item?.character_name || '캐릭터')}"
      />
      <div class="profile-character-card__name">
        ${escapeHtml(item?.character_name || '캐릭터')}
      </div>
      <div class="profile-character-card__meta${extraMetaClass}">
        ${metaText}
      </div>
    </button>
  `;
}

function renderCharacterSkinCard(item, equippedImageUrl = '') {
  const imagePath = getCharacterImageSrc(item?.image_path);
  const isEquipped = imagePath === getCharacterImageSrc(equippedImageUrl);
  const isOwned = item?.is_owned !== false;
  const canEquip = item?.is_parent_owned !== false;
  const skinCode = String(item?.skin_code || '').trim();
  const isBasicSkin =
    skinCode === DEFAULT_SKIN_CODE || skinCode.endsWith('-basic');

  const storeItemId = String(item?.store_item_id || '').trim();
  const detailHref = storeItemId ? getStoreItemDetailHref(storeItemId) : '';

  const requiredCharacterName = String(
    item?.required_character_name || '',
  ).trim();
  const requiredStoreItemId = String(item?.required_store_item_id || '').trim();
  const requiredStoreHref = requiredStoreItemId
    ? getStoreItemDetailHref(requiredStoreItemId)
    : '';

  let metaText = '클릭해서 착용';
  if (!isOwned) {
    metaText = '미보유 · 클릭하면 구매페이지로 이동';
  } else if (!canEquip) {
    metaText = requiredCharacterName
      ? `${requiredCharacterName} 필요 · 클릭하면 구매페이지로 이동`
      : '기본 캐릭터 필요';
  } else if (isEquipped) {
    metaText = isBasicSkin
      ? '현재 착용 중'
      : '현재 착용 중 · 클릭하면 해제';
  }

  const extraMetaClass = isOwned && canEquip ? '' : ' is-locked';

  return `
    <button
      type="button"
      class="profile-character-card ${isEquipped ? 'is-equipped' : ''} ${
        !isOwned || !canEquip ? 'is-locked' : ''
      }"
      data-skin-code="${escapeHtml(skinCode)}"
      data-skin-image-path="${escapeHtml(imagePath)}"
      data-skin-name="${escapeHtml(item?.skin_name || '스킨')}"
      data-owned="${isOwned ? 'true' : 'false'}"
      data-can-equip="${canEquip ? 'true' : 'false'}"
      data-store-href="${escapeHtml(detailHref)}"
      data-required-store-href="${escapeHtml(requiredStoreHref)}"
      data-required-character-name="${escapeHtml(requiredCharacterName)}"
    >
      <img
        class="profile-character-card__thumb"
        src="${escapeHtml(imagePath)}"
        alt="${escapeHtml(item?.skin_name || '스킨')}"
      />
      <div class="profile-character-card__name">
        ${escapeHtml(item?.skin_name || '스킨')}
      </div>
      <div class="profile-character-card__meta${extraMetaClass}">
        ${metaText}
      </div>
    </button>
  `;
}

function renderCharacterInventoryItem(item, equippedImageUrl = '') {
  const imagePath = getCharacterImageSrc(item?.image_path);
  const isEquipped = imagePath === getCharacterImageSrc(equippedImageUrl);

  return `
    <div class="profile-character-card ${isEquipped ? 'is-equipped' : ''}">
      <img
        class="profile-character-card__thumb"
        src="${escapeHtml(imagePath)}"
        alt="${escapeHtml(item?.skin_name || '캐릭터')}"
      />
      <div class="profile-character-card__name">
        ${escapeHtml(item?.skin_name || '캐릭터')}
      </div>
      <div class="profile-character-card__meta">
        ${isEquipped ? '현재 착용 중' : '보유 중'}
      </div>
    </div>
  `;
}

function getBackgroundImageUrl(backgroundImage = '') {
  const match = String(backgroundImage || '').match(
    /url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/,
  );
  return String(match?.[1] || match?.[2] || match?.[3] || '').trim();
}

function getProfileColorToken(tokenName, fallback) {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(tokenName)
    .trim();
  return value || fallback;
}

function createProfileBioContrastController(cardEl, descEl) {
  let backgroundKey = '';
  let toneOverride = '';
  let resizeTimer = null;
  let animationFrame = null;
  let resizeObserver = null;
  let lastResult = null;

  const toneUpdater = createLatestProfileBioToneUpdater({
    analyze: profileBackgroundContrastAnalyzer.analyze,
    applyTone(tone, result) {
      lastResult = result;
      descEl.classList.toggle(PROFILE_BIO_LIGHT_CLASS, tone === 'light');
      cardEl.dataset.profileTextTone = tone;
    },
  });

  const getAnalysisOptions = () => {
    if (!cardEl.isConnected || !descEl.isConnected) return null;
    if (!cardEl.classList.contains('has-profile-background')) return null;

    const cardStyle = getComputedStyle(cardEl, '::before');
    const imageUrl = getBackgroundImageUrl(cardStyle.backgroundImage);
    if (!imageUrl) return null;

    const cardRect = cardEl.getBoundingClientRect();
    const descRect = descEl.getBoundingClientRect();
    const heroEl = descEl.closest('.profile-hero');

    return {
      imageUrl,
      cardRect: {
        width: cardRect.width,
        height: cardRect.height,
      },
      targetRect: {
        x: descRect.left - cardRect.left,
        y: descRect.top - cardRect.top,
        width: descRect.width,
        height: descRect.height,
      },
      backgroundPosition: cardStyle.backgroundPosition,
      overlayColor: heroEl
        ? getComputedStyle(heroEl).backgroundColor
        : 'transparent',
      cardBackgroundColor: getComputedStyle(cardEl).backgroundColor,
      defaultTextColor: getProfileColorToken('--color-text-sub', '#666666'),
      lightTextColor: getProfileColorToken('--color-surface', '#ffffff'),
      toneOverride,
    };
  };

  const analyzeCurrentBackground = () => {
    animationFrame = null;
    // Catalog tones also apply when the biography is empty or hidden.
    if (toneOverride && backgroundKey) {
      void toneUpdater.update({ imageUrl: backgroundKey, toneOverride });
      return;
    }
    const options = getAnalysisOptions();
    if (!options) {
      toneUpdater.reset('no-background');
      return;
    }
    void toneUpdater.update(options);
  };

  const schedule = (delay = 0) => {
    if (resizeTimer !== null) {
      window.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }

    const queueFrame = () => {
      resizeTimer = null;
      animationFrame = window.requestAnimationFrame(analyzeCurrentBackground);
    };

    if (delay > 0) {
      resizeTimer = window.setTimeout(queueFrame, delay);
    } else {
      queueFrame();
    }
  };

  const handleResize = () => schedule(140);
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(cardEl);
    resizeObserver.observe(descEl);
  } else {
    window.addEventListener('resize', handleResize, { passive: true });
  }

  return {
    cardEl,
    updateBackground(background = null) {
      const nextBackgroundKey = background
        ? [
            background.pcImagePath || '',
            background.mobileImagePath || '',
            background.profileBioTone || '',
          ].join('|')
        : '';

      toneOverride =
        background?.profileBioTone === 'light' ||
        background?.profileBioTone === 'default'
          ? background.profileBioTone
          : '';

      if (nextBackgroundKey === backgroundKey) {
        if (nextBackgroundKey) schedule();
        return;
      }

      backgroundKey = nextBackgroundKey;
      toneUpdater.reset(
        nextBackgroundKey ? 'background-changing' : 'no-background',
      );
      if (nextBackgroundKey) schedule();
    },
    schedule,
    getLastResult() {
      return lastResult;
    },
    destroy() {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      toneUpdater.reset('destroyed');
    },
  };
}

function syncProfileBioContrast(cardEl, background = null) {
  const descEl = cardEl?.querySelector?.('#profileDesc');
  if (!descEl) return;

  if (profileBioContrastController?.cardEl !== cardEl) {
    profileBioContrastController?.destroy();
    profileBioContrastController = createProfileBioContrastController(
      cardEl,
      descEl,
    );
  }

  profileBioContrastController.updateBackground(background);
}

function destroyProfileBioContrastController() {
  profileBioContrastController?.destroy();
  profileBioContrastController = null;
}

window.addEventListener('mallin:before-pjax-swap', () => {
  destroyProfileBioContrastController();
});

function setProfileBackgroundStyle(targetEl, backgroundItemId = '') {
  if (!targetEl) return;

  const background = getProfileBackgroundByItemId(backgroundItemId);

  if (!background) {
    targetEl.classList.remove('has-profile-background');
    targetEl.style.removeProperty('--profile-bg-desktop');
    targetEl.style.removeProperty('--profile-bg-mobile');
    syncProfileBioContrast(targetEl, null);
    return;
  }

  targetEl.classList.add('has-profile-background');
  targetEl.style.setProperty(
    '--profile-bg-desktop',
    `url("${background.pcImagePath}")`,
  );
  targetEl.style.setProperty(
    '--profile-bg-mobile',
    `url("${background.mobileImagePath || background.pcImagePath}")`,
  );
  syncProfileBioContrast(targetEl, background);
}

function applyProfileBackground(profileRow = {}) {
  const pageName = String(document.body?.dataset?.page || '')
    .trim()
    .toLowerCase();

  const equippedBackgroundItemId = String(
    profileRow?.equipped_profile_background_item_id || '',
  ).trim();

  document.querySelectorAll('.profile-card').forEach((cardEl) => {
    if (cardEl.classList.contains('inventory-card')) return;

    // 프로필 설정 페이지는 꾸미기 결과를 보여주는 곳이 아니므로
    // 장착된 프로필 배경 이미지를 적용하지 않는다.
    if (pageName === 'profile-setting') {
      setProfileBackgroundStyle(cardEl, '');
      return;
    }

    setProfileBackgroundStyle(cardEl, equippedBackgroundItemId);
  });

  document
    .querySelectorAll('.inventory-profile-preview')
    .forEach((previewEl) => {
      setProfileBackgroundStyle(previewEl, equippedBackgroundItemId);
    });
}

function renderProfileBackgroundCard(item, equippedBackgroundItemId = '') {
  const isOwned = item?.isOwned === true;
  const isEquipped =
    String(item?.itemId || '').trim() ===
    String(equippedBackgroundItemId || '').trim();

  const detailHref = getStoreItemDetailHref(item.itemId);

  const metaText = !isOwned
    ? '미보유 · 클릭하면 구매페이지로 이동'
    : isEquipped
      ? '현재 장착 중 · 클릭하면 해제'
      : '클릭해서 장착';

  return `
    <button
      type="button"
      class="profile-character-card profile-background-card ${isEquipped ? 'is-equipped' : ''} ${!isOwned ? 'is-locked' : ''}"
      data-profile-background-item-id="${escapeHtml(item.itemId)}"
      data-owned="${isOwned ? 'true' : 'false'}"
      data-store-href="${escapeHtml(detailHref)}"
    >
      <div class="profile-background-card__thumb">
        <img
          class="profile-background-card__image"
          src="${escapeHtml(item.thumbImagePath || item.pcImagePath || '')}"
          alt="${escapeHtml(item.name || '프로필배경')}"
        />
      </div>

      <div class="profile-character-card__name">
        ${escapeHtml(item.name || '프로필배경')}
      </div>

      <div class="profile-character-card__meta ${!isOwned ? 'is-locked' : ''}">
        ${metaText}
      </div>
    </button>
  `;
}

function renderProfileBackgroundSection({
  isOwnProfile = false,
  profileRow = null,
  ownedStoreItemIds = new Set(),
}) {
  applyProfileBackground(profileRow);

  const wrapEl = $('profileBackgroundWrap');
  const listEl = $('profileBackgroundList');

  if (!wrapEl || !listEl) return;

  wrapEl.hidden = !isOwnProfile;
  if (!isOwnProfile) return;

  const equippedBackgroundItemId = String(
    profileRow?.equipped_profile_background_item_id || '',
  ).trim();

  const rows = PROFILE_BACKGROUND_CATALOG.map((item) => ({
    ...item,
    isOwned: ownedStoreItemIds.has(item.itemId),
  })).sort(
    (a, b) => Number(a?.displayOrder || 999) - Number(b?.displayOrder || 999),
  );

  const sortedRows = sortEquippedItemFirst(
    rows,
    (item) =>
      String(item?.itemId || '').trim() ===
      String(equippedBackgroundItemId).trim(),
  );

  listEl.innerHTML = sortedRows
    .map((item) => renderProfileBackgroundCard(item, equippedBackgroundItemId))
    .join('');

  applyInventoryLimitByIds('profileBackgroundWrap', 'profileBackgroundList');

  Array.from(
    listEl.querySelectorAll('[data-profile-background-item-id]'),
  ).forEach((button) => {
    button.addEventListener('click', async () => {
      const isOwned = button.dataset.owned === 'true';
      const storeHref = String(button.dataset.storeHref || '').trim();
      const backgroundItemId = String(
        button.dataset.profileBackgroundItemId || '',
      ).trim();

      if (!isOwned) {
        if (storeHref) await navigateSitePage(storeHref);
        return;
      }

      const isEquipped =
        backgroundItemId ===
        String(profileRow?.equipped_profile_background_item_id || '').trim();

      const nextBackgroundItemId = isEquipped ? null : backgroundItemId;

      await saveProfileEquipment(listEl, profileRow, {
        equipped_profile_background_item_id: nextBackgroundItemId,
      }, (row) => renderProfileBackgroundSection({
        isOwnProfile, profileRow: row, ownedStoreItemIds,
      }), {
        change: {
          userId: profileRow.id,
          source: 'profile-background',
          changed: ['profileBackground'],
        },
        successMessage: isEquipped ? '프로필배경 해제 완료!' : '프로필배경 장착 완료!',
        failureMessage: '프로필배경 저장 중 오류가 발생했어.',
      });
    });
  });
}

const MALLIN_SHINY_FRAME_ITEM_ID = 'BF-02';
const MALLIN_SHINY_SPARKLE_COUNT = 4;

function syncMallinShinyFrameMotion(targetEl, isEnabled = false) {
  const existingMotionEl = Array.from(targetEl?.children || []).find(
    (childEl) =>
      childEl?.classList?.contains('profile-frame-motion') &&
      childEl?.dataset?.profileFrameMotion === MALLIN_SHINY_FRAME_ITEM_ID,
  );

  if (!isEnabled) {
    existingMotionEl?.remove();
    return;
  }

  if (existingMotionEl) return;

  const motionEl = document.createElement('span');
  motionEl.className = 'profile-frame-motion';
  motionEl.dataset.profileFrameMotion = MALLIN_SHINY_FRAME_ITEM_ID;
  motionEl.setAttribute('aria-hidden', 'true');

  for (let index = 0; index < MALLIN_SHINY_SPARKLE_COUNT; index += 1) {
    const sparkleEl = document.createElement('span');
    sparkleEl.className = 'profile-frame-motion__sparkle';
    motionEl.append(sparkleEl);
  }

  targetEl.append(motionEl);
}

function setProfileFrameStyle(targetEl, frameItemId = '') {
  if (!targetEl) return;

  const frame = getProfileFrameByItemId(frameItemId);
  syncLeafFrameSize(targetEl, frame?.itemId === 'BF-03');
  targetEl.classList.toggle('has-profile-frame--christmas', frame?.itemId === 'BF-04');

  if (!frame) {
    syncMallinShinyFrameMotion(targetEl, false);
    targetEl.classList.remove('has-profile-frame');
    targetEl.classList.remove('has-profile-frame--mallin-shiny');
    targetEl.classList.remove('has-profile-frame--leaf');
    targetEl.style.removeProperty('--profile-frame-desktop');
    targetEl.style.removeProperty('--profile-frame-mobile');
    return;
  }

  targetEl.classList.toggle('has-profile-frame--leaf', frame.itemId === 'BF-03');
  const isMallinShinyFrame = frame.itemId === MALLIN_SHINY_FRAME_ITEM_ID;

  targetEl.classList.add('has-profile-frame');
  targetEl.classList.toggle(
    'has-profile-frame--mallin-shiny',
    isMallinShinyFrame,
  );
  syncMallinShinyFrameMotion(targetEl, isMallinShinyFrame);
  targetEl.style.setProperty(
    '--profile-frame-desktop',
    `url("${frame.pcImagePath}")`,
  );
  targetEl.style.setProperty(
    '--profile-frame-mobile',
    `url("${frame.mobileImagePath || frame.pcImagePath}")`,
  );
}

function applyProfileFrame(profileRow = {}) {
  const equippedFrameItemId = String(
    profileRow?.equipped_profile_frame_item_id || '',
  ).trim();

  document.querySelectorAll('.profile-card').forEach((cardEl) => {
    if (cardEl.classList.contains('inventory-card')) return;
    setProfileFrameStyle(cardEl, equippedFrameItemId);
  });

  document
    .querySelectorAll('.inventory-profile-preview')
    .forEach((previewEl) => {
      setProfileFrameStyle(previewEl, equippedFrameItemId);
    });
}

function renderProfileFrameCard(item, equippedFrameItemId = '') {
  const isOwned = item?.isOwned === true;
  const isEquipped =
    String(item?.itemId || '').trim() ===
    String(equippedFrameItemId || '').trim();

  const detailHref = getStoreItemDetailHref(item.itemId);

  const metaText = !isOwned
    ? '미보유 · 클릭하면 구매페이지로 이동'
    : isEquipped
      ? '현재 장착 중 · 클릭하면 해제'
      : '클릭해서 장착';

  return `
    <button
      type="button"
      class="profile-character-card profile-frame-card ${isEquipped ? 'is-equipped' : ''} ${!isOwned ? 'is-locked' : ''}"
      data-profile-frame-item-id="${escapeHtml(item.itemId)}"
      data-owned="${isOwned ? 'true' : 'false'}"
      data-store-href="${escapeHtml(detailHref)}"
    >
      <div class="profile-background-card__thumb">
        <img
          class="profile-background-card__image"
          src="${escapeHtml(item.thumbImagePath || item.pcImagePath || '')}"
          alt="${escapeHtml(item.name || '프로필테두리')}"
        />
      </div>

      <div class="profile-character-card__name">
        ${escapeHtml(item.name || '프로필테두리')}
      </div>

      <div class="profile-character-card__meta ${!isOwned ? 'is-locked' : ''}">
        ${metaText}
      </div>
    </button>
  `;
}

function renderProfileFrameSection({
  isOwnProfile = false,
  profileRow = null,
  ownedStoreItemIds = new Set(),
}) {
  applyProfileFrame(profileRow);

  const wrapEl = $('profileFrameWrap');
  const listEl = $('profileFrameList');

  if (!wrapEl || !listEl) return;

  wrapEl.hidden = !isOwnProfile;
  if (!isOwnProfile) return;

  const equippedFrameItemId = String(
    profileRow?.equipped_profile_frame_item_id || '',
  ).trim();

  const rows = PROFILE_FRAME_CATALOG.map((item) => ({
    ...item,
    isOwned: ownedStoreItemIds.has(item.itemId),
  })).sort(
    (a, b) => Number(a?.displayOrder || 999) - Number(b?.displayOrder || 999),
  );

  const sortedRows = sortEquippedItemFirst(
    rows,
    (item) =>
      String(item?.itemId || '').trim() === String(equippedFrameItemId).trim(),
  );

  listEl.innerHTML = sortedRows
    .map((item) => renderProfileFrameCard(item, equippedFrameItemId))
    .join('');

  applyInventoryLimitByIds('profileFrameWrap', 'profileFrameList');

  Array.from(listEl.querySelectorAll('[data-profile-frame-item-id]')).forEach(
    (button) => {
      button.addEventListener('click', async () => {
        const isOwned = button.dataset.owned === 'true';
        const storeHref = String(button.dataset.storeHref || '').trim();
        const frameItemId = String(
          button.dataset.profileFrameItemId || '',
        ).trim();

        if (!isOwned) {
          if (storeHref) await navigateSitePage(storeHref);
          return;
        }

        const isEquipped =
          frameItemId ===
          String(profileRow?.equipped_profile_frame_item_id || '').trim();

        const nextFrameItemId = isEquipped ? null : frameItemId;

        await saveProfileEquipment(listEl, profileRow, {
          equipped_profile_frame_item_id: nextFrameItemId,
        }, (row) => renderProfileFrameSection({
          isOwnProfile, profileRow: row, ownedStoreItemIds,
        }), {
          change: {
            userId: profileRow.id,
            source: 'profile-frame',
            changed: ['profileFrame'],
          },
          successMessage: isEquipped ? '프로필테두리 해제 완료!' : '프로필테두리 장착 완료!',
          failureMessage: '프로필테두리 저장 중 오류가 발생했어.',
        });
      });
    },
  );
}

function isFeaturedBgmTrack(track, featuredBgmItemId = '') {
  const normalizedFeaturedItemId = String(featuredBgmItemId || '').trim();

  if (track?.isDefault === true) {
    return !normalizedFeaturedItemId;
  }

  const storeItemId = String(track?.storeItemId || '').trim();
  return !!storeItemId && storeItemId === normalizedFeaturedItemId;
}

function renderBgmCard(
  track,
  selectedTrackIds = new Set(),
  featuredBgmItemId = '',
) {
  const isOwned = track?.is_owned !== false;
  const isSelected = selectedTrackIds.has(String(track?.id || '').trim());
  const isFeatured = isFeaturedBgmTrack(track, featuredBgmItemId);
  const detailHref = track?.storeItemId
    ? getStoreItemDetailHref(track.storeItemId)
    : '';

  const metaText = isOwned
    ? isSelected
      ? '선택됨 · 클릭하면 제외'
      : '클릭해서 선택'
    : '미보유 · 클릭하면 구매페이지로 이동';

  return `
    <div
      class="profile-character-card profile-bgm-card ${isSelected ? 'is-selected' : ''} ${isFeatured ? 'is-featured' : ''} ${!isOwned ? 'is-locked' : ''}"
    >
      <button
        type="button"
        class="profile-bgm-card__selection"
        data-bgm-track-id="${escapeHtml(track?.id || '')}"
        data-owned="${isOwned ? 'true' : 'false'}"
        data-store-href="${escapeHtml(detailHref)}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        aria-label="${escapeHtml(track?.title || 'BGM')} 개인 재생목록 ${isSelected ? '제외' : '선택'}"
      >
        <span class="profile-bgm-card__thumb">
          <img
            class="profile-bgm-card__thumb-image"
            src="${escapeHtml(track?.coverPath || '')}"
            alt="${escapeHtml(track?.title || 'BGM')}"
          />
        </span>

        <span class="profile-character-card__name">
          ${escapeHtml(track?.title || 'BGM')}
        </span>

        <span class="profile-character-card__meta ${!isOwned ? 'is-locked' : ''}">
          ${metaText}
        </span>
      </button>

      ${
        isFeatured
          ? '<span class="profile-bgm-card__featured-badge">대표 BGM</span>'
          : ''
      }

    </div>
  `;
}

function renderBgmSection({
  isOwnProfile = false,
  ownedStoreItemIds = new Set(),
  currentUser = null,
  profileRow = null,
}) {
  const wrapEl = $('profileBgmWrap');
  const listEl = $('profileBgmList');
  const heading = wrapEl?.querySelector('.profile-bgm-heading');

  if (!heading || !listEl) return;

  wrapEl.hidden = !isOwnProfile;
  if (!isOwnProfile) return;

  const bgmRows = [...BGM_CATALOG]
    .map((track) => ({
      ...track,
      is_owned:
        !!track?.isDefault ||
        !track?.storeItemId ||
        ownedStoreItemIds.has(track.storeItemId),
    }))
    .sort(
      (a, b) => Number(a?.displayOrder || 0) - Number(b?.displayOrder || 0),
    );

  const ownedTrackIdSet = new Set(
    bgmRows
      .filter((track) => track?.is_owned)
      .map((track) => String(track?.id || '').trim())
      .filter(Boolean),
  );

  const bgmPreferenceUserId = String(
    currentUser?.id || profileRow?.id || '',
  ).trim();
  const savedFeaturedBgmItemId = String(
    profileRow?.profile_featured_bgm_item_id || '',
  ).trim();
  let featuredBgmItemId = bgmRows.some(
    (track) => track.is_owned && track.storeItemId === savedFeaturedBgmItemId,
  ) ? savedFeaturedBgmItemId : '';
  let isFeaturedBgmSaving = false;
  let pendingSelectedTrackIds = null;

  function getNormalizedSelectedTrackIds() {
    return new Set(
      [...getLocalSelectedBgmTrackIds()].filter((trackId) =>
        ownedTrackIdSet.has(trackId),
      ),
    );
  }

  function renderList(movedTrackId = '') {
    const selectedTrackIds = pendingSelectedTrackIds ?? getNormalizedSelectedTrackIds();

    const sortedBgmRows = sortByItemOrder(bgmRows, getItemOrder(bgmPreferenceUserId, 'bgm'));

    listEl.innerHTML = sortedBgmRows
      .map((track) =>
        renderBgmCard(track, selectedTrackIds, featuredBgmItemId),
      )
      .join('');

    const orderItems = sortedBgmRows.filter(track => track.is_owned).map(track => ({id: track.id, label: track.title}));
    listEl.querySelectorAll('.profile-bgm-card').forEach((card, index) => {
      const track = sortedBgmRows[index];
      if (track.is_owned) appendItemOrderButton(card, {
        userId: bgmPreferenceUserId, type: 'bgm', items: orderItems, itemId: track.id,
        onSaved: () => renderList(track.id),
      });
    });
    applyInventoryLimitByIds(
      'profileBgmWrap', 'profileBgmList',
      sortedBgmRows.findIndex((track) => track.id === movedTrackId),
    );

    Array.from(listEl.querySelectorAll('[data-bgm-track-id]')).forEach(
      (button) => {
        button.addEventListener('click', async () => {
          const isOwned = button.dataset.owned === 'true';
          const storeHref = String(button.dataset.storeHref || '').trim();
          const trackId = String(button.dataset.bgmTrackId || '').trim();

          if (!isOwned) {
            if (storeHref) await navigateSitePage(storeHref);
            return;
          }

          if (!trackId) return;

          const nextSelectedTrackIds = getNormalizedSelectedTrackIds();
          const wasSelected = nextSelectedTrackIds.has(trackId);

          if (wasSelected) {
            nextSelectedTrackIds.delete(trackId);
          } else {
            nextSelectedTrackIds.add(trackId);
          }

          const nextIds = [...nextSelectedTrackIds];
          const currentTrackId = getLocalCurrentBgmTrackId();
          const nextCurrentTrackId = nextSelectedTrackIds.has(currentTrackId)
            ? currentTrackId
            : nextIds[0];

          const saved = await saveInventoryChange(listEl, {
            apply: () => {
              pendingSelectedTrackIds = nextSelectedTrackIds;
              renderList();
            },
            restore: () => {
              pendingSelectedTrackIds = null;
              renderList();
            },
            persist: async () => {
              await saveRemoteBgmPreferences(bgmPreferenceUserId, {
                selectedTrackIds: nextIds,
                currentTrackId: nextCurrentTrackId,
              });
              pendingSelectedTrackIds = null;
            },
            change: {
              userId: bgmPreferenceUserId,
              source: 'profile-bgm',
              changed: ['bgm'],
            },
            successMessage: wasSelected ? 'BGM 선택 해제 완료!' : 'BGM 선택 완료!',
            failureMessage: 'BGM 선택 저장 중 오류가 발생했어.',
          });

          if (saved) window.dispatchEvent(new Event('bgm-selection-changed'));
        });
      },
    );

  }

  // Keep representative-song management separate from playlist cards.
  wrapEl.querySelector('.profile-bgm-manager')?.remove();
  heading.querySelector('.profile-bgm-manage-button')?.remove();
  const manageButton = document.createElement('button');
  manageButton.type = 'button';
  manageButton.className = 'profile-bgm-manage-button';
  manageButton.textContent = '대표곡 관리';
  manageButton.setAttribute('aria-expanded', 'false');
  manageButton.setAttribute('aria-controls', 'profileBgmManager');
  heading.append(manageButton);

  const featuredChoices = new Map(bgmRows
    .filter(track => track.is_owned && (track.isDefault || track.storeItemId))
    .map(track => [track.isDefault ? '' : track.storeItemId, track]));
  const manager = document.createElement('section');
  manager.id = 'profileBgmManager';
  manager.className = 'profile-bgm-manager';
  manager.setAttribute('aria-labelledby', 'profileBgmManagerTitle');
  manager.hidden = true;
  manager.innerHTML = `
    <h4 id="profileBgmManagerTitle">프로필 대표 BGM</h4>
    <div class="profile-bgm-manager__track" aria-live="polite" aria-atomic="true">
      <span class="profile-bgm-card__thumb profile-bgm-manager__record" aria-hidden="true">
        <img class="profile-bgm-card__thumb-image" alt="" data-featured-art hidden />
      </span>
      <div class="profile-bgm-manager__track-info">
        <span class="profile-bgm-manager__track-state" data-featured-state></span>
        <strong class="profile-bgm-manager__track-title" data-featured-title></strong>
      </div>
    </div>
    <div class="profile-bgm-manager__field">
      <label for="profileFeaturedBgmSelect">대표곡 선택</label>
      <div class="profile-bgm-manager__select-wrap">
        <select id="profileFeaturedBgmSelect">
          ${Array.from(featuredChoices, ([itemId, track]) => `
            <option value="${escapeHtml(itemId)}">${escapeHtml(track.title)}${track.isDefault ? ' (기본곡)' : ''}</option>
          `).join('')}
        </select>
      </div>
    </div>
    <div class="profile-bgm-manager__actions">
      <button type="button" class="profile-bgm-manager__button" data-featured-cancel>취소</button>
      <button type="button" class="profile-bgm-manager__button" data-featured-save disabled>대표곡 저장</button>
    </div>
    <p role="status" class="profile-bgm-manager__status"></p>
  `;
  heading.after(manager);
  const select = manager.querySelector('select');
  const saveButton = manager.querySelector('[data-featured-save]');
  const cancelButton = manager.querySelector('[data-featured-cancel]');
  const status = manager.querySelector('[role="status"]');
  const art = manager.querySelector('[data-featured-art]');
  const trackState = manager.querySelector('[data-featured-state]');
  const trackTitle = manager.querySelector('[data-featured-title]');

  function renderFeaturedChoice() {
    const track = featuredChoices.get(select.value);
    const changed = select.value !== featuredBgmItemId;
    trackState.textContent = changed ? '선택한 곡' : '현재 대표곡';
    trackState.classList.toggle('is-draft', changed);
    trackTitle.textContent = track?.title || '기본 환영 BGM';
    art.hidden = !track?.coverPath;
    if (track?.coverPath) art.src = track.coverPath;
    else art.removeAttribute('src');
    saveButton.disabled = !track || !changed || isFeaturedBgmSaving;
  }

  art.addEventListener('error', () => { art.hidden = true; });
  select.addEventListener('change', () => {
    status.textContent = '';
    status.classList.remove('is-error');
    renderFeaturedChoice();
  });

  function closeManager() {
    manager.hidden = true;
    manageButton.setAttribute('aria-expanded', 'false');
    manageButton.focus();
  }
  manageButton.onclick = () => {
    if (!manager.hidden) { closeManager(); return; }
    select.value = featuredBgmItemId;
    status.textContent = '';
    status.classList.remove('is-error');
    renderFeaturedChoice();
    manager.hidden = false;
    manageButton.setAttribute('aria-expanded', 'true');
    select.focus();
  };
  cancelButton.onclick = closeManager;
  manager.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !isFeaturedBgmSaving) closeManager();
  });
  saveButton.onclick = async () => {
    if (isFeaturedBgmSaving || saveButton.disabled) return;
    const nextItemId = select.value || null;
    if (nextItemId && !ownedStoreItemIds.has(nextItemId)) return;
    if ((nextItemId || '') === featuredBgmItemId) { closeManager(); return; }
    isFeaturedBgmSaving = true;
    [select, saveButton, cancelButton, manageButton].forEach(control => { control.disabled = true; });
    status.classList.remove('is-error');
    status.textContent = '대표곡을 저장하고 있어.';
    try {
      const result = await saveMyProfileFeaturedBgm(nextItemId);
      featuredBgmItemId = String(result.itemId || '').trim();
      profileRow = {...profileRow, profile_featured_bgm_item_id: result.itemId};
      setMsg(nextItemId ? result.message || '대표 BGM 설정 완료!' : '기본 환영 BGM으로 변경했어.', 'green');
      emitEquipmentChanged({userId: bgmPreferenceUserId, source: 'profile-featured-bgm', changed: ['profileFeaturedBgm']});
      if (listEl.isConnected) renderList();
      manager.hidden = true;
      manageButton.setAttribute('aria-expanded', 'false');
    } catch (error) {
      console.error('[profile] save featured BGM failed:', error);
      status.textContent = error?.message || '대표 BGM 저장 중 오류가 발생했어.';
      status.classList.add('is-error');
    } finally {
      isFeaturedBgmSaving = false;
      if (manager.isConnected) {
        [select, cancelButton, manageButton].forEach(control => { control.disabled = false; });
        renderFeaturedChoice();
        if (manager.hidden) manageButton.focus();
      }
    }
  };

  const orderReady = loadItemOrder(bgmPreferenceUserId, 'bgm').then(() => {
    if (listEl.isConnected) renderList();
  });
  window.__mallinBgmOrderAbort?.abort();
  const orderEvents = new AbortController();
  window.__mallinBgmOrderAbort = orderEvents;
  window.addEventListener('mallin:item-order-changed', event => {
    if (event.detail?.userId === bgmPreferenceUserId && event.detail?.type === 'bgm') renderList();
  }, {signal: orderEvents.signal});
  renderList();
  return orderReady;
}

function renderEmoticonPackCard(pack) {
  const isEquipped = pack?.isEquipped === true;
  const metaText = isEquipped
    ? '장착됨 · 클릭하면 해제'
    : '미장착 · 클릭하면 장착';

  return `
    <div class="profile-character-card profile-emoticon-card ${isEquipped ? 'is-equipped' : ''}">
    <button
      type="button"
      class="profile-emoticon-card__selection"
      data-emoticon-pack-item-id="${escapeHtml(pack?.itemId || '')}"
      data-equipped="${isEquipped ? 'true' : 'false'}"
      aria-pressed="${isEquipped ? 'true' : 'false'}"
    >
      <img
        class="profile-character-card__thumb profile-emoticon-card__thumb"
        src="${escapeHtml(pack?.iconPath || '')}"
        alt="${escapeHtml(pack?.label || '이모티콘팩')}"
      />
      <div class="profile-character-card__name">
        ${escapeHtml(pack?.label || '이모티콘팩')}
      </div>
      <div class="profile-character-card__meta">
        ${escapeHtml(metaText)}
      </div>
    </button>
    </div>
  `;
}

async function renderEmoticonInventorySection({
  isOwnProfile = false,
  currentUser = null,
} = {}) {
  const wrapEl = $('profileEmoticonWrap');
  const listEl = $('profileEmoticonList');

  if (!wrapEl || !listEl) return;

  wrapEl.hidden = !isOwnProfile;
  if (!isOwnProfile) return;

  const userId = String(currentUser?.id || '').trim();
  if (!userId) {
    listEl.innerHTML = `<div class="profile-character-empty">로그인 후 이모티콘 인벤토리를 사용할 수 있어.</div>`;
    return;
  }

  const [packs] = await Promise.all([
    loadOwnedEmoticonPacks(userId),
    loadItemOrder(userId, 'emoticon'),
  ]);
  if (!listEl.isConnected) return;

  if (!packs.length) {
    listEl.innerHTML = `<div class="profile-character-empty">보유한 이모티콘팩이 없어.</div>`;
    applyInventoryLimitByIds('profileEmoticonWrap', 'profileEmoticonList');
    return;
  }

  function renderList(movedPackId = '') {
    const order = getItemOrder(userId, 'emoticon');
    const sortedPacks = sortByItemOrder(packs, order, (pack) => pack.itemId);
    const orderItems = sortedPacks.map((pack) => ({ id: pack.itemId, label: pack.label }));

    listEl.innerHTML = sortedPacks.map(renderEmoticonPackCard).join('');
    listEl.querySelectorAll('.profile-emoticon-card').forEach((card, index) => {
      const pack = sortedPacks[index];
      const { itemId } = pack;
      appendItemOrderButton(card, {
        userId, type: 'emoticon', items: orderItems, itemId, onSaved: () => renderList(itemId),
      });
      const button = card.querySelector('[data-emoticon-pack-item-id]');
      button.addEventListener('click', async () => {
        const { isEquipped } = pack;

        await saveInventoryChange(listEl, {
          apply: () => {
            pack.isEquipped = !isEquipped;
            renderList();
          },
          restore: () => {
            pack.isEquipped = isEquipped;
            renderList();
          },
          persist: () => setEmoticonPackEquipped(userId, itemId, !isEquipped),
          change: {
            userId,
            source: 'profile-emoticon',
            changed: ['emoticons'],
          },
          successMessage: isEquipped ? '이모티콘팩 해제 완료!' : '이모티콘팩 장착 완료!',
          failureMessage: '이모티콘팩 장착 상태 저장 중 오류가 발생했어.',
        });
      });
    });
    applyInventoryLimitByIds(
      'profileEmoticonWrap', 'profileEmoticonList',
      sortedPacks.findIndex((pack) => pack.itemId === movedPackId),
    );
  }

  renderList();
}

function shouldAutoScrollToBgmInventory() {
  const hash = decodeURIComponent(
    String(window.location.hash || '').replace('#', ''),
  );
  const params = new URLSearchParams(window.location.search);
  const section = String(params.get('section') || '')
    .trim()
    .toLowerCase();

  return (
    hash === 'bgm-inventory' || section === 'bgm' || section === 'bgm-inventory'
  );
}

function scrollToInventorySection() {
  const target = shouldAutoScrollToBgmInventory()
    ? document.getElementById('bgm-inventory')
    : getInventoryHashTargetElement();
  target?.scrollIntoView({ block: 'start', behavior: 'auto' });
}

function renderCharacterSection({
  profileRow,
  characterRows = [],
  skinRows = [],
  isOwnProfile = false,
}) {
  const sectionEl = $('profileCharacterSection');
  const titleEl = $('profileCharacterTitle');
  const previewEl = $('profileCharacterImage');
  const characterWrapEl = $('profileCharacterCharacterWrap');
  const characterListEl = $('profileCharacterList');
  const skinWrapEl = $('profileCharacterSkinWrap');
  const skinTitleEl = $('profileCharacterSkinTitle');
  const skinListEl = $('profileCharacterSkinList');
  const ownedOnlyToggleEl = $('profileOwnedOnlyToggle');

  if (!sectionEl || !previewEl) return;

  const safeCharacterRows = getSafeCharacterRows(characterRows);
  const safeSkinRows = getSafeSkinRows(skinRows, safeCharacterRows);

  if (!isOwnProfile) {
    const publicEquippedImageUrl = getCharacterImageSrc(
      profileRow?.equipped_character_image_url,
    );

    previewEl.src = publicEquippedImageUrl;
    previewEl.alt = '이용자 캐릭터';

    if (titleEl) {
      titleEl.textContent = '캐릭터';
    }

    if (characterWrapEl) {
      characterWrapEl.hidden = true;
    }

    if (skinWrapEl) {
      skinWrapEl.hidden = true;
    }

    renderEquippedCharacterEffectOnPreview(
      profileRow?.equipped_character_effect_item_id,
    );

    return;
  }

  function getEquippedImageUrl() {
    return getNormalizedEquippedImageUrl({
      characterRows: safeCharacterRows,
      skinRows: safeSkinRows,
      equippedImageUrl: profileRow?.equipped_character_image_url,
    });
  }

  let selectedCharacterCode = getEquippedCharacterCode({
    characterRows: safeCharacterRows,
    skinRows: safeSkinRows,
    equippedImageUrl: getEquippedImageUrl(),
  });

  previewEl.src = getEquippedImageUrl();
  previewEl.alt = isOwnProfile ? '내 캐릭터' : '이용자 캐릭터';

  if (titleEl) {
    titleEl.textContent = isOwnProfile ? '내 캐릭터' : '캐릭터';
  }

  if (characterWrapEl) {
    characterWrapEl.hidden = !isOwnProfile;
  }

  if (skinWrapEl) {
    skinWrapEl.hidden = !isOwnProfile;
  }

  if (!isOwnProfile || !characterListEl || !skinListEl) return;
  let ownedOnly = false;

  if (ownedOnlyToggleEl) {
    ownedOnlyToggleEl.checked = false;
  }

  function getSelectedCharacter() {
    return (
      safeCharacterRows.find(
        (row) =>
          normalizeCharacterCode(row?.character_code) === selectedCharacterCode,
      ) || safeCharacterRows[0]
    );
  }

  function getPreviewImageForCharacter(characterCode) {
    const safeCode = normalizeCharacterCode(characterCode);
    const equippedImageUrl = getEquippedImageUrl();

    const equippedCharacterCode = getEquippedCharacterCode({
      characterRows: safeCharacterRows,
      skinRows: safeSkinRows,
      equippedImageUrl,
    });

    if (safeCode === equippedCharacterCode) {
      return equippedImageUrl;
    }

    const characterRow = safeCharacterRows.find(
      (row) => normalizeCharacterCode(row?.character_code) === safeCode,
    );

    if (characterRow?.preview_image_path) {
      return getCharacterImageSrc(characterRow.preview_image_path);
    }

    if (characterRow?.base_image_path) {
      return getCharacterImageSrc(characterRow.base_image_path);
    }

    const firstSkin = safeSkinRows.find(
      (row) => normalizeCharacterCode(row?.character_code) === safeCode,
    );

    return getCharacterImageSrc(
      firstSkin?.image_path || DEFAULT_CHARACTER_IMAGE,
    );
  }

  async function equipCharacterSkin(
    imagePath,
    skinName,
    { successMessage = '', characterCode = selectedCharacterCode } = {},
  ) {
    const nextImagePath = getCharacterImageSrc(imagePath);

    if (nextImagePath === getCharacterImageSrc(profileRow?.equipped_character_image_url)) {
      setMsg('이미 착용 중인 캐릭터야.');
      return;
    }

    const previousCharacterCode = selectedCharacterCode;
    const previousRow = profileRow;

    await saveProfileEquipment(characterListEl, previousRow, {
      equipped_character_image_url: nextImagePath,
    }, (row) => {
      profileRow = row;
      selectedCharacterCode = row === previousRow ? previousCharacterCode : characterCode;
      renderOwnCharacterInventory();
    }, {
      change: {
        userId: profileRow.id,
        source: 'profile-character',
        changed: ['character', 'skin'],
      },
      successMessage: successMessage || `${skinName || '캐릭터'} 착용 완료!`,
      failureMessage: '캐릭터 적용 중 오류가 발생했어.',
    });
  }

  function getDefaultSkinForCharacter(characterCode) {
    const safeCode = normalizeCharacterCode(characterCode);

    const sameCharacterSkins = safeSkinRows.filter(
      (item) => normalizeCharacterCode(item?.character_code) === safeCode,
    );

    const ownedEquippableSkins = sameCharacterSkins.filter(
      (item) => item?.is_owned !== false && item?.is_parent_owned !== false,
    );

    if (!ownedEquippableSkins.length) return null;

    const exactDefaultSkin =
      safeCode === DEFAULT_CHARACTER_CODE
        ? ownedEquippableSkins.find(
            (item) =>
              String(item?.skin_code || '').trim() === DEFAULT_SKIN_CODE,
          )
        : null;

    const basicSkin = ownedEquippableSkins.find((item) =>
      String(item?.skin_code || '')
        .trim()
        .endsWith('-basic'),
    );

    return exactDefaultSkin || basicSkin || ownedEquippableSkins[0] || null;
  }

  async function equipDefaultSkinForCharacter(characterCode) {
    const safeCode = normalizeCharacterCode(characterCode);

    const selectedCharacter =
      safeCharacterRows.find(
        (row) => normalizeCharacterCode(row?.character_code) === safeCode,
      ) || safeCharacterRows[0];

    const selectedCharacterName =
      selectedCharacter?.character_name || DEFAULT_CHARACTER_NAME;

    const defaultSkin = getDefaultSkinForCharacter(safeCode);

    if (!defaultSkin) {
      selectedCharacterCode = safeCode;
      renderOwnCharacterInventory();
      setMsg(`${selectedCharacterName}의 보유 중인 기본 스킨이 없어.`);
      return;
    }

    await equipCharacterSkin(
      defaultSkin.image_path,
      defaultSkin.skin_name || selectedCharacterName,
      { characterCode: safeCode },
    );
  }

  function bindCharacterEvents() {
    const buttons = Array.from(
      characterListEl.querySelectorAll('[data-character-code]'),
    );

    buttons.forEach((button) => {
      button.addEventListener('click', async () => {
        const isOwned = button.dataset.owned === 'true';
        const storeHref = String(button.dataset.storeHref || '').trim();

        if (!isOwned) {
          if (storeHref) await navigateSitePage(storeHref);
          return;
        }

        const nextCode = normalizeCharacterCode(button.dataset.characterCode);

        await equipDefaultSkinForCharacter(nextCode);
      });
    });
  }

  function bindSkinEvents() {
    const buttons = Array.from(
      skinListEl.querySelectorAll('[data-skin-image-path]'),
    );

    buttons.forEach((button) => {
      button.addEventListener('click', async () => {
        const isOwned = button.dataset.owned === 'true';
        const canEquip = button.dataset.canEquip === 'true';
        const storeHref = String(button.dataset.storeHref || '').trim();
        const requiredStoreHref = String(
          button.dataset.requiredStoreHref || '',
        ).trim();
        const requiredCharacterName = String(
          button.dataset.requiredCharacterName || '',
        ).trim();
        const skinCode = String(button.dataset.skinCode || '').trim();

        if (!isOwned) {
          if (storeHref) await navigateSitePage(storeHref);
          return;
        }

        if (!canEquip) {
          if (requiredStoreHref) {
            await navigateSitePage(requiredStoreHref);
            return;
          }

          setMsg(
            requiredCharacterName
              ? `${requiredCharacterName}를 먼저 구매해야 착용할 수 있어.`
              : '기본 캐릭터를 먼저 구매해야 착용할 수 있어.',
            'red',
          );
          return;
        }

        const imagePath = button.dataset.skinImagePath || '';
        const skinName = button.dataset.skinName || '캐릭터';

        const isBasicSkin =
          skinCode === DEFAULT_SKIN_CODE || skinCode.endsWith('-basic');
        const isEquipped =
          getCharacterImageSrc(imagePath) === getEquippedImageUrl();

        if (isEquipped && !isBasicSkin) {
          const defaultSkin = getDefaultSkinForCharacter(selectedCharacterCode);

          if (!defaultSkin) {
            setMsg('기본 스킨을 찾을 수 없어 해제하지 못했어.', 'red');
            return;
          }

          await equipCharacterSkin(
            defaultSkin.image_path,
            defaultSkin.skin_name || DEFAULT_CHARACTER_NAME,
            { successMessage: `${skinName} 해제 완료!` },
          );
          return;
        }

        await equipCharacterSkin(imagePath, skinName);
      });
    });
  }

  function renderOwnCharacterInventory() {
    const equippedImageUrl = getEquippedImageUrl();

    const equippedCharacterCode = getEquippedCharacterCode({
      characterRows: safeCharacterRows,
      skinRows: safeSkinRows,
      equippedImageUrl,
    });

    const selectedCharacter = getSelectedCharacter();
    const selectedCharacterName =
      selectedCharacter?.character_name || DEFAULT_CHARACTER_NAME;

    previewEl.src = getPreviewImageForCharacter(selectedCharacterCode);
    previewEl.alt = `${selectedCharacterName} 미리보기`;

    const visibleCharacterRows = ownedOnly
      ? safeCharacterRows.filter((item) => item?.is_owned !== false)
      : safeCharacterRows;

    if (
      !visibleCharacterRows.some(
        (item) =>
          normalizeCharacterCode(item?.character_code) ===
          selectedCharacterCode,
      )
    ) {
      const firstOwnedCharacter =
        visibleCharacterRows.find((item) => item?.is_owned !== false) ||
        visibleCharacterRows[0] ||
        safeCharacterRows[0];

      selectedCharacterCode = normalizeCharacterCode(
        firstOwnedCharacter?.character_code,
      );
    }

    const sortedCharacterRows = sortEquippedItemFirst(
      visibleCharacterRows,
      (item) =>
        normalizeCharacterCode(item?.character_code) === equippedCharacterCode,
    );

    characterListEl.innerHTML = sortedCharacterRows
      .map((item) =>
        renderOwnedCharacterCard(item, {
          isSelected:
            normalizeCharacterCode(item?.character_code) ===
            selectedCharacterCode,
          isEquipped:
            normalizeCharacterCode(item?.character_code) ===
            equippedCharacterCode,
        }),
      )
      .join('');

    applyInventoryLimitByIds(
      'profileCharacterCharacterWrap',
      'profileCharacterList',
    );

    if (skinListEl.dataset.characterCode !== selectedCharacterCode) {
      skinListEl.dataset.characterCode = selectedCharacterCode;
      delete skinListEl.dataset.inventoryPage;
    }

    const filteredSkins = safeSkinRows.filter((item) => {
      const isSameCharacter =
        normalizeCharacterCode(item?.character_code) === selectedCharacterCode;

      if (!isSameCharacter) return false;
      if (ownedOnly && item?.is_owned === false) return false;
      return true;
    });

    if (skinTitleEl) {
      skinTitleEl.textContent = `${selectedCharacterName} 스킨`;
    }

    if (!filteredSkins.length) {
      skinListEl.innerHTML = `
    <div class="profile-character-empty">
      ${
        ownedOnly
          ? '보유 중인 스킨이 없어.'
          : '아직 이 캐릭터에 표시할 스킨이 없어.'
      }
    </div>
  `;
    } else {
      const sortedSkins = sortEquippedItemFirst(
        filteredSkins,
        (item) =>
          getCharacterImageSrc(item?.image_path) ===
          getCharacterImageSrc(equippedImageUrl),
      );

      skinListEl.innerHTML = sortedSkins
        .map((item) => renderCharacterSkinCard(item, equippedImageUrl))
        .join('');
    }

    applyInventoryLimitByIds(
      'profileCharacterSkinWrap',
      'profileCharacterSkinList',
    );

    bindCharacterEvents();
    bindSkinEvents();
  }

  ownedOnlyToggleEl?.addEventListener('change', () => {
    ownedOnly = !!ownedOnlyToggleEl.checked;
    delete characterListEl.dataset.inventoryPage;
    delete skinListEl.dataset.inventoryPage;
    renderOwnCharacterInventory();
  });
  renderOwnCharacterInventory();
}

async function loadCommentsWithPostsByAuthorId(userId) {
  const { data: comments, error } = await supabase
    .from('post_comments')
    .select('id, post_id, body, created_at')
    .eq('author_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (error) throw error;

  const postIds = Array.from(
    new Set(
      (comments || []).map((item) => Number(item.post_id)).filter(Boolean),
    ),
  );

  let postRows = [];
  if (postIds.length) {
    const { data, error: postError } = await supabase
      .from('posts')
      .select('id, title, is_private')
      .in('id', postIds);

    if (postError) throw postError;
    postRows = data || [];
  }

  return {
    comments: comments || [],
    postMap: new Map(postRows.map((post) => [Number(post.id), post])),
  };
}

async function uploadProfileImage(user, file) {
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin';
  const safeExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '') || 'bin';
  const fileName = `${Date.now()}-${Math.random().toString(16).slice(2)}.${safeExt}`;
  const path = `${user.id}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from(PROFILE_BUCKET)
    .upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || undefined,
    });

  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from(PROFILE_BUCKET).getPublicUrl(path);
  return data?.publicUrl || '';
}

async function updateProfileRow(userId, patch) {
  const { error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', userId);

  if (error) throw error;
}

function applyProfileModeUI({
  pageName = 'profile',
  isOwnProfile,
  nickname,
  bio = '',
  currentUser,
  profileRow,
}) {
  const isSettingPage = pageName === 'profile-setting';

  const eyebrowEl = $('profileEyebrow');
  const nicknameText = $('profileNicknameText');
  const emailText = $('profileEmailText');
  const descEl = $('profileDesc');
  const form = $('profileForm');
  const formTitle = $('profileFormTitle');
  const postsTitle = $('profilePostsTitle');
  const commentsTitle = $('profileCommentsTitle');
  const avatar = $('profileAvatar');
  const characterSection = $('profileCharacterSection');
  const inventoryWrap = $('profileCharacterInventoryWrap');
  const profileSettingLink = $('profileSettingLink');
  const profileHistoryLink = $('profileHistoryLink');
  const profileInventoryLink = $('profileInventoryLink');

  if (characterSection) {
    characterSection.hidden = false;
  }

  if (inventoryWrap) {
    inventoryWrap.hidden = !isOwnProfile;
  }

  const safeBio = normalizeProfileBio(bio, { preserveLineBreaks: true });

  if (eyebrowEl) {
    if (isSettingPage) {
      eyebrowEl.textContent = '프로필 설정';
      eyebrowEl.hidden = false;
    } else {
      eyebrowEl.textContent = '';
      eyebrowEl.hidden = true;
    }
  }

  if (nicknameText) {
    nicknameText.textContent = nickname || '회원';
  }

  if (emailText) {
    if (isSettingPage && isOwnProfile) {
      emailText.textContent = getUserEmail(currentUser) || '-';
      emailText.hidden = false;
    } else {
      emailText.textContent = '';
      emailText.hidden = true;
    }
  }

  if (descEl) {
    if (isSettingPage) {
      descEl.textContent =
        '여기서 프로필 사진, 닉네임, 자기소개를 변경할 수 있어.';
      descEl.hidden = false;
    } else if (isOwnProfile) {
      descEl.textContent = safeBio || getOwnProfileBioPlaceholder();
      descEl.hidden = false;
    } else if (safeBio) {
      descEl.textContent = safeBio;
      descEl.hidden = false;
    } else {
      descEl.textContent = '';
      descEl.hidden = true;
    }

    profileBioContrastController?.schedule();
  }

  if (form) {
    form.hidden = !isOwnProfile;
  }

  if (formTitle) {
    formTitle.textContent = '프로필 설정';
  }

  if (postsTitle) {
    postsTitle.textContent = isOwnProfile ? '내가 쓴 글' : '작성한 글';
  }

  if (commentsTitle) {
    commentsTitle.textContent = isOwnProfile
      ? '내가 쓴 댓글/답글'
      : '작성한 댓글/답글';
  }

  if (avatar) {
    avatar.src = getProfileImageSrc(profileRow?.profile_image_url);
  }

  if (profileSettingLink) {
    profileSettingLink.hidden = !isOwnProfile || isSettingPage;
  }

  if (profileHistoryLink) {
    profileHistoryLink.hidden = !isOwnProfile || isSettingPage;
  }

  if (profileInventoryLink) {
    profileInventoryLink.hidden = !isOwnProfile || isSettingPage;
  }
}

function renderProfileNotFound() {
  const nicknameText = $('profileNicknameText');
  const emailText = $('profileEmailText');
  const descEl = $('profileDesc');
  const form = $('profileForm');
  const postList = $('profilePostList');
  const commentList = $('profileCommentList');
  const avatar = $('profileAvatar');
  const characterSection = $('profileCharacterSection');

  if (nicknameText) nicknameText.textContent = '프로필을 찾을 수 없어';
  if (emailText) emailText.textContent = '-';
  if (descEl) {
    descEl.textContent = '존재하지 않거나 볼 수 없는 이용자 프로필이야.';
  }
  if (form) form.hidden = true;
  if (avatar) avatar.src = DEFAULT_PROFILE_IMAGE;
  if (characterSection) characterSection.hidden = true;

  if (postList) {
    postList.innerHTML = `<div class="empty">작성한 글을 불러올 수 없어.</div>`;
  }
  if (commentList) {
    commentList.innerHTML = `<div class="empty">작성한 댓글을 불러올 수 없어.</div>`;
  }
}

function decodeProfileImage(image) {
  return image?.decode?.().catch(() => {});
}

function preloadProfileArt(profileRow) {
  const isMobile = window.matchMedia('(max-width: 700px)').matches;
  const artwork = [
    getProfileBackgroundByItemId(profileRow.equipped_profile_background_item_id),
    getProfileFrameByItemId(profileRow.equipped_profile_frame_item_id),
  ];

  return artwork.filter(Boolean).map((item) => {
    const image = new Image();
    image.fetchPriority = 'high';
    image.src = (isMobile && item.mobileImagePath) || item.pcImagePath;
    return decodeProfileImage(image);
  });
}

async function revealInventoryAfterImages(main, profileRow, isCurrentPage) {
  const card = main.querySelector('.inventory-card');
  const status = main.querySelector('#inventoryLoadStatus');
  if (!card) return;

  // Cards on later pages can keep loading separately from the initial inventory.
  const artwork = [...card.querySelectorAll('img[src]:not([src=""])')]
    .filter((image) => !image.closest('[hidden], .inventory-item-hidden'))
    .map((image) => {
      image.loading = 'eager';
      return decodeProfileImage(image);
    });
  let deadline;
  try {
    await Promise.race([
      Promise.all([...artwork, ...preloadProfileArt(profileRow)]),
      new Promise((resolve) => {
        deadline = window.setTimeout(resolve, INVENTORY_MEDIA_WAIT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(deadline);
  }

  if (!isCurrentPage()) return;
  scrollToInventorySection();
  card.inert = false;
  if (status) status.hidden = true;
}

async function renderProfilePage(main, profileRow, {
  targetUserId,
  isOwnProfile,
  levelReady,
  isCurrentPage,
}) {
  const character = $('profileCharacterImage');
  if (character) {
    character.src = getCharacterImageSrc(profileRow.equipped_character_image_url);
    character.alt = isOwnProfile ? '내 캐릭터' : '이용자 캐릭터';
    renderEquippedCharacterEffectOnPreview(profileRow.equipped_character_effect_item_id);
  }
  applyProfileBackground(profileRow);
  applyProfileFrame(profileRow);

  const mediaReady = Promise.all([
    decodeProfileImage($('profileAvatar')),
    decodeProfileImage(character),
    ...preloadProfileArt(profileRow),
    levelReady,
  ]);
  let deadline;
  try {
    // A slow or unavailable image shouldn't hide the profile indefinitely.
    await Promise.race([
      mediaReady,
      new Promise((resolve) => {
        deadline = window.setTimeout(resolve, PROFILE_MEDIA_WAIT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(deadline);
  }

  if (!isCurrentPage()) return;
  const card = main.querySelector('.profile-card');
  const status = main.querySelector('#profileLoadStatus');
  if (card) card.hidden = false;
  if (status) status.hidden = true;

  void mountCommunityActions($('profileSafetyActions'), {
    authorId: targetUserId,
    kind: 'member',
    id: targetUserId,
    compact: true,
    onBlock: () => window.location.reload(),
  });
  void initProfileFeaturedBgm(profileRow, { isOwnProfile }).catch((error) => {
    console.error('[profile] featured BGM initialization failed:', error);
  });
}

export async function initProfile({ isNavigationCurrent = () => true } = {}) {
  const pageName = String(document.body?.dataset?.page || '')
    .trim()
    .toLowerCase();

  const isInventoryPage = pageName === 'inventory';
  if (isInventoryPage) initEmoticonInventoryReturn();
  const isProfileSettingPage = pageName === 'profile-setting';

  if (!['profile', 'profile-setting', 'inventory'].includes(pageName)) return;

  const main = document.querySelector('main');
  const isCurrentPage = () => Boolean(main?.isConnected && isNavigationCurrent());
  const profileMain = pageName === 'profile' ? main : null;
  const targetUserIdFromUrl = profileMain ? getTargetUserIdFromUrl() : '';
  destroyProfileBioContrastController();

  if (pageName !== 'profile') {
    await destroyProfileFeaturedBgm({
      hide: true,
      resumePersonal: true,
    });
  }

  const currentUser = await getCurrentUser();
  if (!isCurrentPage()) return;

  if (!targetUserIdFromUrl && !currentUser) {
    if (pageName === 'profile') saveRedirect();
    window.location.href = loginHref();
    return;
  }

  if ((isInventoryPage || isProfileSettingPage) && !currentUser) {
    window.location.href = loginHref();
    return;
  }

  const targetUserId =
    isInventoryPage || isProfileSettingPage
      ? currentUser?.id || ''
      : targetUserIdFromUrl || currentUser?.id || '';

  const isOwnProfile =
    !!currentUser &&
    !!targetUserId &&
    String(currentUser.id) === String(targetUserId);

  const nicknameInput = $('profileNickname');
  const bioInput = $('profileBio');
  const avatar = $('profileAvatar');
  const imageFileInput = $('profileImageFile');
  const resetImageBtn = $('profileResetImageBtn');

  let profileRow = null;
  let profileLoadFailed = false;
  let pendingDefaultImage = false;

  const levelReady = profileMain ? loadProfileLevel(targetUserId) : undefined;
  try {
    profileRow = isOwnProfile
      ? await loadProfileRow(targetUserId)
      : await loadPublicProfileRow(targetUserId);
  } catch (error) {
    profileLoadFailed = true;
    console.error('[profile] load profile failed:', error);
  }
  if (!isCurrentPage()) return;

  if (!profileRow) {
    if (profileMain) {
      const status = profileMain.querySelector('#profileLoadStatus');
      if (status) {
        status.textContent = profileLoadFailed
          ? '프로필을 불러오지 못했어. 잠시 후 새로고침해줘.'
          : '존재하지 않거나 볼 수 없는 이용자 프로필이야.';
      }
      void destroyProfileFeaturedBgm({ hide: true, resumePersonal: true });
    } else if (isInventoryPage) {
      throw new Error('No profile available for inventory');
    } else {
      renderProfileNotFound();
    }
    return;
  }

  if (isOwnProfile) {
    try {
      applyBgmPreferencesToLocal(getBgmPreferencesFromProfileRow(profileRow));
    } catch (error) {
      console.error('[profile] apply remote bgm preferences failed:', error);
    }
  }

  const currentNickname =
    profileRow?.nickname ||
    currentUser?.user_metadata?.nickname ||
    currentUser?.user_metadata?.display_name ||
    (getUserEmail(currentUser) ? getUserEmail(currentUser).split('@')[0] : '회원');

  const currentBio = normalizeProfileBio(profileRow?.bio, {
    preserveLineBreaks: true,
  });

  applyProfileModeUI({
    pageName,
    isOwnProfile,
    nickname: currentNickname,
    bio: currentBio,
    currentUser,
    profileRow,
  });
  if (profileMain) {
    await renderProfilePage(profileMain, profileRow, {
      targetUserId,
      isOwnProfile,
      levelReady,
      isCurrentPage,
    });
    return;
  }

  const [characterRows, characterSkinRows, ownedStoreItemIds] = isInventoryPage
    ? await Promise.all([
        loadOwnedCharacters(targetUserId).catch((error) => {
          console.error('[profile] load owned characters failed:', error);
          return [];
        }),
        loadCharacterInventory(targetUserId).catch((error) => {
          console.error('[profile] load character skins failed:', error);
          return [];
        }),
        loadOwnedStoreItemIdsByUserId(targetUserId).catch((error) => {
          console.error('[profile] load owned store items failed:', error);
          return new Set();
        }),
      ])
    : [[], [], new Set()];
  if (!isCurrentPage()) return;

  renderCharacterSection({
    profileRow,
    characterRows,
    skinRows: characterSkinRows,
    isOwnProfile,
  });

  renderCharacterEffectSection({
    isOwnProfile,
    profileRow,
    ownedStoreItemIds,
  });

  renderProfileBackgroundSection({
    isOwnProfile,
    profileRow,
    ownedStoreItemIds,
  });

  renderProfileFrameSection({
    isOwnProfile,
    profileRow,
    ownedStoreItemIds,
  });

  const bgmReady = renderBgmSection({
    isOwnProfile,
    ownedStoreItemIds,
    currentUser,
    profileRow,
  });

  await Promise.all([
    bgmReady,
    renderEmoticonInventorySection({ isOwnProfile, currentUser }),
  ]);
  if (!isCurrentPage()) return;

  refreshInventoryLimits();
  if (isInventoryPage) await revealInventoryAfterImages(main, profileRow, isCurrentPage);
  if (!isCurrentPage()) return;

  if (isOwnProfile && nicknameInput) {
    nicknameInput.value = currentNickname;
  }

  if (isOwnProfile && bioInput) {
    bioInput.value = currentBio;
  }
  updatePickleSummary(profileRow?.pickles || 0, isOwnProfile);

  // 피클 버튼/팝업은 공통 헤더 모듈(pickle-status.js)에서 처리

  requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'));
  });

  if (isOwnProfile) {
    resetImageBtn?.addEventListener('click', () => {
      pendingDefaultImage = true;
      if (imageFileInput) imageFileInput.value = '';
      if (avatar) avatar.src = DEFAULT_PROFILE_IMAGE;
      setMsg('기본 이미지로 변경할 준비가 됐어. 저장 버튼을 눌러줘.');
    });

    imageFileInput?.addEventListener('change', () => {
      pendingDefaultImage = false;

      const file = imageFileInput.files?.[0];
      if (!file) return;

      if (file.size > PROFILE_IMAGE_MAX_BYTES) {
        setMsg('프로필 사진은 5MB 이하만 올릴 수 있어.', 'red');
        imageFileInput.value = '';
        return;
      }

      if (!file.type.startsWith('image/')) {
        setMsg('이미지 파일만 올릴 수 있어.', 'red');
        imageFileInput.value = '';
        return;
      }

      if (avatar) {
        avatar.src = URL.createObjectURL(file);
      }
      renderCharacterSection({
        profileRow,
        inventoryRows: [],
        isOwnProfile,
      });
    });

    const form = $('profileForm');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();

      const nickname = nicknameInput?.value?.trim() || '';
      const bio = normalizeProfileBio(bioInput?.value, {
        preserveLineBreaks: true,
      });
      const file = imageFileInput?.files?.[0] || null;

      if (!isValidNickname(nickname)) {
        setMsg('닉네임은 2글자 이상 입력해줘.', 'red');
        nicknameInput?.focus();
        return;
      }

      if (file && file.size > PROFILE_IMAGE_MAX_BYTES) {
        setMsg('프로필 사진은 5MB 이하만 올릴 수 있어.', 'red');
        return;
      }

      setMsg('프로필 저장 중...');

      try {
        const currentMetaNickname =
          currentUser?.user_metadata?.nickname ||
          currentUser?.user_metadata?.display_name ||
          '';

        if (nickname !== currentMetaNickname) {
          const { error: metaError } = await supabase.auth.updateUser({
            data: {
              ...(currentUser?.user_metadata || {}),
              nickname,
            },
          });

          if (metaError) throw metaError;
        }

        const patch = {
          nickname,
          bio: bio || null,
          updated_at: new Date().toISOString(),
        };

        if (pendingDefaultImage) {
          patch.profile_image_url = null;
        } else if (file) {
          const uploadedUrl = await uploadProfileImage(currentUser, file);
          patch.profile_image_url = uploadedUrl;
        }

        await updateProfileRow(currentUser.id, patch);

        profileRow = {
          ...profileRow,
          ...patch,
        };

        applyProfileModeUI({
          pageName,
          isOwnProfile: true,
          nickname,
          bio: profileRow?.bio || '',
          currentUser,
          profileRow,
        });

        if (imageFileInput) imageFileInput.value = '';
        if (bioInput) {
          bioInput.value = normalizeProfileBio(profileRow?.bio, {
            preserveLineBreaks: true,
          });
        }
        pendingDefaultImage = false;

        setMsg('프로필 저장 완료!', 'green');
        window.dispatchEvent(new Event('auth-changed'));
      } catch (error) {
        console.error('[profile] save failed:', error);
        setMsg('프로필 저장 중 오류가 발생했어.', 'red');
      }
    });
  }

  requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'));
  });
}
