import { setFloatingPanelExpanded } from './floating-panel-motion.js';
import { loadItemOrder, getItemOrder, sortByItemOrder, appendItemOrderButton } from './inventory-order.js';
import { supabase } from './supabase-client.js';
import { configureBgmPlaybackSession, isBgmPlaybackForeground, releaseSiteMediaSession } from './bgm-audio-session.js';
import {
  getCurrentSession,
  showLoginRequiredPopup,
} from './auth-store.js';
import {
  getLocalSelectedBgmTrackIds,
  hydrateBgmPreferencesFromRemote,
} from './bgm-preferences.js';

const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const { BGM_CATALOG } = await import(`./store-data.js?v=${MODULE_VERSION}`);

const BGM_STORAGE_KEY = 'mallin_bgm_selected_v1';
const BGM_TRACK_ID_STORAGE_KEY = 'mallin_bgm_selected_track_id_v1';
const BGM_TRACK_IDS_STORAGE_KEY = 'mallin_bgm_selected_track_ids_v1';
const BGM_STATE_STORAGE_KEY = 'mallin_bgm_play_state_v3';
const BGM_STATE_STORAGE_LEGACY_KEY = 'mallin_bgm_play_state_v2';
const RETIRED_BGM_TRACK_ID = 'mallin-oi-eggplant-01';
const STORE_BGM_PREVIEW_EVENT = 'mallin:store-bgm-preview';
export const PERSONAL_BGM_PLAY_EVENT = 'mallin:personal-bgm-play';
const BGM_RELOAD_NOTICE_ID = 'bgmReloadResumeNotice';
const BGM_MODE_STORAGE_KEY = 'mallin_bgm_playback_mode_v1';
const POST_VIDEO_SELECTOR = '#postBody video, #postAttachments video';
const POST_VIDEO_SOURCE = 'post-video';
const VIDEO_RESUME_DELAY_MS = 100;
const MEDIA_INTERRUPTION_GRACE_MS = 1000;

let playbackMode = localStorage.getItem(BGM_MODE_STORAGE_KEY) === 'shuffle' ? 'shuffle' : 'sequential';
let shuffleHistory = [];
let shuffleCursor = -1;
const trackDurations = new Map();
let scrubbingSeek = null;
let playbackRequest = 0;
let backgroundPaused = false;
let releasedTrackPosition = null;
let foregroundResumeTimer = null;
let documentUnloading = false;
let continuingSiteNavigation = false;
let releasedForNavigation = false;
let isPlaybackPending = false;
let navigationResumeState = getTabPlaybackState();
let resolveNavigationResumeCheck;
const navigationResumeCheck = navigationResumeState
  ? new Promise((resolve) => { resolveNavigationResumeCheck = resolve; })
  : Promise.resolve();
let audio = null;
let playlist = [];
let currentIndex = 0;
let finishingTrack = null;
let playlistRefreshRequest = 0;
let panelOpen = false;
let queueLoad = null;
let bgmPageScroll = null;
let lastRevealedTrackId = '';
let revealFrame = null;
let playBlocked = false;
let isPlaying = false;
let currentTrackId = '';
let saveStateTimer = null;
let retryBinded = false;
let lifecycleBinded = false;
let panelEventsBinded = false;
let authWatcherBinded = false;
let selectionWatcherBinded = false;
let storePreviewWatcherBinded = false;
let storePreviewResumeState = null;
let storePreviewRestorePending = null;
let authenticatedUserId = '';
let externalPlaybackSession = null;
let externalPlaybackSessionSequence = 0;
let recentlyInterruptedBgm = null;
let postVideoWatcherBound = false;
let postVideoResumeHandle = null;
let postVideoResumeTimer = null;
let postVideoResumeGeneration = 0;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getReloadResumeNotice() {
  return document.getElementById(BGM_RELOAD_NOTICE_ID);
}

function removeReloadResumeNotice() {
  const notice = getReloadResumeNotice();
  if (notice) {
    notice.close();
    notice.remove();
  }
}

function showReloadResumeNotice() {
  if (getReloadResumeNotice()) return;

  const notice = document.createElement('dialog');
  notice.id = BGM_RELOAD_NOTICE_ID;
  notice.className = 'bgm-reload-notice';
  notice.setAttribute('aria-labelledby', 'bgmReloadNoticeTitle');
  notice.setAttribute('aria-describedby', 'bgmReloadNoticeText');

  notice.innerHTML = `
    <div class="bgm-reload-notice__backdrop" aria-hidden="true"></div>
    <div class="bgm-reload-notice__panel">
      <strong class="bgm-reload-notice__title" id="bgmReloadNoticeTitle">BGM이 일시정지됐어</strong>
      <p class="bgm-reload-notice__text" id="bgmReloadNoticeText">
        화면을 한 번 터치하면 이어서 재생할게.
      </p>
      <button type="button" class="bgm-reload-notice__resume" autofocus>이어서 재생</button>
    </div>
  `;

  notice.addEventListener('cancel', event => event.preventDefault());
  document.body.appendChild(notice);
  notice.showModal();
}

function finishNavigationResumeCheck() {
  resolveNavigationResumeCheck?.();
  resolveNavigationResumeCheck = null;
}

export function waitForBgmResumeCheck() {
  return navigationResumeCheck;
}

function clearNavigationResumeState({ keepNotice = false } = {}) {
  navigationResumeState = null;
  finishNavigationResumeCheck();
  if (!keepNotice) removeReloadResumeNotice();
}

function getSavedTrackId() {
  return String(localStorage.getItem(BGM_TRACK_ID_STORAGE_KEY) || '').trim();
}

function getDefaultTrackId() {
  return String(BGM_CATALOG.find((track) => track?.isDefault)?.id || '').trim();
}

async function getSessionUser() {
  const session = await getCurrentSession();
  return session?.user || null;
}

function setAuthenticatedUser(user) {
  const nextUserId = String(user?.id || '').trim();
  if (authenticatedUserId !== nextUserId) playlistRefreshRequest += 1;
  authenticatedUserId = nextUserId;
  if (authenticatedUserId && navigationResumeState?.userId &&
      navigationResumeState.userId !== authenticatedUserId) {
    clearSavedPlaybackState();
  }
}

function hasAuthenticatedUser() {
  return !!authenticatedUserId;
}

function getSavedSelectedTrackIds() {
  return getLocalSelectedBgmTrackIds();
}

function getSavedIndex() {
  const raw = Number(localStorage.getItem(BGM_STORAGE_KEY) || 0);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return raw;
}

function getPreferredIndex() {
  const savedTrackId = getSavedTrackId();

  if (savedTrackId) {
    const matchedIndex = playlist.findIndex(
      (track) => track.id === savedTrackId,
    );
    if (matchedIndex >= 0) return matchedIndex;
    // The retired track's stale index belongs to the old playlist.
    if (savedTrackId === RETIRED_BGM_TRACK_ID) return 0;
  }

  return getSavedIndex();
}

function saveIndex(index) {
  localStorage.setItem(BGM_STORAGE_KEY, String(index));

  const track = playlist[index];
  if (track?.id && track.id !== getSavedTrackId()) {
    localStorage.setItem(BGM_TRACK_ID_STORAGE_KEY, track.id);
    scheduleRemotePreferenceSave();
  }
}

function getCurrentTrack() {
  return finishingTrack || playlist[currentIndex] || null;
}

function getTrackAtPlaybackIndex(index) {
  return index === -1 ? finishingTrack : playlist[index];
}

function findPlaybackIndex(trackId) {
  if (finishingTrack?.id === trackId && trackId) return -1;
  const index = playlist.findIndex(track => track.id === trackId);
  return index >= 0 ? index : null;
}

function setPanelDesc(text) {
  const desc = $('bgmPanelDesc');
  if (desc) desc.textContent = text;
  updateMiniPlayer();
  syncNowPlaying();
}

function getTabPlaybackState({ includeBackgroundPaused = false } = {}) {
  try {
    // Track preferences are shared. The intention to keep playing belongs to this tab.
    const raw =
      sessionStorage.getItem(BGM_STATE_STORAGE_KEY) ||
      sessionStorage.getItem(BGM_STATE_STORAGE_LEGACY_KEY);

    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed?.trackId || (!parsed.wasPlaying && !(includeBackgroundPaused && parsed.pausedByBackground))) return null;
    const time = Number(parsed.currentTime);

    return {
      userId: String(parsed.userId || ''),
      pausedByBackground: Boolean(parsed.pausedByBackground && !parsed.wasPlaying),
      resumeOnForeground: Boolean(parsed.resumeOnForeground),
      finishing: parsed.finishing === true,
      trackId: String(parsed.trackId),
      index: Number.isFinite(Number(parsed.index)) ? Number(parsed.index) : 0,
      currentTime: Number.isFinite(time) ? Math.max(0, time) : 0,
      duration: Number(parsed.duration) || 0,
    };
  } catch (error) {
    console.error('[bgm] failed to read playback state:', error);
    return null;
  }
}

