import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import { setFloatingPanelExpanded } from '../assets/js/modules/floating-panel-motion.js';
import { configureBgmPlaybackSession, isBgmPlaybackForeground, releaseSiteMediaSession } from '../assets/js/modules/bgm-audio-session.js';

const source = (await readFile(new URL('../assets/js/modules/bgm-player.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*?;\n/gm, '')
  .replace(/const \{ BGM_CATALOG \} = await import\([^;]+;/, 'const BGM_CATALOG = [];')
  .replace(/^export /gm, '');

const playbackKey = 'mallin_bgm_play_state_v3';

function harness({ session = {}, local = {}, playing = true, audioSession, mediaSession, videos = null, getSession = async () => ({ user: { id: 'test-user' } }), visibility = 'visible', nativeMediaLifecycle = false, logger = console } = {}) {
  const stored = new Map(Object.entries(session));
  const localStored = new Map(Object.entries(local));
  const storage = (values) => ({
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  });
  const handlers = {};
  const windowHandlers = {};
  const videoTimers = new Map();
  let timerId = 0;
  const pageClasses = new Set();
  const scrollRestorations = [];
  const pageStyles = new Map();
  const menu = { getBoundingClientRect: () => ({ left: 18, bottom: 220 }) };
  const panel = {
    open: true,
    hidden: false,
    style: { setProperty() {} },
    showModal() { this.open = true; },
    close() { this.open = false; },
    contains() { return false; },
    getBoundingClientRect: () => ({ left: 18, right: 358, top: 20, bottom: 620 }),
  };
  const list = { innerHTML: '', querySelectorAll: () => [] };
  const button = { setAttribute() {} };
  const player = Object.assign(new EventTarget(), { src: 'track-1.mp3', duration: 200, readyState: 1, currentTime: playing ? 37.5 : 0, paused: !playing, pause() { this.paused = true; }, removeAttribute(name) { if (name === 'src') this.src = ''; }, load() { if (!this.src) this.currentTime = 0; }, async play() { this.paused = false; } });
  const elements = {bgmMenu: menu, bgmPanel: panel, bgmBtn: button, bgmList: list};
  const context = {
    window: {
      __SITE_VERSION__: 'test', navigator: { audioSession, mediaSession },
      __MALLINOI_SITE_NATIVE_MEDIA_LIFECYCLE__: nativeMediaLifecycle,
      scrollX: 0, scrollY: 340, innerWidth: 375, innerHeight: 720,
      scrollTo: options => scrollRestorations.push(options),
      addEventListener: (type, fn) => { windowHandlers[type] = fn; },
      dispatchEvent: event => windowHandlers[event.type]?.(event),
      setTimeout: fn => { videoTimers.set(++timerId, fn); return timerId; },
      clearTimeout: id => videoTimers.delete(id),
    },
    setFloatingPanelExpanded,
    configureBgmPlaybackSession,
    releaseSiteMediaSession,
    isBgmPlaybackForeground: (windowRef, documentRef) => isBgmPlaybackForeground(windowRef ?? context.window, documentRef ?? context.document),
    document: {
      visibilityState: visibility,
      hidden: visibility === 'hidden',
      getElementById: id => elements[id],
      querySelectorAll: () => videos || [],
      querySelector: () => null,
      documentElement: { classList: { add: name => pageClasses.add(name), remove: name => pageClasses.delete(name) } },
      addEventListener: (type, fn) => { handlers[type] = fn; },
      createElement: () => ({
        setAttribute() {}, addEventListener() {},
        showModal() { this.open = true; },
        close() { this.open = false; },
        remove() { delete elements[this.id]; },
      }),
      body: {style: {setProperty: (key, value) => pageStyles.set(key, value), removeProperty: key => pageStyles.delete(key)}, appendChild: (element) => { elements[element.id] = element; }},
    },
    localStorage: storage(localStored),
    sessionStorage: storage(stored),
    console: logger, player, playing, setTimeout, clearTimeout, CustomEvent,
    Audio: function () { return player; }, getCurrentSession: getSession, enableVideoWatcher: Boolean(videos),
  };
  context.window.document = context.document;
  const api = vm.runInNewContext(source + `
    if (enableVideoWatcher) ensureAudio();
    else audio = player;
    playlist = [1,2,3].map(i => ({id: 'track-'+i, title: 'Track '+i, coverPath: '/cover-'+i+'.webp'}));
    currentIndex = 0;
    currentTrackId = 'track-1';
    isPlaying = playing;
    authenticatedUserId = 'test-user';
    panelOpen = true;
    const renderRows = renderPlaylist;
    revealCurrentTrack = () => {};
    renderPlaylist = () => {};
    updatePanelDesc = () => {};
    if (!enableVideoWatcher) notifyPersonalBgmPlay = () => {};
    scheduleRemotePreferenceSave = () => {};
    scheduleSavePlaybackState = () => {};
    setTrackSource = (track) => { currentTrackId = track.id; player.src = track.id+'.mp3'; };
    bindPanelGlobalEvents();
    bindPageLifecycleSave();
    bindStorePreviewWatcher();
    bindSelectionWatcher();
    if (enableVideoWatcher) bindPostVideoWatcher();
    ({pauseTrack, handleTrackAction, playAdjacentTrack, playNextTrack, togglePlaybackMode, seekTrack, previewSeek, renderRows,
      bindRetryOnUserGesture, resumeAfterNavigation, waitForBgmResumeCheck, setAuthenticatedUser,
      pauseBgmForExternalAudio, restoreBgmAfterExternalAudio,
      getPreferredIndex, syncPlaylistWithSelection,
      setCurrentTrackId: id => {currentTrackId=id;},
      setOwnedBgmList: (selectedTracks, ownedTracks = selectedTracks) => {
        loadOwnedBgmList = async () => ({ selectedTracks, ownedTracks });
      },
      setPlaylistLoader: load => { loadOwnedBgmList = load; },
      getQueue: () => playlist.map(track => track.id).join(','),
      openPanel, closePanel, closeOnBgmBackdropClick, showBgmQueue,
      getAdjacentTrackIndex, getBgmPlaybackState, updateMiniPlayer, syncNowPlaying, mode: () => playbackMode, setIndex: i => {currentIndex=i;currentTrackId=playlist[i].id;},
      reorder: () => { const id=getCurrentTrack().id; playlist.reverse(); currentIndex=playlist.findIndex(t=>t.id===id); }});
  `, context);
  const flushVideoResume = async () => {
    const callbacks = [...videoTimers.values()];
    videoTimers.clear();
    for (const callback of callbacks) await callback();
  };
  const setVisibility = state => {
    context.document.visibilityState = state;
    context.document.hidden = state === 'hidden';
    handlers.visibilitychange?.();
  };
  return {api, player, stored, localStored, elements, handlers, menu, panel, list, windowHandlers, flushVideoResume, setVisibility, pageClasses, pageStyles, scrollRestorations};
}

test('BGM queue waits for all covers and ignores completions after going back', async () => {
  const { api, elements, flushVideoResume } = harness();
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const covers = [first, second].map((job, id) => ({
    dataset: { cover: '/cover-' + id }, decode: () => job.promise,
  }));
  Object.assign(elements, {
    bgmNowPlaying: {}, bgmQueueLoading: {}, bgmPanelTitle: {}, bgmBackBtn: {},
    bgmQueueBtn: { setAttribute() {} },
    bgmQueueView: { hidden: true, querySelectorAll: () => covers },
  });
  api.showBgmQueue(true);
  assert.equal(elements.bgmQueueLoading.hidden, false);
  assert.equal(covers[1].src, '/cover-1');
  first.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.bgmQueueView.hidden, true);
  api.showBgmQueue(false);
  second.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.bgmQueueView.hidden, true);
  assert.equal(elements.bgmQueueLoading.hidden, true);
  assert.equal(elements.bgmNowPlaying.hidden, false);
  api.showBgmQueue(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.bgmQueueView.hidden, false);
  assert.equal(elements.bgmQueueLoading.hidden, true);
  assert.ok(covers.every(image => !image.hidden));
  covers.push({
    dataset: { cover: '/missing-thumbnail', fullCover: '/original-cover' },
    async decode() {
      if (this.src !== '/original-cover') throw Error('missing thumbnail');
    },
  });
  covers.push({ dataset: { cover: '/missing' }, decode: async () => { throw Error(); } });
  covers.push({ dataset: { cover: '/stalled' }, decode: () => new Promise(() => {}) });
  api.showBgmQueue(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(covers[2].src, '/original-cover');
  await flushVideoResume();
  assert.equal(elements.bgmQueueView.hidden, false);
  assert.deepEqual(covers.map(image => image.hidden), [false, false, false, true, true]);
});

test('pause preserves time and same-track play resumes', async () => {
  const {api, player} = harness();
  api.pauseTrack();
  assert.equal(player.currentTime, 37.5);
  assert.equal(player.paused, true);
  await api.handleTrackAction(0);
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('compact header transport reflects the current song, pause and next state', async () => {
  const { api, elements } = harness();
  elements.bgmMiniTrack = {};
  elements.bgmMiniPlayToggleBtn = { setAttribute() {} };
  elements.bgmMiniNextBtn = {};

  api.updateMiniPlayer();
  assert.equal(elements.bgmMiniTrack.textContent, 'Track 1');
  assert.equal(elements.bgmMiniPlayToggleBtn.title, '일시정지');
  assert.equal(elements.bgmMiniNextBtn.disabled, false);

  api.pauseTrack();
  api.updateMiniPlayer();
  assert.equal(elements.bgmMiniPlayToggleBtn.title, '재생');
  await api.playNextTrack();
  api.updateMiniPlayer();
  assert.equal(elements.bgmMiniTrack.textContent, 'Track 2');
  assert.equal(elements.bgmMiniPlayToggleBtn.title, '일시정지');

  api.setAuthenticatedUser(null);
  api.updateMiniPlayer();
  assert.equal(elements.bgmMiniPlayToggleBtn.disabled, true);
  assert.equal(elements.bgmMiniNextBtn.disabled, true);
  assert.equal(elements.bgmMiniTrack.textContent, '배경음악');
});

test('now-playing cover and seek follow the selected track even with the queue closed', async () => {
  const { api, player, elements } = harness();
  const coverAttributes = new Map();
  const seekAttributes = new Map();
  const seek = {
    id: 'bgmNowSeek',
    dataset: {},
    style: { setProperty() {} },
    setAttribute: (key, value) => seekAttributes.set(key, value),
  };
  elements.bgmNowTrack = {};
  elements.bgmNowCoverImage = {
    getAttribute: key => coverAttributes.get(key),
    setAttribute: (key, value) => coverAttributes.set(key, value),
    removeAttribute: key => coverAttributes.delete(key),
  };
  elements.bgmNowSeek = seek;
  elements.bgmNowElapsed = {};
  elements.bgmNowDuration = {};
  elements.bgmQueueView = { hidden: true };

  api.syncNowPlaying();
  assert.equal(elements.bgmNowTrack.textContent, 'Track 1');
  assert.equal(coverAttributes.get('src'), '/cover-1.webp');
  assert.equal(elements.bgmNowCoverImage.hidden, false);
  assert.equal(elements.bgmNowDuration.textContent, '3:20');
  assert.equal(seek.disabled, false);

  await api.playNextTrack();
  api.pauseTrack();
  api.syncNowPlaying();
  assert.equal(elements.bgmNowTrack.textContent, 'Track 2');
  assert.equal(coverAttributes.get('src'), '/cover-2.webp');
  seek.value = '500';
  api.previewSeek(seek);
  assert.equal(player.currentTime, 100);
  assert.equal(seekAttributes.get('aria-valuetext'), '1:40 / 3:20');
  assert.equal(elements.bgmNowElapsed.textContent, '1:40');
  assert.equal(player.paused, true);

  api.setAuthenticatedUser(null);
  api.syncNowPlaying();
  assert.equal(elements.bgmNowTrack.textContent, '배경음악');
  assert.equal(elements.bgmNowCoverImage.hidden, true);
  assert.equal(coverAttributes.has('src'), false);
  assert.equal(seek.disabled, true);
});

test('manual BGM playback switches a previously ambient WebKit session to media playback', async () => {
  const audioSession = { type: 'ambient' };
  const { api, player } = harness({ audioSession });
  api.pauseTrack();
  player.play = async () => {
    assert.equal(audioSession.type, 'playback');
    player.paused = false;
  };
  await api.handleTrackAction(0);
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);

  // A profile auto-play can change the same document's session again.
  audioSession.type = 'ambient';
  await api.playNextTrack();
  assert.equal(audioSession.type, 'playback');
});

test('BGM playback remains available if the browser does not expose a writable audio session', async () => {
  const audioSession = {
    get type() { return 'ambient'; },
    set type(value) { throw new Error('Audio session type unavailable'); },
  };
  const { api, player } = harness({ audioSession, playing: false });
  await api.handleTrackAction(0);
  assert.equal(player.paused, false);
  assert.equal(configureBgmPlaybackSession({ navigator: {} }), false);
});

test('the loaded song keeps its seek bar when paused and the bar follows track changes', async () => {
  const {api, player, list} = harness();
  const renderedSeekIndices = () => {
    api.renderRows();
    return Array.from(list.innerHTML.matchAll(/data-bgm-seek="(\d+)"/g), match => Number(match[1]));
  };
  assert.deepEqual(renderedSeekIndices(), [0]);
  api.pauseTrack();
  assert.deepEqual(renderedSeekIndices(), [0]);
  assert.equal(player.currentTime, 37.5);
  assert.match(list.innerHTML, /aria-label="Track 1 재생"/);
  await api.handleTrackAction(0);
  assert.deepEqual(renderedSeekIndices(), [0]);
  assert.equal(player.currentTime, 37.5);
  await api.playNextTrack();
  assert.deepEqual(renderedSeekIndices(), [1]);
  api.pauseTrack();
  player.src = '';
  assert.deepEqual(renderedSeekIndices(), []);
});

test('BGM modal locks the page, closes on its backdrop and restores the scroll position', () => {
  const { api, panel, pageClasses, pageStyles, scrollRestorations } = harness();
  api.closePanel();
  api.setAuthenticatedUser(null);
  api.openPanel();
  assert.equal(panel.open, true);
  assert.equal(panel.hidden, false);
  assert.equal(pageClasses.has('bgm-modal-open'), true);
  assert.equal(pageStyles.get('--bgm-page-scroll-top'), '-340px');

  const tap = { currentTarget: panel, clientX: 2, clientY: 400 };
  let stopped = false;
  tap.stopPropagation = () => { stopped = true; };
  api.closeOnBgmBackdropClick({ ...tap, target: {} });
  api.closeOnBgmBackdropClick({ ...tap, target: panel, clientX: 100 });
  assert.equal(panel.open, true);
  assert.equal(stopped, false);

  api.closeOnBgmBackdropClick({ ...tap, target: panel });
  assert.equal(stopped, true);
  assert.equal(panel.open, false);
  assert.equal(panel.hidden, true);
  assert.equal(pageClasses.has('bgm-modal-open'), false);
  assert.equal(pageStyles.has('--bgm-page-scroll-top'), false);
  assert.equal(scrollRestorations.length, 1);
  assert.equal(scrollRestorations[0].top, 340);
});

test('sequential next wraps last to first; previous wraps first to last', async () => {
  const {api, player} = harness();
  api.setIndex(2);
  await api.playNextTrack();
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  assert.equal(player.currentTime, 0);
  await api.playAdjacentTrack(-1);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-3');
});

test('random next excludes current; previous/next follow actual history even after reordering', async () => {
  const {api, localStored} = harness();
  api.togglePlaybackMode();
  assert.equal(api.mode(), 'shuffle');
  assert.equal(localStored.get('mallin_bgm_playback_mode_v1'), 'shuffle');
  await api.playNextTrack();
  const randomId = api.getBgmPlaybackState().trackId;
  assert.notEqual(randomId, 'track-1');
  api.reorder();
  await api.playAdjacentTrack(-1);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  await api.playNextTrack();
  assert.equal(api.getBgmPlaybackState().trackId, randomId);
  api.togglePlaybackMode();
  assert.equal(api.mode(), 'sequential');
});

test('seeking playing or paused track clamps position, persists and keeps pause state', async () => {
  const {api, player, stored} = harness();
  await api.seekTrack(0, 0.6);
  assert.equal(player.currentTime, 120);
  assert.equal(player.paused, false);
  api.pauseTrack();
  await api.seekTrack(0, 0.4);
  assert.equal(player.currentTime, 80);
  assert.equal(player.paused, true);
  assert.equal(JSON.parse(stored.get(playbackKey)).currentTime, 80);
  await api.seekTrack(0, -1);
  assert.equal(player.currentTime, 0);
  await api.seekTrack(0, 2);
  assert.equal(player.currentTime, 200);
});

test('seeking an inactive row plays that track at requested position, not the previous source', async () => {
  const {api, player} = harness();
  api.pauseTrack();
  await api.seekTrack(1, 0.75);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.src, 'track-2.mp3');
  assert.equal(player.currentTime, 150);
  assert.equal(player.paused, false);
});

test('per-track slider scrubs live without rerendering the row', () => {
  const {api, player} = harness();
  const props = {};
  const input = {dataset: {bgmSeek: '0'}, value: '250', style: {setProperty: (k,v) => props[k]=v}, setAttribute() {}};
  api.previewSeek(input);
  assert.equal(player.currentTime, 50);
  assert.equal(props['--bgm-progress'], '25%');
});

test('a superseded seek never changes the newer track after metadata arrives', async () => {
  const {api, player} = harness();
  player.readyState = 0;
  const events = {};
  player.addEventListener = (type, handler) => {events[type]=handler;};
  player.removeEventListener = () => {};
  const pending = api.seekTrack(1, 0.5);
  api.setIndex(2);
  events.loadedmetadata();
  await pending;
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-3');
});

test('a late play result cannot undo a newer user pause', async () => {
  const {api, player} = harness();
  let resolvePlay;
  player.play = () => new Promise(resolve => {resolvePlay=resolve;});
  const pending = api.handleTrackAction(1);
  assert.equal(api.getBgmPlaybackState().isStarting, true);
  api.pauseTrack();
  resolvePlay();
  await pending;
  assert.equal(api.getBgmPlaybackState().isStarting, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
});

function playbackSnapshot(overrides = {}) {
  return JSON.stringify({
    userId: 'test-user', trackId: 'track-2', index: 1,
    currentTime: 52.25, wasPlaying: true, ...overrides,
  });
}

test('document navigation resumes the exact same-tab song and position', async () => {
  const {api, player, stored} = harness({
    playing: false,
    session: {[playbackKey]: playbackSnapshot()},
    local: {[playbackKey]: playbackSnapshot({ trackId: 'track-3' })},
  });
  assert.equal(api.getBgmPlaybackState().isStarting, true);
  await api.resumeAfterNavigation();
  await api.waitForBgmResumeCheck();
  assert.equal(api.getBgmPlaybackState().isStarting, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(player.src, 'track-2.mp3');
  assert.equal(player.currentTime, 52.25);
  assert.equal(JSON.parse(stored.get(playbackKey)).userId, 'test-user');
});

test('another tab, a paused track, a different account and an unavailable track never autoplay', async () => {
  for (const storage of [
    {local: {[playbackKey]: playbackSnapshot()}},
    {session: {[playbackKey]: playbackSnapshot({ wasPlaying: false })}},
    {session: {[playbackKey]: playbackSnapshot({ userId: 'other-user' })}},
    {session: {[playbackKey]: playbackSnapshot({ trackId: 'missing' })}},
  ]) {
    const {api, player} = harness({playing: false, ...storage});
    api.setAuthenticatedUser({id: 'test-user'});
    await api.resumeAfterNavigation();
    await api.waitForBgmResumeCheck();
    assert.equal(api.getBgmPlaybackState().isStarting, false);
    assert.equal(player.paused, true);
    assert.equal(player.currentTime, 0);
  }
});

test('retired BGM playback and paused-position state cannot resume after a catalog refresh', async () => {
  const retiredId = 'mallin-oi-eggplant-01';
  const fresh = harness({
    playing: false,
    local: { mallin_bgm_selected_track_id_v1: retiredId, mallin_bgm_selected_v1: '2' },
    session: {[playbackKey]: playbackSnapshot({ trackId: retiredId })},
  });
  assert.equal(fresh.api.getPreferredIndex(), 0);
  await fresh.api.resumeAfterNavigation();
  await fresh.api.waitForBgmResumeCheck();
  assert.equal(fresh.player.paused, true);
  assert.equal(fresh.stored.has(playbackKey), false);

  const paused = harness({
    playing: false,
    session: {[playbackKey]: playbackSnapshot({ trackId: retiredId, wasPlaying: false, pausedByBackground: true, resumeOnForeground: true })},
  });
  await paused.api.resumeAfterNavigation();
  assert.equal(paused.player.paused, true);
  assert.equal(paused.stored.has(playbackKey), false);

  const active = harness();
  active.api.setCurrentTrackId(retiredId);
  active.player.src = retiredId + '.mp3';
  active.api.setOwnedBgmList([{ id: 'track-1', title: 'Track 1' }]);
  await active.api.syncPlaylistWithSelection({ autoPlay: false });
  assert.equal(active.player.paused, true);
  assert.equal(active.player.src, '');
  assert.equal(active.api.getBgmPlaybackState().trackId, 'track-1');
});

const testTrack = number => ({ id: `track-${number}`, title: `Track ${number}`, coverPath: '/cover.webp' });

test('playlist edits and BGM purchases leave the current media and playhead untouched', async () => {
  const {api, player, windowHandlers} = harness({
    local: { mallin_bgm_selected_track_id_v1: 'track-1' },
  });
  api.setIndex(1);
  player.src = 'track-2.mp3';
  const audioCalls = [];
  player.play = async () => { audioCalls.push('play'); };
  player.load = () => { audioCalls.push('load'); };
  player.pause = () => { audioCalls.push('pause'); };
  for (const songs of [[3, 1, 2, 4], [2, 4], [2, 4]]) {
    api.setOwnedBgmList(songs.map(testTrack));
    await windowHandlers['bgm-selection-changed']();
    assert.equal(api.getQueue(), songs.map(number => `track-${number}`).join(','));
    assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
    assert.equal(player.src, 'track-2.mp3');
    assert.equal(player.currentTime, 37.5);
    assert.equal(player.paused, false);
  }
  assert.deepEqual(audioCalls, []);
});

test('removing the playing song lets it finish without keeping it in the queue', async () => {
  const {api, player, stored, windowHandlers} = harness();
  api.setOwnedBgmList([testTrack(2), testTrack(3)], [1, 2, 3].map(testTrack));
  await windowHandlers['bgm-selection-changed']();
  assert.equal(api.getQueue(), 'track-2,track-3');
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  assert.equal(player.currentTime, 37.5);
  assert.equal(player.paused, false);
  assert.equal(JSON.parse(stored.get(playbackKey)).finishing, true);
  await api.playNextTrack({ userInitiated: false });
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.currentTime, 0);

  const last = harness();
  last.api.setOwnedBgmList([], [testTrack(1)]);
  await last.windowHandlers['bgm-selection-changed']();
  assert.equal(last.player.currentTime, 37.5);
  assert.equal(last.player.paused, false);
  await last.api.playNextTrack({ userInitiated: false });
  assert.equal(last.player.paused, true);
  assert.equal(last.player.src, '');
});

test('a paused track retains its position until deliberately removed', async () => {
  const {api, player, windowHandlers} = harness({playing: false});
  player.currentTime = 37.5;
  api.setOwnedBgmList([testTrack(2), testTrack(1)]);
  await windowHandlers['bgm-selection-changed']();
  assert.equal(player.currentTime, 37.5);
  assert.equal(player.paused, true);

  api.setOwnedBgmList([testTrack(2)], [testTrack(1), testTrack(2)]);
  await windowHandlers['bgm-selection-changed']();
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.src, '');
  assert.equal(player.paused, true);
});

test('late ownership results and purchase or equipment events outside BGM cannot rewind it', async () => {
  const {api, player, windowHandlers} = harness();
  const late = Promise.withResolvers();
  api.setPlaylistLoader(() => late.promise);
  const first = windowHandlers['bgm-selection-changed']();
  api.setOwnedBgmList([testTrack(1), testTrack(3)]);
  await windowHandlers['bgm-selection-changed']();
  late.resolve({ selectedTracks: [], ownedTracks: [] });
  await first;

  for (const event of ['pickle-balance-changed', 'mallinoi:equipment-changed']) {
    await windowHandlers[event]?.(new Event(event));
  }
  assert.equal(api.getQueue(), 'track-1,track-3');
  assert.equal(player.currentTime, 37.5);
  assert.equal(player.paused, false);
});

test('a manual track change wins over an inventory refresh already in flight', async () => {
  const {api, player, windowHandlers} = harness();
  const waiting = Promise.withResolvers();
  api.setPlaylistLoader(() => waiting.promise);
  const refresh = windowHandlers['bgm-selection-changed']();
  await api.handleTrackAction(1);
  player.currentTime = 13;
  const tracks = [testTrack(3), testTrack(2), testTrack(1)];
  waiting.resolve({ selectedTracks: tracks, ownedTracks: tracks });
  await refresh;
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.currentTime, 13);
  assert.equal(player.paused, false);
});

test('a finishing song resumes at its saved position on same-account navigation', async () => {
  const {api, player} = harness({
    playing: false,
    session: { [playbackKey]: playbackSnapshot({ trackId: 'track-1', index: -1, finishing: true }) },
  });
  api.setCurrentTrackId('');
  player.src = '';
  api.setOwnedBgmList([testTrack(2)], [testTrack(1), testTrack(2)]);
  await api.syncPlaylistWithSelection();
  await api.resumeAfterNavigation();
  assert.equal(api.getQueue(), 'track-2');
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  assert.equal(player.currentTime, 52.25);
  assert.equal(player.paused, false);
});

test('autoplay blocked on document navigation keeps the same song until a tap', async () => {
  const {api, player, stored, handlers, elements} = harness({
    playing: false,
    session: {[playbackKey]: playbackSnapshot()},
  });
  player.play = async () => { throw new DOMException('gesture required', 'NotAllowedError'); };
  await api.resumeAfterNavigation();
  await api.waitForBgmResumeCheck();
  assert.equal(api.getBgmPlaybackState().isStarting, true);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
  assert.ok(elements.bgmReloadResumeNotice);
  assert.equal(JSON.parse(stored.get(playbackKey)).currentTime, 52.25);

  player.play = async () => { player.paused = false; };
  api.bindRetryOnUserGesture();
  handlers.click(new Event('click'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(api.getBgmPlaybackState().isStarting, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(player.currentTime, 52.25);
  assert.equal(elements.bgmReloadResumeNotice, undefined);
});

test('rapid song changes ignore an interrupted old play request', async () => {
  const {api, player} = harness();
  let rejectPlay;
  player.play = () => new Promise((resolve,reject) => {rejectPlay=reject;});
  const oldRequest = api.handleTrackAction(1);
  player.play = async () => { player.paused = false; };
  await api.handleTrackAction(2);
  rejectPlay(new Error('source interrupted'));
  await oldRequest;
  assert.equal(api.getBgmPlaybackState().trackId, 'track-3');
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
});

test('current track is revealed in the list without extra space or repeated scrolling', () => {
  const fn = source.slice(source.indexOf('function revealCurrentTrack('), source.indexOf('function renderPlaylist()'));
  let callback;
  const styles = {};
  const list = {children: [{}, {getBoundingClientRect: () => ({top:320})}], lastElementChild: {offsetHeight:80}, clientHeight:400, clientTop:0, scrollTop:77, style:{setProperty:(key,value)=>styles[key]=value}, getBoundingClientRect:()=>({top:200})};
  const queueView = { hidden: true };
  const api=vm.runInNewContext(`let panelOpen=true,currentIndex=1,lastRevealedTrackId='',revealFrame=null;${fn};({revealCurrentTrack,close:()=>panelOpen=false})`, {
    $:id=>id==='bgmQueueView'?queueView:list, getCurrentTrack:()=>({id:'last-track'}), getComputedStyle:()=>({paddingTop:'8px'}),
    requestAnimationFrame:fn=>{callback=fn;return 1;},cancelAnimationFrame:()=>{},
  });
  api.revealCurrentTrack();
  assert.equal(callback,undefined);
  queueView.hidden=false;
  api.revealCurrentTrack();callback();
  assert.equal(list.scrollTop,189);
  assert.equal(Object.keys(styles).length,0);
  callback=null; api.revealCurrentTrack();
  assert.equal(callback,null);
  api.revealCurrentTrack({force:true});assert.equal(typeof callback,'function');
  queueView.hidden=true;callback();
  assert.equal(list.scrollTop,189);
  api.close();callback=null;api.revealCurrentTrack({force:true});assert.equal(callback,null);
});

test('header partial avoids Live Server SVG injection that truncates account and service menu links', async () => {
  const header = await readFile(new URL('../partials/header.html', import.meta.url),'utf8');
  assert.doesNotMatch(header, /<\/svg>/i, 'Live Server injects a script at each SVG close tag but counts its length only once');
  assert.match(header, /class="auth-links"/);
  assert.match(header, /class="service-menu__panel"/);
  assert.doesNotMatch(header, /class="site-nav"/);
});


function postVideo() {
  return {
    paused: true,
    ended: false,
    dataset: {},
    matches: selector => selector.includes('#postBody video'),
    pause() { this.paused = true; },
  };
}

function startVideo(video, handlers) {
  video.paused = false;
  video.ended = false;
  handlers.play({ target: video });
}

function finishVideo(video, handlers) {
  video.paused = true;
  video.ended = true;
  handlers.pause({ target: video });
  handlers.ended({ target: video });
}

test('게시물 영상이 끝나면 일시정지되었던 곡과 시간을 그대로 복구한다', async () => {
  const video = postVideo();
  const {api, player, handlers, stored, flushVideoResume} = harness({
    videos: [video],
    getSession: async () => { throw new Error('기존에 재생하던 음원에는 세션 재조회가 필요하지 않아'); },
  });
  let playCount = 0;
  player.play = async () => { playCount++; player.paused = false; };
  startVideo(video, handlers);
  assert.equal(player.paused, true);
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);
  assert.equal(JSON.parse(stored.get(playbackKey)).wasPlaying, true);
  finishVideo(video, handlers);
  await flushVideoResume();
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  assert.equal(player.currentTime, 37.5);
  assert.equal(playCount, 1);
});

test('iOS가 영상 play 이벤트보다 먼저 BGM을 자동으로 pause해도 곡과 시간을 기억한다', async () => {
  const video = postVideo();
  const {api, player, handlers, flushVideoResume} = harness({ videos: [video] });
  player.paused = true;
  player.dispatchEvent(new Event('pause'));
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
  startVideo(video, handlers);
  finishVideo(video, handlers);
  await flushVideoResume();
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-1');
  assert.equal(player.currentTime, 37.5);
});

test('사용자가 직접 정지했던 BGM은 영상이 끝나도 자동 재생하지 않는다', async () => {
  const video = postVideo();
  const {api, player, handlers, flushVideoResume} = harness({ videos: [video] });
  api.pauseTrack();
  player.dispatchEvent(new Event('pause'));
  startVideo(video, handlers);
  finishVideo(video, handlers);
  await flushVideoResume();
  assert.equal(player.paused, true);
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, false);
});

test('영상 간 전환 시 BGM은 마지막 영상이 끝난 뒤 한 번만 이어진다', async () => {
  const first = postVideo();
  const second = postVideo();
  const {api, player, handlers, flushVideoResume} = harness({ videos: [first, second] });
  startVideo(first, handlers);
  finishVideo(first, handlers);
  startVideo(second, handlers);
  await flushVideoResume();
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);
  finishVideo(second, handlers);
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('영상 중 사용자가 새로운 BGM을 선택하면 이전 자동 복귀를 취소한다', async () => {
  const video = postVideo();
  const {api, player, handlers, flushVideoResume} = harness({ videos: [video] });
  startVideo(video, handlers);
  await api.handleTrackAction(1);
  assert.equal(video.paused, true);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  finishVideo(video, handlers);
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.currentTime, 0);
});

test('재생 중인 게시물에서 페이지 이동하면 BGM을 이어서 재생한다', async () => {
  const video = postVideo();
  const {api, player, handlers, windowHandlers, flushVideoResume} = harness({ videos: [video] });
  startVideo(video, handlers);
  windowHandlers['mallin:before-pjax-swap']();
  assert.equal(video.paused, true);
  await flushVideoResume();
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(player.currentTime, 37.5);
});

test('복귀 중 새 영상이 시작되면 기존 중단 위치를 보존하고 새 영상 종료까지 기다린다', async () => {
  const first = postVideo();
  const second = postVideo();
  let resolveSession;
  let hold = true;
  const getSession = () => hold
    ? new Promise(resolve => { resolveSession = resolve; })
    : Promise.resolve({ user: { id: 'test-user' } });
  const {api, player, handlers, flushVideoResume} = harness({ videos: [first, second], getSession });
  startVideo(first, handlers);
  player.src = '';
  finishVideo(first, handlers);
  const restoring = flushVideoResume();
  startVideo(second, handlers);
  hold = false;
  resolveSession({ user: { id: 'test-user' } });
  await restoring;
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);
  finishVideo(second, handlers);
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});


test('백그라운드에서 BGM을 현재 위치에 일시정지하고 돌아오면 자동으로 이어진다', async () => {
  const {api, player, stored, setVisibility, flushVideoResume} = harness({ videos: [] });
  setVisibility('hidden');
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
  assert.equal(player.src, '');
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
  assert.equal(JSON.parse(stored.get(playbackKey)).wasPlaying, false);
  assert.equal(JSON.parse(stored.get(playbackKey)).resumeOnForeground, true);
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('숨겨진 화면에서는 늦게 완료되는 재생 요청이 실제 재생을 시작하지 않는다', async () => {
  const {api, player, setVisibility, stored} = harness({ videos: [], playing: false });
  let completePlay;
  player.play = () => new Promise(resolve => { completePlay = () => {
    player.paused = false;
    player.dispatchEvent(new Event('play'));
    resolve();
  }; });
  const pending = api.handleTrackAction(0);
  setVisibility('hidden');
  completePlay();
  await pending;
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
  assert.equal(api.getBgmPlaybackState().isStarting, false);
  assert.equal(JSON.parse(stored.get(playbackKey)).wasPlaying, false);
});

test('앱에서 나간 뒤 돌아와도 이전 미완료 재생 요청은 곡을 재시작하지 않는다', async () => {
  const {api, player, setVisibility} = harness({ videos: [], playing: false });
  let completePlay;
  player.play = () => new Promise(resolve => { completePlay = () => {
    player.paused = false;
    player.dispatchEvent(new Event('play'));
    resolve();
  }; });
  const pending = api.handleTrackAction(0);
  setVisibility('hidden');
  setVisibility('visible');
  completePlay();
  await pending;
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
});

test('영상이 멈춘 직후 앱을 나가면 돌아온 이후에 원래 BGM을 이어서 재생한다', async () => {
  const video = postVideo();
  const {api, player, handlers, setVisibility, flushVideoResume} = harness({ videos: [video] });
  startVideo(video, handlers);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);
  finishVideo(video, handlers);
  setVisibility('hidden');
  await flushVideoResume();
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, false);
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
});

test('백그라운드에서 미리듣기가 끝나면 복귀한 후 이전 BGM을 이어간다', async () => {
  const {api, player, windowHandlers, setVisibility, flushVideoResume} = harness();
  const onPreview = windowHandlers['mallin:store-bgm-preview'];
  await onPreview({detail: {state: 'start'}});
  assert.equal(player.paused, true);
  setVisibility('hidden');
  await onPreview({detail: {state: 'stop'}});
  assert.equal(player.paused, true);
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
});

test('상점 미리듣기 복귀가 세션 확인 중일 때 앱을 나가면 포그라운드에서 다시 이어간다', async () => {
  let resolveSession;
  const getSession = () => new Promise(resolve => { resolveSession = resolve; });
  const {api, player, windowHandlers, setVisibility, flushVideoResume} = harness({ getSession });
  const onPreview = windowHandlers['mallin:store-bgm-preview'];
  await onPreview({detail: {state: 'start'}});
  const restoring = onPreview({detail: {state: 'stop'}});
  setVisibility('hidden');
  setVisibility('visible');
  resolveSession({ user: { id: 'test-user' } });
  await restoring;
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
});

test('사이트 안에서 PJAX 페이지를 전환하더라도 BGM은 재생 위치를 유지한다', async () => {
  const {api, player, windowHandlers} = harness({ videos: [] });
  windowHandlers['mallin:before-pjax-swap']();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(player.currentTime, 37.5);
});


test('네이티브 백그라운드 이벤트는 웹 뷰가 화면을 보인다고 보고해도 BGM을 정지한다', async () => {
  const {api, player, windowHandlers, flushVideoResume} = harness({ videos: [] });
  windowHandlers['mallin:app-backgrounded'](new Event('mallin:app-backgrounded'));
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isPlaying, false);
  await api.handleTrackAction(0);
  assert.equal(player.paused, true);
  windowHandlers['mallin:app-foregrounded'](new Event('mallin:app-foregrounded'));
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('iOS keeps the media session through transient visibility changes and releases it on actual backgrounding', async () => {
  const audioSession = { type: 'playback' };
  const { player, windowHandlers, setVisibility, flushVideoResume } = harness({
    audioSession, nativeMediaLifecycle: true,
  });

  setVisibility('hidden');
  assert.equal(player.paused, false);
  assert.equal(audioSession.type, 'playback');
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.currentTime, 37.5);

  setVisibility('hidden');
  windowHandlers['mallin:app-backgrounded']();
  assert.equal(player.paused, true);
  assert.equal(audioSession.type, 'auto');

  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, true);
  windowHandlers['mallin:app-foregrounded']();
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
  assert.equal(audioSession.type, 'playback');
});

test('명시적으로 사이트 문서를 다시 불러오면 재생 중인 곡을 다음 문서에서도 이어간다', async () => {
  const {player, stored, windowHandlers, setVisibility} = harness();
  windowHandlers['mallin:bgm-document-navigation'](new Event('mallin:bgm-document-navigation'));
  windowHandlers.beforeunload?.(new Event('beforeunload'));
  setVisibility('hidden');
  windowHandlers.pagehide?.(new Event('pagehide'));
  const state = JSON.parse(stored.get(playbackKey));
  assert.equal(state.wasPlaying, true);
  assert.equal(state.currentTime, 37.5);
  const restarted = harness({ playing: false, session: Object.fromEntries(stored) });
  await restarted.api.resumeAfterNavigation();
  assert.equal(restarted.player.paused, false);
  assert.equal(restarted.player.currentTime, state.currentTime);
});

test('앱에서 나간 경우 이후 문서 종료 이벤트가 발생해도 자동 재생 상태가 살아나지 않는다', () => {
  const {stored, windowHandlers, setVisibility} = harness();
  setVisibility('hidden');
  windowHandlers.beforeunload?.(new Event('beforeunload'));
  windowHandlers.pagehide?.(new Event('pagehide'));
  assert.equal(JSON.parse(stored.get(playbackKey)).wasPlaying, false);
});

test('영상 끝난 뒤 세션 확인 중에 앱을 나가면 포그라운드에서 BGM을 이어간다', async () => {
  const video = postVideo();
  let resolveSession;
  const getSession = () => new Promise(resolve => { resolveSession = resolve; });
  const {api, player, handlers, setVisibility, flushVideoResume} = harness({ videos: [video], getSession });
  startVideo(video, handlers);
  player.src = '';
  finishVideo(video, handlers);
  const restoring = flushVideoResume();
  setVisibility('hidden');
  setVisibility('visible');
  resolveSession({ user: { id: 'test-user' } });
  await restoring;
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, false);
});

test('새로고침 이어재생이 차단된 상태에서 앱을 나가면 안내가 닫히고 복귀 시 다시 시도한다', async () => {
  const {api, player, handlers, elements, setVisibility, flushVideoResume} = harness({
    playing: false,
    session: {[playbackKey]: playbackSnapshot()},
  });
  player.play = async () => { throw new DOMException('gesture required', 'NotAllowedError'); };
  await api.resumeAfterNavigation();
  assert.ok(elements.bgmReloadResumeNotice);
  api.bindRetryOnUserGesture();
  setVisibility('hidden');
  assert.equal(elements.bgmReloadResumeNotice, undefined);
  setVisibility('visible');
  player.play = async () => { player.paused = false; };
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().isStarting, false);
});


test('백그라운드 일시정지 후 앱이 홈 문서를 다시 열어도 같은 곡과 위치에서 자동 복원한다', async () => {
  const state = harness();
  state.setVisibility('hidden');
  const saved = JSON.parse(state.stored.get(playbackKey));
  assert.equal(saved.wasPlaying, false);
  assert.equal(saved.pausedByBackground, true);
  const restarted = harness({ playing: false, session: Object.fromEntries(state.stored) });
  await restarted.api.resumeAfterNavigation();
  assert.equal(restarted.player.paused, true);
  assert.equal(restarted.player.src, '');
  assert.equal(restarted.api.getBgmPlaybackState().currentTime, 37.5);
  await restarted.flushVideoResume();
  assert.equal(restarted.player.paused, false);
  assert.equal(restarted.player.currentTime, 37.5);
});