function savePlaybackState() {
  if (!hasAuthenticatedUser() || releasedForNavigation) return;

  const track = getCurrentTrack();
  const player = audio;
  const suspendedState = releasedTrackPosition || (externalPlaybackSession?.shouldResume
    ? externalPlaybackSession
    : storePreviewResumeState?.shouldResume ? storePreviewResumeState
      : storePreviewRestorePending?.shouldResume ? storePreviewRestorePending
        : navigationResumeState);

  try {
    const payload = {
      userId: authenticatedUserId,
      trackId: suspendedState?.trackId || track?.id || '',
      finishing: Boolean(finishingTrack),
      index: Number.isFinite(suspendedState?.index)
        ? suspendedState.index
        : currentIndex,
      currentTime:
        suspendedState && Number.isFinite(suspendedState.currentTime)
          ? suspendedState.currentTime
          : player && Number.isFinite(player.currentTime)
            ? player.currentTime
            : 0,
      duration: releasedTrackPosition?.duration ||
        trackDurations.get(suspendedState?.trackId || track?.id) || 0,
      pausedByBackground: Boolean(backgroundPaused || releasedTrackPosition),
      resumeOnForeground: Boolean(releasedTrackPosition?.resumeOnForeground),
      wasPlaying: !backgroundPaused && Boolean(
        (suspendedState && !releasedTrackPosition) || isPlaybackPending ||
        (isPlaying && player && !player.paused && !player.ended),
      ),
    };

    sessionStorage.setItem(BGM_STATE_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.error('[bgm] failed to save playback state:', error);
  }
}

function scheduleSavePlaybackState() {
  if (saveStateTimer) return;

  saveStateTimer = window.setTimeout(() => {
    saveStateTimer = null;
    savePlaybackState();
  }, 250);
}

function clearSavedPlaybackState() {
  clearNavigationResumeState();
  try {
    sessionStorage.removeItem(BGM_STATE_STORAGE_KEY);
    sessionStorage.removeItem(BGM_STATE_STORAGE_LEGACY_KEY);
  } catch (error) {
    console.error('[bgm] failed to clear playback state:', error);
  }
}

let remotePreferenceSaveTimer = null;

function scheduleRemotePreferenceSave() {
  if (remotePreferenceSaveTimer) {
    window.clearTimeout(remotePreferenceSaveTimer);
  }

  remotePreferenceSaveTimer = window.setTimeout(async () => {
    remotePreferenceSaveTimer = null;

    try {
      const user = await getSessionUser();
      if (!user?.id) return;

      const trackId = getSavedTrackId();
      if (!trackId || !getSavedSelectedTrackIds().has(trackId)) return;

      const { error } = await supabase
        .from('profiles')
        .update({ bgm_current_track_id: trackId, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .contains('bgm_selected_track_ids', JSON.stringify([trackId]));
      if (error) throw error;
    } catch (error) {
      console.error('[bgm] remote preference save failed:', error);
    }
  }, 150);
}

function stopAndResetPlayback() {
  cancelForegroundResume();
  backgroundPaused = false;
  storePreviewResumeState = null;
  storePreviewRestorePending = null;
  cancelPostVideoResume();
  postVideoResumeHandle = null;
  releasedTrackPosition = null;
  finishingTrack = null;
  playbackRequest += 1;
  isPlaybackPending = false;
  shuffleHistory = [];
  shuffleCursor = -1;
  scrubbingSeek = null;
  externalPlaybackSession = null;
  recentlyInterruptedBgm = null;
  isPlaying = false;

  if (audio) {
    try {
      audio.pause();
    } catch (error) {
      console.warn('[bgm] failed to pause audio:', error);
    }

    try {
      audio.currentTime = 0;
    } catch (error) {
      console.warn('[bgm] failed to reset currentTime:', error);
    }

    audio.removeAttribute('src');
    audio.load();
  }

  isPlaying = false;
  playBlocked = false;
  currentTrackId = '';
  clearSavedPlaybackState();
}

function renderLoginRequiredState() {
  const list = $('bgmList');
  const toggleBtn = $('bgmPlayToggleBtn');

  if (toggleBtn) toggleBtn.disabled = true;
  ['bgmModeBtn', 'bgmPreviousBtn', 'bgmNextBtn'].forEach((id) => {
    const button = $(id);
    if (button) button.disabled = true;
  });

  setPanelDesc('로그인 후 BGM을 들을 수 있어.');

  if (list) {
    list.innerHTML = `
      <div class="bgm-empty">
        로그인 후 배경음악을 재생할 수 있어.
      </div>
    `;
  }
}

function moveToLoginForBgm() {
  showLoginRequiredPopup({
    title: '로그인이 필요해',
    message: 'BGM은 로그인 후 재생할 수 있어.',
  });
}

function bindPanelGlobalEvents() {
  if (panelEventsBinded) return;
  panelEventsBinded = true;

  const repositionOpenPanel = () => {
    if (panelOpen) positionBgmPanel();
  };
  window.addEventListener('resize', repositionOpenPanel);
  window.visualViewport?.addEventListener('resize', repositionOpenPanel);
  window.addEventListener('mallin:before-pjax-swap', closePanel);
}

function bindAuthWatcher() {
  if (authWatcherBinded) return;
  authWatcherBinded = true;

  supabase.auth.onAuthStateChange((event, session) => {
    if (session?.user?.id) {
      setAuthenticatedUser(session.user);
      return;
    }

    if (event !== 'SIGNED_OUT') {
      return;
    }

    setAuthenticatedUser(null);
    stopAndResetPlayback();
    closePanel();
    renderLoginRequiredState();
  });

  window.addEventListener('auth-changed', async () => {
    try {
      const user = await getSessionUser();

      if (user?.id) {
        setAuthenticatedUser(user);
        return;
      }

      setAuthenticatedUser(null);
      stopAndResetPlayback();
      closePanel();
      renderLoginRequiredState();
    } catch (error) {
      console.error('[bgm] auth-changed sync failed:', error);
    }
  });
}

function ensureAudio() {
  if (audio) return audio;

  audio = new Audio();
  audio.preload = 'auto';
  audio.volume = 1;
  audio.playsInline = true;

  audio.addEventListener('play', () => {
    if (audio.paused) return;
    if (!audio.src || !isBgmPlaybackForeground() || backgroundPaused) {
      releaseBgmAudio({ clearSession: !isBgmPlaybackForeground() });
      return;
    }
    if (postVideoResumeHandle && externalPlaybackSession?.id === postVideoResumeHandle.id && getPlayingPostVideos().length) {
      audio.pause();
      return;
    }
    recentlyInterruptedBgm = null;
    externalPlaybackSession = null;
    isPlaying = true;
    scheduleSavePlaybackState();
    renderPlaylist();
    updatePanelDesc();

    window.dispatchEvent(
      new CustomEvent(PERSONAL_BGM_PLAY_EVENT, {
        detail: {
          state: 'playing',
          trackId: getCurrentTrack()?.id || '',
        },
      }),
    );
  });

  audio.addEventListener('pause', () => {
    if (!audio.paused) return;
    const track = getCurrentTrack();
    if (isPlaying && !audio.ended && !externalPlaybackSession && track?.id) {
      // iOS can pause the audio before dispatching the video's play event.
      recentlyInterruptedBgm = {
        trackId: track.id,
        index: currentIndex,
        currentTime: audio.currentTime,
        request: playbackRequest,
        pausedAt: Date.now(),
      };
    }
    isPlaying = false;
    scheduleSavePlaybackState();
    renderPlaylist();
    updatePanelDesc();
  });

  audio.addEventListener('timeupdate', () => {
    scheduleSavePlaybackState();
    updateSeekControls();
  });

  const updateDuration = () => {
    if (audio.src && currentTrackId && Number.isFinite(audio.duration) && audio.duration > 0) {
      trackDurations.set(currentTrackId, audio.duration);
    }
    scheduleSavePlaybackState();
    updateSeekControls();
  };
  audio.addEventListener('loadedmetadata', updateDuration);
  audio.addEventListener('durationchange', updateDuration);

  audio.addEventListener('ended', () => {
    if (!isBgmPlaybackForeground() || backgroundPaused) return;
    playNextTrack({ userInitiated: false }).catch((error) => {
      console.error('[bgm] next track failed:', error);
    });
  });

  audio.addEventListener('error', () => {
    if (!audio.src) return;
    isPlaying = false;
    scheduleSavePlaybackState();
    setPanelDesc('BGM 파일을 재생하지 못했어.');
    renderPlaylist();
  });

  return audio;
}

function renderPlaybackIcon(action) {
  const shapes = {
    play: '<path d="M8 5.5a1 1 0 0 1 1.5-.86l10 5.75a1 1 0 0 1 0 1.72l-10 5.75A1 1 0 0 1 8 17Z"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1.3"/><rect x="14" y="5" width="4" height="14" rx="1.3"/>',
    previous: '<rect x="5" y="5" width="3" height="14" rx="1"/><path d="M18 5.5v13L8 12Z"/>',
    next: '<rect x="16" y="5" width="3" height="14" rx="1"/><path d="M6 5.5v13L16 12Z"/>',
    shuffle: '<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h2c5 0 5 12 10 12h6m-4-4 4 4-4 3M3 18h2c1.4 0 2.5-1.2 3.5-3M12 8c1-1.2 1.8-2 3-2h6m-4-3 4 3-4 4"/></g>',
    queue: '<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/></g>',
    sequential: '<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V6h16m-4-4 4 4-4 4M20 15v3H4m4-4-4 4 4 4"/></g>',
  };
  return `<svg class="bgm-control-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${shapes[action] || shapes.play}</svg>`;
}

function updateMiniPlayer() {
  const track = hasAuthenticatedUser() ? getCurrentTrack() : null;
  const trackLabel = $('bgmMiniTrack');
  if (trackLabel) {
    const title = track?.title || '배경음악';
    trackLabel.textContent = title;
    trackLabel.title = title;
  }

  const button = $('bgmBtn');
  const trackState = isPlaying ? '재생 중' : '선택된 곡';
  button?.setAttribute('aria-label', track ? `BGM 플레이어, ${trackState} ${track.title}` : 'BGM 플레이어');

  const play = $('bgmMiniPlayToggleBtn');
  if (play) {
    const label = isPlaying ? '일시정지' : '재생';
    play.innerHTML = renderPlaybackIcon(isPlaying ? 'pause' : 'play');
    play.setAttribute('aria-label', label);
    play.title = label;
    play.disabled = !track;
  }

  const next = $('bgmMiniNextBtn');
  if (next) next.disabled = !track || !playlist.length;
}

function syncNowPlaying() {
  const track = hasAuthenticatedUser() ? getCurrentTrack() : null;
  const title = $('bgmNowTrack');
  const cover = $('bgmNowCoverImage');
  if (title) title.textContent = track?.title || '배경음악';
  if (cover) {
    const coverPath = track?.coverPath || '';
    if (coverPath && cover.getAttribute('src') !== coverPath) {
      cover.setAttribute('src', coverPath);
    } else if (!coverPath) {
      cover.removeAttribute('src');
    }
    cover.hidden = !coverPath;
  }
  updateSeekControls();
}

function updatePanelDesc() {
  const toggleBtn = $('bgmPlayToggleBtn');
  if (toggleBtn) {
    const label = isPlaying ? '일시정지' : '재생';
    toggleBtn.innerHTML = renderPlaybackIcon(isPlaying ? 'pause' : 'play');
    toggleBtn.setAttribute('aria-label', label);
    toggleBtn.title = label;
  }
  if (toggleBtn) toggleBtn.disabled = !hasAuthenticatedUser() || !getCurrentTrack();
  const disabled = !hasAuthenticatedUser() || !playlist.length;
  ['bgmModeBtn', 'bgmPreviousBtn', 'bgmNextBtn'].forEach((id) => {
    const button = $(id);
    if (button) button.disabled = disabled;
  });
  const modeButton = $('bgmModeBtn');
  if (modeButton) {
    const label = playbackMode === 'shuffle'
      ? '랜덤 재생 중 · 순차 반복 재생으로 전환'
      : '순차 반복 재생 중 · 랜덤 재생으로 전환';
    modeButton.innerHTML = renderPlaybackIcon(playbackMode);
    modeButton.setAttribute('aria-label', label);
    modeButton.setAttribute('aria-pressed', String(playbackMode === 'shuffle'));
    modeButton.title = label;
  }
  const track = getCurrentTrack();

  if (!track) {
    setPanelDesc('선택한 배경음악이 없어. 프로필에서 BGM을 골라줘.');
    return;
  }

  if (isPlaying) {
    setPanelDesc('지금 재생 중');
    return;
  }

  if (playBlocked) {
    setPanelDesc(
      '자동재생이 브라우저에서 막혔어. 화면을 한 번 터치하거나 클릭하면 바로 재생할게.',
    );
    return;
  }

  setPanelDesc('현재 선택된 곡');
}

// Scroll only the BGM list, leaving the page and the saved playlist order alone.
function revealCurrentTrack({ force = false } = {}) {
  if (!panelOpen || $('bgmQueueView')?.hidden) return;
  const id = getCurrentTrack()?.id;
  if (!id || (!force && id === lastRevealedTrackId)) return;
  if (revealFrame !== null) cancelAnimationFrame(revealFrame);
  revealFrame = requestAnimationFrame(() => {
    revealFrame = null;
    if (!panelOpen || $('bgmQueueView')?.hidden) return;
    const list = $('bgmList');
    const card = list?.children[currentIndex];
    if (!list || !card) return;
    const padding = parseFloat(getComputedStyle(list).paddingTop) || 0;
    // Native scroll limits keep the final song at the bottom without empty space.
    list.scrollTop += card.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientTop - padding;
    lastRevealedTrackId = getCurrentTrack()?.id || '';
  });
}

function renderPlaylist() {
  const list = $('bgmList');
  if (!list) return;

  if (!playlist.length) {
    list.innerHTML = `<div class="bgm-empty">선택한 배경음악이 아직 없어.</div>`;
    if (queueLoad) prepareBgmQueue();
    return;
  }

  // Playback events rebuild the controls. Reuse already decoded album art.
  const previous = new Map();
  for (const image of list.querySelectorAll('.bgm-item__cover-image')) {
    previous.set(image.dataset.cover, image);
  }
  list.innerHTML = playlist
    .map((track, index) => {
      const thumbnail = track.coverPath.replace(/\/BGM\/[^?]+/, `/BGM/queue/${track.id}.webp`);
      const isActive = index === currentIndex;
      const activeClass = isActive ? ' is-active' : '';
      const showSeek = isActive && (
        releasedTrackPosition?.trackId === track.id ||
        (audio?.src && track.id === currentTrackId && !audio.ended && !audio.error)
      );
      const isTrackPlaying = showSeek && isPlaying && audio && !audio.paused;
      const playingClass = isTrackPlaying ? ' is-playing' : '';

      return `
        <div class="bgm-item${activeClass}${playingClass}">
          <div class="bgm-item__cover" aria-hidden="true">
            <img
              class="bgm-item__cover-image"
              data-cover="${escapeHtml(thumbnail)}"
              data-full-cover="${escapeHtml(track.coverPath)}"
              alt=""
            />
          </div>

          <div class="bgm-item__body">
            <p class="bgm-item__title">${escapeHtml(track.title)}</p>
            <div class="bgm-item__controls">
              <button
                type="button"
                class="bgm-item__action bgm-player-control"
                data-bgm-index="${index}"
                aria-label="${escapeHtml(track.title)} ${isTrackPlaying ? '일시정지' : '재생'}"
                title="${isTrackPlaying ? '일시정지' : '재생'}"
              >
                ${renderPlaybackIcon(isTrackPlaying ? 'pause' : 'play')}
              </button>
              ${showSeek ? `
              <div class="bgm-item__seek">
                <input type="range" class="bgm-item__progress" data-bgm-seek="${index}"
                  min="0" max="1000" step="1" value="0"
                  aria-label="${escapeHtml(track.title)} 재생 위치" aria-valuetext="0:00"
                />
                <span class="bgm-item__rail" aria-hidden="true"><span class="bgm-item__thumb"></span></span>
                <span class="bgm-item__time" aria-hidden="true">0:00</span>
              </div>
              ` : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');
  const items = playlist.map(track => ({id: track.id, label: track.title}));
  list.querySelectorAll('.bgm-item').forEach((card, index) => {
    const cover = card.querySelector('.bgm-item__cover-image');
    const loaded = previous.get(cover.dataset.cover);
    if (loaded) cover.replaceWith(loaded);
    appendItemOrderButton(card, {
      userId: authenticatedUserId,
      type: 'bgm',
      items,
      itemId: playlist[index].id,
      slideRows: true,
    });
    card.querySelector('.bgm-item__controls').append(card.querySelector('.item-order-button'));
  });
  updateSeekControls();
  if (queueLoad || (panelOpen && $('bgmQueueView')?.hidden === false)) prepareBgmQueue();
}


async function loadOwnedBgmList(userId) {
  const { data, error } = await supabase
    .from('user_store_items')
    .select('item_id')
    .eq('user_id', userId);
  if (error) throw error;

  const ownedStoreIds = new Set(
    (data || []).map((row) => String(row?.item_id || '').trim()),
  );
  const ownedTracks = BGM_CATALOG.filter(
    track => track.isDefault || !track.storeItemId || ownedStoreIds.has(track.storeItemId),
  );
  const order = await loadItemOrder(userId, 'bgm');
  const selectedTrackIds = getSavedSelectedTrackIds();
  const selectedTracks = ownedTracks
    .filter(track => selectedTrackIds.has(track.id))
    .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  return { ownedTracks, selectedTracks: sortByItemOrder(selectedTracks, order) };
}

function waitForSeekable(player) {
  if (player.readyState >= 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      player.removeEventListener('loadedmetadata', onReady);
      player.removeEventListener('error', onError);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('BGM metadata unavailable')); };
    const timer = setTimeout(onError, 10000);
    player.addEventListener('loadedmetadata', onReady, { once: true });
    player.addEventListener('error', onError, { once: true });
  });
}

function setPlaybackPosition(player, time) {
  const duration = Number.isFinite(player.duration) ? player.duration : 0;
  const lastPosition = duration > 1 ? duration - 0.35 : Infinity;
  player.currentTime = Math.min(Math.max(0, time), lastPosition);
}

function setTrackSource(track, { waitForMetadata = true } = {}) {
  const player = ensureAudio();
  if (!track) return;

  const nextTrackId = String(track.id || '');

  if (currentTrackId === nextTrackId && player.src) return;

  currentTrackId = nextTrackId;
  player.src = track.audioPath;
  player.load();

  if (waitForMetadata) return waitForSeekable(player);
}

async function syncPlaylistWithSelection({ autoPlay = false } = {}) {
  const userId = authenticatedUserId;
  if (!userId) return;
  const refresh = ++playlistRefreshRequest;
  let snapshot;
  try {
    snapshot = await loadOwnedBgmList(userId);
  } catch (error) {
    // A failed refresh does not invalidate a track already loaded for this account.
    if (userId === authenticatedUserId && refresh === playlistRefreshRequest) {
      console.warn('[bgm] load owned bgm failed:', error);
    }
    return;
  }
  if (userId !== authenticatedUserId || refresh !== playlistRefreshRequest) return;

  const savedState = getTabPlaybackState({ includeBackgroundPaused: true });
  const savedForUser = savedState?.userId === userId ? savedState : null;
  const activeId = currentTrackId || savedForUser?.trackId || '';
  const activeTrack = snapshot.ownedTracks.find(track => track.id === activeId);
  const wasPlaying = Boolean(isPlaybackPending || (isPlaying && audio && !audio.paused && !audio.ended));
  const hasPendingResume = [
    navigationResumeState, releasedTrackPosition?.resumeOnForeground && releasedTrackPosition,
    externalPlaybackSession?.shouldResume && externalPlaybackSession,
    storePreviewResumeState?.shouldResume && storePreviewResumeState,
    storePreviewRestorePending?.shouldResume && storePreviewRestorePending,
  ].some(state => state?.trackId === activeId);

  playlist = snapshot.selectedTracks;
  const retainedIndex = playlist.findIndex(track => track.id === activeId);
  if (retainedIndex >= 0) {
    // The row can move when the queue changes. The media element stays untouched.
    finishingTrack = null;
    currentIndex = retainedIndex;
    saveIndex(currentIndex);
    renderPlaylist();
    updatePanelDesc();
    return;
  }

  if (activeTrack && activeId !== RETIRED_BGM_TRACK_ID &&
      (wasPlaying || hasPendingResume || savedForUser?.finishing)) {
    // Finish a song that was removed from the queue without putting it back in the queue.
    finishingTrack = activeTrack;
    currentIndex = -1;
    renderPlaylist();
    updatePanelDesc();
    if (currentTrackId) savePlaybackState();
    return;
  }

  finishingTrack = null;
  const preferredIndex = getPreferredIndex();
  currentIndex =
    preferredIndex >= 0 && preferredIndex < playlist.length
      ? preferredIndex
      : 0;

  if (activeId || !playlist.length) stopAndResetPlayback();
  if (playlist.length) saveIndex(currentIndex);
  renderPlaylist();
  updatePanelDesc();

  if (autoPlay && wasPlaying && playlist.length) await playTrack(currentIndex);
}

function restoreBackgroundPausedPosition(savedState) {
  if (!savedState || savedState.userId !== authenticatedUserId) return;
  const index = findPlaybackIndex(savedState.trackId);
  if (index === null) {
    if (savedState.trackId === RETIRED_BGM_TRACK_ID) clearSavedPlaybackState();
    return;
  }
  backgroundPaused = !isBgmPlaybackForeground();
  currentIndex = index;
  currentTrackId = savedState.trackId;
  releasedTrackPosition = { ...savedState, index };
  if (savedState.duration > 0) trackDurations.set(currentTrackId, savedState.duration);
  if (index >= 0) saveIndex(index);
  releaseBgmAudio({ clearSession: false });
  savePlaybackState();
  renderPlaylist();
  updatePanelDesc();
  resumeBgmOnForeground();
}

async function resumeAfterNavigation() {
  const savedState = navigationResumeState;
  if (!savedState) {
    const pausedState = getTabPlaybackState({ includeBackgroundPaused: true });
    if (pausedState?.pausedByBackground) await restoreBackgroundPausedPosition(pausedState);
    return;
  }
  if (!isBgmPlaybackForeground() || backgroundPaused) return;

  const index = findPlaybackIndex(savedState.trackId);
  if (index === null) {
    clearSavedPlaybackState();
    return;
  }

  finishNavigationResumeCheck();
  currentIndex = index;
  if (index >= 0) saveIndex(currentIndex);
  const track = getCurrentTrack();
  const player = ensureAudio();

  try {
    setTrackSource(track, { waitForMetadata: false });
    if (savedState.currentTime > 0) {
      await waitForSeekable(player);
      if (navigationResumeState !== savedState || getCurrentTrack()?.id !== track.id) return;
      setPlaybackPosition(player, savedState.currentTime);
    }
    await tryPlayCurrentTrack({ resumeNavigation: true });
  } catch (error) {
    if (navigationResumeState !== savedState) return;
    clearSavedPlaybackState();
    console.warn('[bgm] failed to prepare navigation resume:', error);
  }
}

async function tryPlayCurrentTrack({ resumeNavigation = false, userInitiated = false } = {}) {
  if (!isBgmPlaybackForeground() || (backgroundPaused && !userInitiated)) return;
  if (userInitiated) {
    cancelForegroundResume();
    backgroundPaused = false;
  }
  const request = ++playbackRequest;
  const player = ensureAudio();
  const track = getCurrentTrack();

  if (!track) {
    isPlaybackPending = false;
    isPlaying = false;
    playBlocked = false;
    clearSavedPlaybackState();
    updatePanelDesc();
    renderPlaylist();
    return;
  }

  const released = releasedTrackPosition?.trackId === track.id ? releasedTrackPosition : null;
  const resumeNotice = resumeNavigation || Boolean(released?.resumeOnForeground &&
    (userInitiated || getReloadResumeNotice()));
  if (!resumeNavigation) clearNavigationResumeState({ keepNotice: resumeNotice });
  isPlaybackPending = true;
  playBlocked = false;
  notifyPersonalBgmPlay(resumeNavigation ? 'restore' : 'play');

  try {
    setTrackSource(track, { waitForMetadata: false });
    // Setting currentTime before metadata is available stores the default playback
    // start position, without losing the user's activation by awaiting a load.
    if (released) setPlaybackPosition(player, released.currentTime);
    configureBgmPlaybackSession(window);
    await player.play();
    if (request !== playbackRequest || !isBgmPlaybackForeground() || backgroundPaused) {
      // A play promise may finish after iOS has already sent the app to the background.
      if (!player.src || !isBgmPlaybackForeground() || backgroundPaused) {
        releaseBgmAudio({ clearSession: !isBgmPlaybackForeground() });
      }
      return false;
    }
    isPlaying = true;
    releasedTrackPosition = null;
    clearNavigationResumeState();
  } catch (error) {
    if (request !== playbackRequest) return;
    isPlaying = false;
    playBlocked = error?.name === 'NotAllowedError';
    if (resumeNotice && playBlocked) showReloadResumeNotice();
    else clearNavigationResumeState();
    if (!playBlocked) console.warn('[bgm] play failed:', error);
  }

  isPlaybackPending = false;
  savePlaybackState();
  updatePanelDesc();
  renderPlaylist();
  return isPlaying;
}

async function playTrack(index = 0, options = {}) {
  const resumeFinishingTrack = index === -1 && finishingTrack;
  if (!playlist.length && !resumeFinishingTrack) return;

  const { startTime = 0, autoPlay = true, userInitiated = false, isPlaybackCurrent = () => true } = options;
  const request = playbackRequest;
  const canContinue = () => isPlaybackCurrent() && request === playbackRequest &&
    isBgmPlaybackForeground() && (!backgroundPaused || userInitiated);
  if (!canContinue()) return;

  const safeIndex = resumeFinishingTrack ? -1 :
    index >= 0 && index < playlist.length ? index : Math.max(0, currentIndex);

  cancelForegroundResume();
  releasedTrackPosition = null;
  if (!resumeFinishingTrack) finishingTrack = null;
  currentIndex = safeIndex;
  if (safeIndex >= 0) saveIndex(currentIndex);

  const track = getCurrentTrack();
  const player = ensureAudio();

  if (startTime > 0) await setTrackSource(track);
  else setTrackSource(track, { waitForMetadata: false });
  if (!canContinue()) return;

  try {
    setPlaybackPosition(player, startTime);
  } catch (error) {
    console.warn('[bgm] failed to set currentTime:', error);
  }

  if (!autoPlay) {
    pauseTrack();
    return;
  }

  await tryPlayCurrentTrack({ userInitiated });
}

function pauseTrack({ preserveExternalSession = false } = {}) {
  cancelForegroundResume();
  if (!preserveExternalSession && !backgroundPaused && !storePreviewResumeState?.shouldResume && releasedTrackPosition) {
    releasedTrackPosition.resumeOnForeground = false;
  }
  playbackRequest += 1;
  recentlyInterruptedBgm = null;
  if (!preserveExternalSession) externalPlaybackSession = null;
  isPlaybackPending = false;
  clearNavigationResumeState();
  playBlocked = false;
  isPlaying = false;
  audio?.pause();
  savePlaybackState();
  updatePanelDesc();
  renderPlaylist();
}

async function handleTrackAction(index) {
  if (index === currentIndex) {
    if (isPlaying) pauseTrack();
    else await tryPlayCurrentTrack({ userInitiated: true });
    return;
  }
  await playTrack(index, { startTime: 0, autoPlay: true, userInitiated: true });
}

function notifyPersonalBgmPlay(reason = 'play') {
  storePreviewResumeState = null;
  storePreviewRestorePending = null;
  recentlyInterruptedBgm = null;
  externalPlaybackSession = null;

  window.dispatchEvent(
    new CustomEvent(PERSONAL_BGM_PLAY_EVENT, {
      detail: {
        state: 'request',
        reason: String(reason || 'play'),
        trackId: getCurrentTrack()?.id || '',
      },
    }),
  );
}

export function getBgmPlaybackState() {
  const player = audio;
  const track = getCurrentTrack();

  return {
    isPlaying: Boolean(isPlaying && player && !player.paused && !player.ended),
    isStarting: Boolean(isPlaybackPending || navigationResumeState ||
      (foregroundResumeTimer !== null && isBgmPlaybackForeground())),
    isSuspendedForExternalAudio: Boolean(externalPlaybackSession),
    trackId: String(navigationResumeState?.trackId || releasedTrackPosition?.trackId || track?.id || currentTrackId || '').trim(),
    currentTime:
      navigationResumeState?.currentTime ?? releasedTrackPosition?.currentTime ??
      (player && Number.isFinite(player.currentTime) ? player.currentTime : 0),
  };
}

export function pauseBgmForExternalAudio(source = 'external-audio', { resumeInterrupted = false } = {}) {
  const normalizedSource = String(source || 'external-audio').trim();

  if (
    externalPlaybackSession &&
    externalPlaybackSession.source === normalizedSource
  ) {
    return {
      id: externalPlaybackSession.id,
      source: externalPlaybackSession.source,
    };
  }

  const player = audio;
  const track = getCurrentTrack();
  const interruption = recentlyInterruptedBgm;
  const recoverInterruption = resumeInterrupted && interruption &&
    interruption.request === playbackRequest && interruption.trackId === track?.id &&
    Date.now() - interruption.pausedAt <= MEDIA_INTERRUPTION_GRACE_MS;
  const savedState = navigationResumeState || (releasedTrackPosition?.resumeOnForeground ? releasedTrackPosition : null) ||
    (recoverInterruption ? interruption : null);
  recentlyInterruptedBgm = null;
  const isActuallyPlaying = Boolean(
    isPlaybackPending || (isPlaying && player && !player.ended && (!player.paused || resumeInterrupted)),
  );

  externalPlaybackSessionSequence += 1;
  externalPlaybackSession = {
    id: externalPlaybackSessionSequence,
    source: normalizedSource,
    userId: authenticatedUserId || savedState?.userId || '',
    shouldResume: isActuallyPlaying || Boolean(savedState),
    trackId: String(savedState?.trackId || track?.id || '').trim(),
    index: savedState?.index ?? currentIndex,
    currentTime:
      savedState?.currentTime ??
      (player && Number.isFinite(player.currentTime) ? player.currentTime : 0),
  };

  if (isActuallyPlaying) {
    pauseTrack({ preserveExternalSession: true });
  } else {
    clearNavigationResumeState();
    playBlocked = false;
    savePlaybackState();
  }

  return {
    id: externalPlaybackSession.id,
    source: externalPlaybackSession.source,
  };
}

export async function restoreBgmAfterExternalAudio(
  handle,
  { resume = true, canResume = () => true, resumeCurrentTrack = false } = {},
) {
  const handleId = Number(handle?.id);
  if (!externalPlaybackSession || externalPlaybackSession.id !== handleId) {
    return false;
  }

  const resumeState = externalPlaybackSession;
  if (resume && resumeState.shouldResume && resumeCurrentTrack && hasAuthenticatedUser() &&
      resumeState.userId === authenticatedUserId && resumeState.trackId === getCurrentTrack()?.id && canResume()) {
    // Keep the playhead even if the sound stops before the app's background event arrives.
    releasedTrackPosition = {
      trackId: resumeState.trackId,
      index: currentIndex,
      currentTime: resumeState.currentTime,
      duration: trackDurations.get(resumeState.trackId) || 0,
      resumeOnForeground: true,
    };
    externalPlaybackSession = null;
    savePlaybackState();
    if (!isBgmPlaybackForeground() || backgroundPaused) return false;

    // This track already belongs to the current account and needs no playlist refresh.
    const restored = await tryPlayCurrentTrack();
    if (!restored) resumeBgmOnForeground();
    return restored;
  }

  if (!resume || !resumeState.shouldResume || !isBgmPlaybackForeground() || backgroundPaused) {
    externalPlaybackSession = null;
    savePlaybackState();
    return false;
  }

  if (releasedTrackPosition?.trackId === resumeState.trackId &&
      releasedTrackPosition.resumeOnForeground && resumeState.userId === authenticatedUserId &&
      getCurrentTrack()?.id === resumeState.trackId && canResume()) {
    externalPlaybackSession = null;
    return await tryPlayCurrentTrack();
  }

  const request = playbackRequest;
  const isPlaybackCurrent = () => externalPlaybackSession === resumeState &&
    playbackRequest === request && isBgmPlaybackForeground() && !backgroundPaused && canResume();
  const discardResumeState = () => {
    externalPlaybackSession = null;
    savePlaybackState();
  };

  try {
    // The previously authorized BGM is still loaded in the same authenticated tab.
    // Do not delay video-end playback on an unrelated session refresh.
    const canReuseLoadedTrack = resumeState.source === POST_VIDEO_SOURCE &&
      hasAuthenticatedUser() && resumeState.userId === authenticatedUserId &&
      resumeState.trackId === currentTrackId && audio?.src;
    const user = canReuseLoadedTrack ? { id: authenticatedUserId } : await getSessionUser();
    if (!isPlaybackCurrent()) return false;
    if (!user || (resumeState.userId && user.id !== resumeState.userId)) {
      discardResumeState();
      return false;
    }

    if (!getCurrentTrack()) {
      await syncPlaylistWithSelection({ autoPlay: false });
      if (!isPlaybackCurrent()) return false;
    }

    const nextIndex = resumeState.trackId
      ? findPlaybackIndex(resumeState.trackId)
      : resumeState.index;
    if (nextIndex === null || !getTrackAtPlaybackIndex(nextIndex)) {
      discardResumeState();
      return false;
    }

    await playTrack(nextIndex, {
      startTime: Math.max(0, Number(resumeState.currentTime) || 0),
      autoPlay: true,
      isPlaybackCurrent,
    });

    return Boolean(isPlaying && audio && !audio.paused);
  } catch (error) {
    if (isPlaybackCurrent()) discardResumeState();
    throw error;
  }
}

function getPlayingPostVideos() {
  return Array.from(document.querySelectorAll(POST_VIDEO_SELECTOR))
    .filter((video) => !video.paused && !video.ended && !video.error);
}

function hasForegroundPostVideo() {
  return getPlayingPostVideos().length > 0 ||
    Array.from(document.querySelectorAll(POST_VIDEO_SELECTOR))
      .some((video) => video.dataset?.postVideoResumeOnForeground === 'true');
}

function cancelPostVideoResume() {
  postVideoResumeGeneration += 1;
  if (postVideoResumeTimer !== null) {
    window.clearTimeout(postVideoResumeTimer);
    postVideoResumeTimer = null;
  }
}

function queuePostVideoResume() {
  if (!postVideoResumeHandle || !isBgmPlaybackForeground() || backgroundPaused) return;
  cancelPostVideoResume();
  const generation = postVideoResumeGeneration;
  // A second video can start immediately after the first one's pause event.
  postVideoResumeTimer = window.setTimeout(async () => {
    postVideoResumeTimer = null;
    const handle = postVideoResumeHandle;
    const canResume = () => generation === postVideoResumeGeneration &&
      handle === postVideoResumeHandle && isBgmPlaybackForeground() && !backgroundPaused && !hasForegroundPostVideo();
    if (!handle || !canResume()) return;

    try {
      await restoreBgmAfterExternalAudio(handle, { canResume });
    } catch (error) {
      console.warn('[bgm] video playback restore failed:', error);
    } finally {
      if (canResume()) postVideoResumeHandle = null;
    }
  }, VIDEO_RESUME_DELAY_MS);
}

function bindPostVideoWatcher() {
  if (postVideoWatcherBound) return;
  postVideoWatcherBound = true;

  const onVideoPlay = (event) => {
    const video = event.target;
    if (!video?.matches?.(POST_VIDEO_SELECTOR) || video.paused || video.ended) return;
    cancelPostVideoResume();
    if (!postVideoResumeHandle || externalPlaybackSession?.id !== postVideoResumeHandle.id) {
      postVideoResumeHandle = pauseBgmForExternalAudio(POST_VIDEO_SOURCE, { resumeInterrupted: true });
    }
  };
  const onVideoStop = (event) => {
    if (event.target?.matches?.(POST_VIDEO_SELECTOR)) queuePostVideoResume();
  };
  ['play', 'playing'].forEach((event) => document.addEventListener(event, onVideoPlay, true));
  ['pause', 'ended', 'error', 'emptied'].forEach((event) => document.addEventListener(event, onVideoStop, true));

  window.addEventListener(PERSONAL_BGM_PLAY_EVENT, (event) => {
    if (event.detail?.state !== 'request') return;
    cancelPostVideoResume();
    postVideoResumeHandle = null;
    getPlayingPostVideos().forEach((video) => video.pause());
  });
  window.addEventListener('mallin:post-video-background-resume-failed', queuePostVideoResume);
  window.addEventListener('mallin:before-pjax-swap', () => {
    if (!postVideoResumeHandle) return;
    getPlayingPostVideos().forEach((video) => video.pause());
    queuePostVideoResume();
  });
}

function getAdjacentTrackIndex(direction) {
  if (playlist.length < 2) return 0;
  if (finishingTrack) {
    if (direction < 0) return playlist.length - 1;
    return playbackMode === 'shuffle' ? Math.floor(Math.random() * playlist.length) : 0;
  }
  if (playbackMode !== 'shuffle') {
    return (currentIndex + direction + playlist.length) % playlist.length;
  }

  const currentId = getCurrentTrack()?.id;
  if (shuffleHistory[shuffleCursor] !== currentId) {
    shuffleHistory = [currentId];
    shuffleCursor = 0;
  }
  // Keep actual listening history so Previous reverses a random Next.
  const historyId = shuffleHistory[shuffleCursor + direction];
  const historyIndex = playlist.findIndex((track) => track.id === historyId);
  if (historyIndex >= 0) {
    shuffleCursor += direction;
    return historyIndex;
  }
  if (direction < 0) return currentIndex;

  const choices = playlist.map((_, index) => index).filter((index) => index !== currentIndex);
  const nextIndex = choices[Math.floor(Math.random() * choices.length)];
  shuffleHistory = shuffleHistory.slice(0, shuffleCursor + 1);
  shuffleHistory.push(playlist[nextIndex].id);
  shuffleCursor += 1;
  return nextIndex;
}

function togglePlaybackMode() {
  playbackMode = playbackMode === 'shuffle' ? 'sequential' : 'shuffle';
  shuffleHistory = [];
  shuffleCursor = -1;
  localStorage.setItem(BGM_MODE_STORAGE_KEY, playbackMode);
  updatePanelDesc();
}

async function playAdjacentTrack(direction, { userInitiated = true } = {}) {
  if (!isBgmPlaybackForeground() || (backgroundPaused && !userInitiated)) return;
  if (!playlist.length) {
    if (finishingTrack && !userInitiated) {
      stopAndResetPlayback();
      updatePanelDesc();
      renderPlaylist();
    }
    return;
  }
  const nextIndex = getAdjacentTrackIndex(direction);
  clearSavedPlaybackState();
  await playTrack(nextIndex, { startTime: 0, autoPlay: true, userInitiated });
}

async function playNextTrack(options) {
  await playAdjacentTrack(1, options);
}

function formatPlaybackTime(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function paintSeekControl(input, ratio, duration = 0) {
  const fraction = Math.min(1, Math.max(0, ratio));
  input.style.setProperty('--bgm-progress', `${fraction * 100}%`);
  input.parentElement?.style?.setProperty('--bgm-progress', `${fraction * 100}%`);
  const elapsed = formatPlaybackTime(fraction * duration);
  const total = duration > 0 ? formatPlaybackTime(duration) : '—:—';
  const text = duration > 0 ? `${elapsed} / ${total}` : '재생 시간 확인 중';
  input.setAttribute('aria-valuetext', text);
  input.title = text;
  if (input.id === 'bgmNowSeek') {
    $('bgmNowElapsed').textContent = elapsed;
    $('bgmNowDuration').textContent = total;
  } else {
    const time = input.parentElement?.querySelector('.bgm-item__time');
    if (time) time.textContent = duration > 0 ? text : total;
  }
}

function getSeekTrackIndex(input) {
  return input.id === 'bgmNowSeek' ? currentIndex : Number(input.dataset.bgmSeek);
}

function getTrackSeekState(track) {
  if (!track) return { duration: 0, position: 0, loaded: false };
  const loaded = track.id === currentTrackId && Boolean(audio?.src);
  const released = releasedTrackPosition?.trackId === track.id ? releasedTrackPosition : null;
  const duration = loaded && Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : released?.duration || trackDurations.get(track.id) || 0;
  const position = released?.currentTime ?? (loaded ? audio.currentTime : 0);
  return { duration, position, loaded };
}

function updateSeekControls() {
  const inputs = Array.from($('bgmList')?.querySelectorAll('[data-bgm-seek]') || []);
  const nowSeek = $('bgmNowSeek');
  if (nowSeek) inputs.push(nowSeek);
  inputs.forEach((input) => {
    // Never replace the thumb under a user's finger or keyboard focus.
    if (scrubbingSeek === input) return;
    const track = hasAuthenticatedUser() ? getTrackAtPlaybackIndex(getSeekTrackIndex(input)) : null;
    const { duration, position } = getTrackSeekState(track);
    if (input === nowSeek) input.disabled = !track || duration <= 0;
    const ratio = duration > 0 ? (Number(position) || 0) / duration : 0;
    input.value = String(Math.round(Math.min(1, Math.max(0, ratio)) * 1000));
    paintSeekControl(input, ratio, duration);
  });
}

function previewSeek(input) {
  const track = getTrackAtPlaybackIndex(getSeekTrackIndex(input));
  const ratio = Number(input.value) / 1000;
  const { duration, loaded } = getTrackSeekState(track);
  paintSeekControl(input, ratio, duration);
  if (releasedTrackPosition?.trackId === track?.id && duration > 0) {
    releasedTrackPosition.currentTime = ratio * duration;
    scheduleSavePlaybackState();
  } else if (loaded && duration > 0) {
    audio.currentTime = ratio * duration;
    scheduleSavePlaybackState();
  }
}

async function seekTrack(index, ratio) {
  const track = getTrackAtPlaybackIndex(index);
  if (!track) return;
  if (releasedTrackPosition?.trackId === track.id) {
    const duration = releasedTrackPosition.duration || trackDurations.get(track.id) || 0;
    if (duration > 0) {
      releasedTrackPosition.currentTime = Math.min(1, Math.max(0, ratio)) * duration;
      savePlaybackState();
      updateSeekControls();
    }
    return;
  }
  const player = ensureAudio();
  const alreadyLoaded = currentTrackId === track.id && Boolean(player.src);
  if (!alreadyLoaded) {
    if (index >= 0) finishingTrack = null;
    currentIndex = index;
    if (index >= 0) saveIndex(currentIndex);
    setTrackSource(track, { waitForMetadata: false });
    // Request playback inside the user's gesture, before awaiting metadata (iOS).
    void tryPlayCurrentTrack({ userInitiated: true });
  }
  try {
    await waitForSeekable(player);
    // A different track may have been selected while this file was loading.
    if (currentTrackId !== track.id || getCurrentTrack()?.id !== track.id) return;
    if (!Number.isFinite(player.duration) || player.duration <= 0) return;
    player.currentTime = Math.min(1, Math.max(0, ratio)) * player.duration;
    savePlaybackState();
    updateSeekControls();
  } catch (error) {
    console.warn('[bgm] seek failed:', error);
  }
}

async function togglePlayPause() {
  const player = ensureAudio();

  if (!getCurrentTrack()) return;

  if (isPlaying && !player.paused) {
    pauseTrack();
    return;
  }

  await tryPlayCurrentTrack({ userInitiated: true });
}

function applyPlaylistOrder() {
  const playingId = playlist[currentIndex]?.id;
  playlist = sortByItemOrder(playlist, getItemOrder(authenticatedUserId, 'bgm'));
  if (finishingTrack) {
    renderPlaylist();
    return;
  }
  currentIndex = Math.max(0, playlist.findIndex(track => track.id === playingId));
  // Only reorder the list; do not reload audio or reset playback time.
  saveIndex(currentIndex);
  renderPlaylist();
}

function positionBgmPanel() {
  const menu = $('bgmMenu');
  const panel = $('bgmPanel');
  if (!menu || !panel?.style) return;

  const rect = menu.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewportTop = viewport?.offsetTop || 0;
  const viewportLeft = viewport?.offsetLeft || 0;
  const viewportHeight = viewport?.height || window.innerHeight;
  const viewportWidth = viewport?.width || window.innerWidth;
  const bottomNavHeight = document.querySelector('.site-bottom-nav')?.getBoundingClientRect().height || 56;
  const margin = 12;
  const topLimit = viewportTop + margin;
  const bottom = viewportTop + viewportHeight - bottomNavHeight - margin;
  const playerHeight = Math.max(0, Math.min(680, bottom - topLimit));
  const top = Math.max(topLimit, Math.min(rect.bottom + 8, bottom - playerHeight));
  const width = Math.max(0, Math.min(420, viewportWidth - 2 * margin));
  const left = Math.max(viewportLeft + margin, Math.min(rect.left, viewportLeft + viewportWidth - width - margin));

  panel.style.setProperty('--bgm-panel-top', `${top}px`);
  panel.style.setProperty('--bgm-panel-left', `${left}px`);
  panel.style.setProperty('--bgm-panel-width', `${width}px`);
  panel.style.setProperty('--bgm-panel-available', `${Math.max(0, bottom - top)}px`);
}

function cancelQueueLoad() {
  if (queueLoad) window.clearTimeout(queueLoad.timer);
  queueLoad = null;
  const loading = $('bgmQueueLoading');
  if (loading) loading.hidden = true;
}

function prepareBgmQueue({ retry = false } = {}) {
  cancelQueueLoad();
  const queue = $('bgmQueueView');
  const loading = $('bgmQueueLoading');
  const covers = [...queue.querySelectorAll('.bgm-item__cover-image')];
  const pending = covers.filter(image => image.hidden ? retry : !image.dataset.decoded);
  if (!pending.length) {
    const wasHidden = queue.hidden;
    queue.hidden = false;
    revealCurrentTrack({ force: wasHidden });
    return;
  }

  queue.hidden = true;
  if (loading) loading.hidden = false;
  const job = { timer: null };
  queueLoad = job;
  const waiting = new Set(pending);
  function finish() {
    if (queueLoad !== job) return;
    cancelQueueLoad();
    // A missing or stalled image gets the green record label, never a broken image.
    for (const image of pending) {
      image.hidden = waiting.has(image);
      if (!image.hidden) image.dataset.decoded = 'true';
    }
    queue.hidden = false;
    revealCurrentTrack({ force: true });
  }
  job.timer = window.setTimeout(finish, 8000);
  const downloads = pending.map(async image => {
    if (!image.src || (image.complete && !image.naturalWidth)) image.src = image.dataset.cover;
    try {
      await image.decode();
    } catch {
      const fullCover = image.dataset.fullCover;
      if (queueLoad !== job || !fullCover || fullCover === image.dataset.cover) return;
      image.src = fullCover;
      await image.decode();
    }
    waiting.delete(image);
  });
  void Promise.allSettled(downloads).then(finish);
}

function showBgmQueue(showQueue, { moveFocus = false } = {}) {
  const playerView = $('bgmNowPlaying');
  const queueView = $('bgmQueueView');
  const queueBtn = $('bgmQueueBtn');
  const backBtn = $('bgmBackBtn');
  const title = $('bgmPanelTitle');
  if (!playerView || !queueView || !queueBtn || !backBtn || !title) return;

  playerView.hidden = showQueue;
  if (showQueue) prepareBgmQueue({ retry: true });
  else {
    cancelQueueLoad();
    queueView.hidden = true;
  }
  backBtn.hidden = !showQueue;
  const settingsLink = $('bgmSettingsLink');
  if (settingsLink) settingsLink.hidden = !showQueue;
  queueBtn.setAttribute('aria-expanded', String(showQueue));
  title.textContent = showQueue ? '재생 목록' : '배경음악';
  if (moveFocus) (showQueue ? backBtn : queueBtn).focus({ preventScroll: true });
}

function openPanel() {
  const btn = $('bgmBtn');
  const panel = $('bgmPanel');
  if (!btn || !panel) return;

  showBgmQueue(false);
  bgmPageScroll = { x: window.scrollX, y: window.scrollY };
  document.body.style.setProperty('--bgm-page-scroll-top', `${-bgmPageScroll.y}px`);
  document.documentElement.classList.add('bgm-modal-open');
  positionBgmPanel();
  panel.showModal();
  // CSS animates the dialog and its backdrop together on their first visible frame.
  setFloatingPanelExpanded(panel, btn, true, { animateOpening: false });
  panelOpen = true;
  $('bgmCloseBtn')?.focus({ preventScroll: true });
  const userId = authenticatedUserId;
  if (userId) loadItemOrder(userId, 'bgm').then(() => {
    if (authenticatedUserId === userId) {
      applyPlaylistOrder();
      revealCurrentTrack({ force: true });
    }
  });
}

function closePanel() {
  const btn = $('bgmBtn');
  const panel = $('bgmPanel');
  const restoreFocus = panelOpen && panel?.contains(document.activeElement);
  panelOpen = false;
  cancelQueueLoad();
  if (panel?.open) {
    setFloatingPanelExpanded(panel, btn, false, { offsetY: -42 });
    panel.close();
  }

  if (bgmPageScroll) {
    const { x, y } = bgmPageScroll;
    bgmPageScroll = null;
    document.documentElement.classList.remove('bgm-modal-open');
    document.body.style.removeProperty('--bgm-page-scroll-top');
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
  }
  if (restoreFocus) btn?.focus({ preventScroll: true });
}

function closeOnBgmBackdropClick(event) {
  const panel = event.currentTarget;
  if (event.target !== panel) return;
  const rect = panel.getBoundingClientRect();
  if (event.clientX >= rect.left && event.clientX <= rect.right
    && event.clientY >= rect.top && event.clientY <= rect.bottom) return;

  event.stopPropagation();
  closePanel();
}

function bindBgmSettingsQuickLink() {
  const link = document.querySelector('.bgm-panel__quick-link');
  if (!link || link.dataset.bgmSettingsBound === 'true') return;

  link.dataset.bgmSettingsBound = 'true';

  try {
    const url = new URL(
      link.getAttribute('href') || './inventory.html',
      window.location.href,
    );
    url.hash = 'bgm-inventory';
    link.href = url.href;
  } catch (error) {
    console.warn('[bgm] failed to normalize settings link:', error);
    link.setAttribute('href', './inventory.html#bgm-inventory');
  }

  link.addEventListener('click', () => {
    closePanel();
  });
}

function bindRetryOnUserGesture() {
  if (retryBinded) return;
  retryBinded = true;

  const retry = (event) => {
    if (!playBlocked || !isBgmPlaybackForeground() || backgroundPaused) return;
    if (!hasAuthenticatedUser() || externalPlaybackSession || storePreviewResumeState) return;
    // A focused button handles Enter and Space through its normal click event.
    if (event.type === 'keydown' && getReloadResumeNotice()) return;

    tryPlayCurrentTrack({
      resumeNavigation: Boolean(navigationResumeState),
      userInitiated: true,
    }).catch((error) => {
      console.error('[bgm] retry play failed:', error);
    });
  };

  ['click', 'keydown'].forEach((eventName) => {
    document.addEventListener(eventName, retry, { passive: true });
  });
}

function releaseBgmAudio({ clearSession = true } = {}) {
  if (audio?.src) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  } else {
    audio?.pause();
  }
  if (clearSession) releaseSiteMediaSession(window);
}

function cancelForegroundResume() {
  if (foregroundResumeTimer !== null) {
    window.clearTimeout(foregroundResumeTimer);
    foregroundResumeTimer = null;
  }
}

function resumeBgmOnForeground({ immediately = false, retry = false } = {}) {
  if (!isBgmPlaybackForeground()) return;
  backgroundPaused = false;

  // A preview or post video that was playing still owns its suspension of BGM.
  // Let it resume first and restore the BGM after that media finishes.
  if (externalPlaybackSession || storePreviewResumeState) {
    if (postVideoResumeHandle) queuePostVideoResume();
    return;
  }
  const position = releasedTrackPosition;
  if (!position?.resumeOnForeground || !hasAuthenticatedUser() ||
      !getCurrentTrack() || isPlaybackPending || isPlaying) return;
  const noticeOpen = Boolean(getReloadResumeNotice());
  if (!immediately && (foregroundResumeTimer !== null || noticeOpen)) return;

  const resume = async () => {
    foregroundResumeTimer = null;
    const canResume = () => isBgmPlaybackForeground() && !backgroundPaused && hasAuthenticatedUser() &&
      releasedTrackPosition === position && position.resumeOnForeground &&
      !externalPlaybackSession && !storePreviewResumeState && !hasForegroundPostVideo();
    if (!canResume() || isPlaybackPending || isPlaying) return;

    const started = await tryPlayCurrentTrack();
    if (started || !canResume()) return;

    // Retry once for WebKit versions that briefly block playback on foregrounding.
    if (!retry && !noticeOpen) {
      resumeBgmOnForeground({ retry: true });
    } else if (playBlocked) {
      showReloadResumeNotice();
    }
  };

  if (immediately) {
    cancelForegroundResume();
    void resume();
  } else {
    foregroundResumeTimer = window.setTimeout(resume, retry ? 250 : 60);
  }
}

function pauseBgmForBackground() {
  cancelForegroundResume();
  const pendingAuthState = !hasAuthenticatedUser() ? getTabPlaybackState({ includeBackgroundPaused: true }) : null;
  const track = getCurrentTrack();
  const suspended = externalPlaybackSession?.shouldResume ? externalPlaybackSession
    : storePreviewResumeState?.shouldResume ? storePreviewResumeState
      : storePreviewRestorePending?.shouldResume ? storePreviewRestorePending
        : navigationResumeState;
  const trackId = suspended?.trackId || track?.id;
  if (!releasedTrackPosition && trackId && (audio?.src || suspended)) {
    const duration = Number.isFinite(audio?.duration) && audio.duration > 0
      ? audio.duration : trackDurations.get(trackId) || 0;
    if (duration > 0) trackDurations.set(trackId, duration);
    const interruption = recentlyInterruptedBgm;
    const wasInterruptedBySystem = interruption?.trackId === trackId &&
      interruption.request === playbackRequest && Date.now() - interruption.pausedAt <= MEDIA_INTERRUPTION_GRACE_MS;
    releasedTrackPosition = {
      trackId,
      index: suspended?.index ?? currentIndex,
      currentTime: suspended?.currentTime ?? audio?.currentTime ?? 0,
      duration,
      resumeOnForeground: Boolean(suspended || wasInterruptedBySystem ||
        (isPlaying && audio && !audio.ended)),
    };
  }
  backgroundPaused = true;
  storePreviewRestorePending = null;
  cancelPostVideoResume();
  scrubbingSeek = null;
  pauseTrack({ preserveExternalSession: true });
  releaseBgmAudio();
  // A new document can go inactive before its account/playlist has loaded.
  // Keep the tab's saved position; restoration still requires the same user.
  if (pendingAuthState) {
    try {
      sessionStorage.setItem(BGM_STATE_STORAGE_KEY, JSON.stringify({
        ...pendingAuthState,
        wasPlaying: false,
        pausedByBackground: true,
        resumeOnForeground: !pendingAuthState.pausedByBackground || pendingAuthState.resumeOnForeground,
      }));
    } catch (error) {
      console.error('[bgm] failed to preserve playback during initialization:', error);
    }
  } else if (!hasAuthenticatedUser()) {
    clearSavedPlaybackState();
  }
}

function bindPageLifecycleSave() {
  if (lifecycleBinded) return;
  lifecycleBinded = true;

  window.addEventListener('mallin:bgm-document-navigation', () => {
    continuingSiteNavigation = true;
    savePlaybackState();
  });
  window.addEventListener('beforeunload', () => {
    documentUnloading = true;
    savePlaybackState();
  });
  window.addEventListener('pagehide', (event) => {
    closePanel();
    // A BFCache page may remain alive after leaving the website. Do not keep its media playing.
    if (continuingSiteNavigation || (documentUnloading && !event.persisted)) {
      savePlaybackState();
      releasedForNavigation = true;
      isPlaying = false;
      releaseBgmAudio();
    } else pauseBgmForBackground();
  });
  window.addEventListener('pageshow', (event) => {
    const returnedFromNavigation = releasedForNavigation && event.persisted;
    releasedForNavigation = false;
    documentUnloading = false;
    continuingSiteNavigation = false;
    if (returnedFromNavigation && isBgmPlaybackForeground()) {
      navigationResumeState = getTabPlaybackState();
      backgroundPaused = false;
      void resumeAfterNavigation();
    } else resumeBgmOnForeground();
  });
  window.addEventListener('mallin:app-backgrounded', () => {
    window.__MALLINOI_SITE_BACKGROUND__ = true;
    pauseBgmForBackground();
  });
  window.addEventListener('mallin:app-foregrounded', () => {
    window.__MALLINOI_SITE_BACKGROUND__ = false;
    documentUnloading = false;
    continuingSiteNavigation = false;
    // The native event arrives after the WebView is ready to play media again.
    resumeBgmOnForeground({ immediately: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // An explicit in-site reload may carry its playing position into the replacement document.
      // The iOS app signals actual backgrounding separately from system overlays.
      if (continuingSiteNavigation || documentUnloading || window.__MALLINOI_SITE_NATIVE_MEDIA_LIFECYCLE__) {
        savePlaybackState();
      } else pauseBgmForBackground();
    } else {
      documentUnloading = false;
      continuingSiteNavigation = false;
      resumeBgmOnForeground();
    }
  });
  if (!isBgmPlaybackForeground()) pauseBgmForBackground();
}

function bindSelectionWatcher() {
  if (selectionWatcherBinded) return;
  selectionWatcherBinded = true;
  window.addEventListener('mallin:item-order-changed', event => {
    if (event.detail?.userId !== authenticatedUserId || event.detail?.type !== 'bgm') return;
    applyPlaylistOrder();
  });


  window.addEventListener('bgm-selection-changed', async () => {
    await syncPlaylistWithSelection({ autoPlay: true });
  });
}

function bindStorePreviewWatcher() {
  if (storePreviewWatcherBinded) return;
  storePreviewWatcherBinded = true;

  window.addEventListener(STORE_BGM_PREVIEW_EVENT, async (event) => {
    const state = String(event?.detail?.state || '').trim();
    const player = ensureAudio();

    if (state === 'start') {
      if (storePreviewResumeState || !isBgmPlaybackForeground() || backgroundPaused) return;

      const track = getCurrentTrack();
      const pending = storePreviewRestorePending;
      storePreviewRestorePending = null;
      const shouldResume = Boolean(pending?.shouldResume || (track && isPlaying && !player.paused));

      storePreviewResumeState = pending || {
        shouldResume,
        trackId: track?.id || '',
        index: currentIndex,
        currentTime:
          Number.isFinite(player.currentTime) && player.currentTime > 0
            ? player.currentTime
            : 0,
      };

      if (shouldResume) {
        pauseTrack();

        try {
          if (storePreviewResumeState.currentTime > 0) {
            player.currentTime = storePreviewResumeState.currentTime;
          }
        } catch (error) {
          console.warn(
            '[bgm] failed to keep currentTime on preview start:',
            error,
          );
        }

        savePlaybackState();
      }

      return;
    }

    if (state === 'stop') {
      const resumeState = storePreviewResumeState;
      storePreviewResumeState = null;

      if (!resumeState?.shouldResume || !isBgmPlaybackForeground() || backgroundPaused) return;
      if (releasedTrackPosition?.trackId === resumeState.trackId && releasedTrackPosition.resumeOnForeground) {
        resumeBgmOnForeground();
        return;
      }
      const request = playbackRequest;
      storePreviewRestorePending = resumeState;
      const canResume = () => storePreviewRestorePending === resumeState &&
        request === playbackRequest && isBgmPlaybackForeground() && !backgroundPaused;
      const user = await getSessionUser();
      if (!user || !canResume()) {
        if (storePreviewRestorePending === resumeState) storePreviewRestorePending = null;
        return;
      }

      if (!getCurrentTrack()) {
        await syncPlaylistWithSelection({ autoPlay: false });
        if (!canResume()) return;
      }

      try {
        const nextIndex = resumeState.trackId ? findPlaybackIndex(resumeState.trackId) : currentIndex;
        if (nextIndex === null || !getTrackAtPlaybackIndex(nextIndex)) return;
        await playTrack(nextIndex, {
          startTime: Math.max(0, Number(resumeState.currentTime) || 0),
          autoPlay: true,
          isPlaybackCurrent: canResume,
        });
      } finally {
        if (storePreviewRestorePending === resumeState) storePreviewRestorePending = null;
      }
    }
  });
}

async function setupBgmPlayer() {
  const menu = $('bgmMenu');
  const btn = $('bgmBtn');
  const panel = $('bgmPanel');
  const list = $('bgmList');
  const toggleBtn = $('bgmPlayToggleBtn');

  if (!menu || !btn || !panel || !list || !toggleBtn) return;

  // Inject SVG only after the header partial is fetched: Live Server otherwise
  // injects its reload script at every </svg> and truncates the response body.
  for (const [id, icon] of [['bgmModeBtn', playbackMode], ['bgmPreviousBtn', 'previous'], ['bgmPlayToggleBtn', 'play'], ['bgmNextBtn', 'next'], ['bgmQueueBtn', 'queue'], ['bgmMiniPlayToggleBtn', 'play'], ['bgmMiniNextBtn', 'next']]) {
    const control = $(id);
    if (control) control.innerHTML = renderPlaybackIcon(icon);
  }

  const queueBtn = $('bgmQueueBtn');
  const backBtn = $('bgmBackBtn');
  const closeBtn = $('bgmCloseBtn');
  if (queueBtn) queueBtn.onclick = () => showBgmQueue(true, { moveFocus: true });
  if (backBtn) backBtn.onclick = () => showBgmQueue(false, { moveFocus: true });
  if (closeBtn) closeBtn.onclick = closePanel;
  panel.onclick = closeOnBgmBackdropClick;
  panel.oncancel = (event) => {
    event.preventDefault();
    closePanel();
  };

  bindBgmSettingsQuickLink();

  bindRetryOnUserGesture();
  bindPageLifecycleSave();
  bindPanelGlobalEvents();
  bindAuthWatcher();
  bindSelectionWatcher();
  bindStorePreviewWatcher();
  bindPostVideoWatcher();

  const user = await getSessionUser();
  setAuthenticatedUser(user);

  if (!user) {
    setAuthenticatedUser(null);
    stopAndResetPlayback();
    closePanel();
    renderLoginRequiredState();

    btn.onclick = (event) => {
      event.preventDefault();
      moveToLoginForBgm();
    };

    toggleBtn.onclick = (event) => {
      event.preventDefault();
      moveToLoginForBgm();
    };

    list.onclick = (event) => {
      event.preventDefault();
      moveToLoginForBgm();
    };

    return;
  }

  btn.onclick = () => {
    if (!hasAuthenticatedUser()) {
      moveToLoginForBgm();
    } else if (panel.hidden) {
      openPanel();
    } else {
      closePanel();
    }
  };

  toggleBtn.onclick = togglePlayPause;
  const miniToggle = $('bgmMiniPlayToggleBtn');
  if (miniToggle) miniToggle.onclick = togglePlayPause;
  const modeButton = $('bgmModeBtn');
  if (modeButton) modeButton.onclick = togglePlaybackMode;
  const previousButton = $('bgmPreviousBtn');
  if (previousButton) previousButton.onclick = () => playAdjacentTrack(-1);
  const nextButton = $('bgmNextBtn');
  if (nextButton) nextButton.onclick = playNextTrack;
  const miniNext = $('bgmMiniNextBtn');
  if (miniNext) miniNext.onclick = playNextTrack;

  try {
    await hydrateBgmPreferencesFromRemote(user.id);
  } catch (error) {
    console.error('[bgm] hydrate remote preferences failed:', error);
  }

  await syncPlaylistWithSelection({ autoPlay: false });

  panel.onpointerdown = (event) => {
    scrubbingSeek = event.target.closest('[data-bgm-seek]');
  };
  const releaseSeek = () => { scrubbingSeek = null; };
  panel.onpointerup = releaseSeek;
  panel.onpointercancel = releaseSeek;
  panel.onkeydown = (event) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
      scrubbingSeek = event.target.closest('[data-bgm-seek]');
    }
  };
  panel.onkeyup = releaseSeek;
  panel.oninput = (event) => {
    const input = event.target.closest('[data-bgm-seek]');
    if (input) previewSeek(input);
  };
  panel.onchange = async (event) => {
    const input = event.target.closest('[data-bgm-seek]');
    if (input) await seekTrack(getSeekTrackIndex(input), Number(input.value) / 1000);
  };
  panel.onfocusout = () => {
    releaseSeek();
    updateSeekControls();
  };

  list.onclick = async (event) => {
    const actionBtn = event.target.closest('[data-bgm-index]') ||
      event.target.closest('.bgm-item__title, .bgm-item__cover')
        ?.closest('.bgm-item')?.querySelector('[data-bgm-index]');
    if (!actionBtn) return;

    const index = Number(actionBtn.dataset.bgmIndex || 0);
    await handleTrackAction(index);
  };

  // Install row handlers even if no songs have been equipped yet. PJAX
  // inventory changes can populate this persistent playlist later.
  if (!getCurrentTrack()) {
    updatePanelDesc();
    renderPlaylist();
    return;
  }

  renderPlaylist();
  updatePanelDesc();

  if (!navigationResumeState && getTabPlaybackState({ includeBackgroundPaused: true })?.pausedByBackground) {
    void resumeAfterNavigation();
  } else {
    await resumeAfterNavigation();
  }
}

export async function initBgmPlayer() {
  try {
    await setupBgmPlayer();
  } finally {
    if (resolveNavigationResumeCheck) clearNavigationResumeState();
  }
}