test('blocked playback after a short return or a fresh home document shows the same resume dialog', async () => {
  for (const reload of [false, true]) {
    const before = harness();
    before.windowHandlers['mallin:app-backgrounded']();
    const current = reload
      ? harness({ playing: false, session: Object.fromEntries(before.stored) })
      : before;
    const { api, elements, handlers, player, windowHandlers, flushVideoResume } = current;
    api.bindRetryOnUserGesture();
    player.play = async () => { throw new DOMException('gesture required', 'NotAllowedError'); };

    if (reload) await api.resumeAfterNavigation();
    else windowHandlers['mallin:app-foregrounded']();
    await new Promise(setImmediate);
    await flushVideoResume();
    await flushVideoResume();
    const notice = elements.bgmReloadResumeNotice;
    assert.equal(notice?.open, true);
    assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
    assert.equal(api.getBgmPlaybackState().isPlaying, false);

    handlers.keydown(new Event('keydown'));
    assert.equal(api.getBgmPlaybackState().isPlaying, false);
    handlers.click(new Event('click'));
    await new Promise(setImmediate);
    assert.equal(elements.bgmReloadResumeNotice, notice);

    let starts = 0;
    player.play = async () => { starts++; player.paused = false; };
    handlers.click(new Event('click'));
    assert.equal(starts, 1);
    await new Promise(setImmediate);
    await flushVideoResume();
    assert.equal(starts, 1);
    assert.equal(elements.bgmReloadResumeNotice, undefined);
    assert.equal(player.currentTime, 37.5);
    assert.equal(api.getBgmPlaybackState().isPlaying, true);
  }
});

test('recovery of a temporarily suspended WebView starts BGM without showing the dialog', async () => {
  const { api, elements, player, windowHandlers, flushVideoResume } = harness({ logger: { ...console, warn() {} } });
  windowHandlers['mallin:app-backgrounded']();
  let attempts = 0;
  player.play = async () => {
    if (++attempts === 1) throw new DOMException('still suspended', 'AbortError');
    player.paused = false;
  };
  windowHandlers['mallin:app-foregrounded']();
  assert.equal(attempts, 1);
  await new Promise(setImmediate);
  await flushVideoResume();
  assert.equal(attempts, 2);
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().isPlaying, true);
  assert.equal(elements.bgmReloadResumeNotice, undefined);
});

test('a visible resume dialog is cleared when leaving again and can reappear with the same playhead', async () => {
  const { api, elements, player, windowHandlers, flushVideoResume } = harness();
  player.play = async () => { throw new DOMException('gesture required', 'NotAllowedError'); };
  windowHandlers['mallin:app-backgrounded']();
  windowHandlers['mallin:app-foregrounded']();
  await new Promise(setImmediate);
  await flushVideoResume();
  assert.ok(elements.bgmReloadResumeNotice);

  windowHandlers['mallin:app-backgrounded']();
  assert.equal(elements.bgmReloadResumeNotice, undefined);
  windowHandlers['mallin:app-foregrounded']();
  await new Promise(setImmediate);
  await flushVideoResume();
  assert.ok(elements.bgmReloadResumeNotice);
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);

  api.pauseTrack();
  assert.equal(elements.bgmReloadResumeNotice, undefined);
  windowHandlers['mallin:app-backgrounded']();
  windowHandlers['mallin:app-foregrounded']();
  await flushVideoResume();
  assert.equal(elements.bgmReloadResumeNotice, undefined);
});

test('the winter box sound resumes the suspended track immediately at its saved playhead', async () => {
  const { api, player } = harness({ getSession: async () => assert.fail('the loaded track needs no new session') });
  const handle = api.pauseBgmForExternalAudio('winter-box-reward');
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);

  const resumed = api.restoreBgmAfterExternalAudio(handle, { resumeCurrentTrack: true });
  assert.equal(player.paused, false);
  assert.equal(await resumed, true);
  assert.equal(player.currentTime, 37.5);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, false);
});

test('ending the box sound before the native background notification preserves BGM for foreground', async () => {
  const { api, player, stored, setVisibility, windowHandlers, flushVideoResume } = harness({
    nativeMediaLifecycle: true,
  });
  const handle = api.pauseBgmForExternalAudio('winter-box-reward');
  setVisibility('hidden');
  assert.equal(await api.restoreBgmAfterExternalAudio(handle, { resumeCurrentTrack: true }), false);
  assert.equal(player.paused, true);
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, false);
  assert.equal(JSON.parse(stored.get(playbackKey)).resumeOnForeground, true);

  windowHandlers['mallin:app-backgrounded']();
  setVisibility('visible');
  windowHandlers['mallin:app-foregrounded']();
  await new Promise(setImmediate);
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('a stale winter box sound cannot restart BGM after the listener starts a different track', async () => {
  const { api, player } = harness({ videos: [] });
  const handle = api.pauseBgmForExternalAudio('winter-box-reward');
  await api.handleTrackAction(1);
  player.currentTime = 12;
  assert.equal(await api.restoreBgmAfterExternalAudio(handle, { resumeCurrentTrack: true }), false);
  assert.equal(api.getBgmPlaybackState().trackId, 'track-2');
  assert.equal(player.currentTime, 12);
});

test('leaving the app removes the system media session until the app returns', async () => {
  const audioSession = { type: 'playback' };
  const actions = new Map([['play', () => {}], ['seekto', () => {}]]);
  const mediaSession = {
    metadata: { title: 'Track 1' }, playbackState: 'playing', positionCleared: false,
    setActionHandler(action, handler) { actions.set(action, handler); },
    setPositionState() { this.positionCleared = true; },
  };
  const {api, player, setVisibility, list, flushVideoResume} = harness({ audioSession, mediaSession });
  setVisibility('hidden');
  assert.equal(player.src, '');
  assert.equal(mediaSession.metadata, null);
  assert.equal(mediaSession.playbackState, 'none');
  assert.equal(mediaSession.positionCleared, true);
  assert.equal(actions.get('play'), null);
  assert.equal(actions.get('seekto'), null);
  assert.equal(audioSession.type, 'auto');
  setVisibility('visible');
  assert.equal(player.src, '');
  api.renderRows();
  assert.match(list.innerHTML, /data-bgm-seek="0"/);
  await flushVideoResume();
  assert.equal(player.src, 'track-1.mp3');
  assert.equal(player.currentTime, 37.5);
  assert.equal(audioSession.type, 'playback');
});


test('원래 직접 정지한 곡은 앱에 돌아와도 정지된 상태와 재생 위치를 유지한다', async () => {
  const {api, player, setVisibility, stored, flushVideoResume} = harness();
  api.pauseTrack();
  setVisibility('hidden');
  assert.equal(player.src, '');
  assert.equal(JSON.parse(stored.get(playbackKey)).resumeOnForeground, false);
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, true);
  assert.equal(player.src, '');
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
});

test('foreground first preserves the resumed video and restarts its suspended BGM only when the video finishes', async () => {
  const video = postVideo();
  const {api, player, handlers, windowHandlers, setVisibility, flushVideoResume} = harness({ videos: [video] });
  startVideo(video, handlers);
  setVisibility('hidden');
  video.pause();
  video.dataset.postVideoResumeOnForeground = 'true';
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, true);
  assert.equal(player.src, '');
  startVideo(video, handlers);
  delete video.dataset.postVideoResumeOnForeground;
  await flushVideoResume();
  assert.equal(api.getBgmPlaybackState().isSuspendedForExternalAudio, true);
  finishVideo(video, handlers);
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(player.currentTime, 37.5);
});

test('repeated background events and rapid re-entry do not overwrite the offset or start duplicate audio', async () => {
  const {api, player, setVisibility, windowHandlers, flushVideoResume} = harness();
  let plays = 0;
  player.play = async () => { plays++; player.paused = false; };
  setVisibility('hidden');
  windowHandlers['mallin:app-backgrounded']();
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(plays, 0);
  windowHandlers['mallin:app-foregrounded']();
  windowHandlers['mallin:app-foregrounded']();
  await flushVideoResume();
  assert.equal(plays, 1);
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
});

test('a preview remains in control after foreground and releases the previously playing BGM at its end', async () => {
  const {api, player, windowHandlers, setVisibility, flushVideoResume} = harness();
  const onPreview = windowHandlers['mallin:store-bgm-preview'];
  await onPreview({detail: {state: 'start'}});
  setVisibility('hidden');
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(player.paused, true);
  assert.equal(player.src, '');
  await onPreview({detail: {state: 'stop'}});
  await flushVideoResume();
  assert.equal(player.paused, false);
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
});

test('a transient playback failure can retry only while the app remains visible', async () => {
  const {api, player, setVisibility, flushVideoResume} = harness();
  let plays = 0;
  player.play = async () => {
    if (++plays === 1) throw new DOMException('not yet unsuspended', 'NotAllowedError');
    player.paused = false;
  };
  setVisibility('hidden');
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(plays, 1);
  setVisibility('hidden');
  await flushVideoResume();
  assert.equal(plays, 1);
  setVisibility('visible');
  await flushVideoResume();
  assert.equal(plays, 2);
  assert.equal(api.getBgmPlaybackState().currentTime, 37.5);
});
