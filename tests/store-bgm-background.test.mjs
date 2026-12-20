import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { isBgmPlaybackForeground } from '../assets/js/modules/bgm-audio-session.js';

const source = await readFile(new URL('../assets/js/modules/store.js', import.meta.url), 'utf8');
const previewSource = source.slice(source.indexOf('function updateStoreItemBgmPreviewUi('), source.indexOf('function getCategoryLabel('));

function createPreview({ waitForPlay = Promise.resolve() } = {}) {
  const events = [];
  const mediaSessionEvents = [];
  const windowRef = new EventTarget();
  const documentRef = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  windowRef.addEventListener('mallin:store-bgm-preview', event => events.push(event.detail.state));
  const button = Object.assign(new EventTarget(), {
    querySelector: () => null,
    classList: { toggle() {} },
    setAttribute() {},
  });
  let audio;
  class PreviewAudio extends EventTarget {
    paused = true;
    currentTime = 0;
    constructor(src) { super(); audio = this; this.src = src; }
    getAttribute(name) { return this[name] || null; }
    removeAttribute(name) { this[name] = ''; }
    load() { this.currentTime = 0; }
    async play() {
      await waitForPlay;
      this.paused = false;
      this.dispatchEvent(new Event('play'));
    }
    pause() {
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
    }
  }
  const bind = runInNewContext(`${previewSource}\nbindStoreItemBgmPreview`, {
    window: windowRef,
    document: documentRef,
    isBgmPlaybackForeground: (win, doc) => isBgmPlaybackForeground(win ?? windowRef, doc ?? documentRef),
    configureBgmPlaybackSession() {},
    releaseSiteMediaSession: () => mediaSessionEvents.push('released'),
    $: () => button,
    AbortController,
    CustomEvent,
    Audio: PreviewAudio,
    STORE_BGM_PREVIEW_EVENT: 'mallin:store-bgm-preview',
    BEFORE_PJAX_SWAP_EVENT: 'mallin:before-pjax-swap',
    storeItemPreviewAudio: null,
    storeItemPreviewCleanupController: null,
    storeItemPreviewHasControl: false,
    console,
  });
  bind({ category: 'bgm', previewAudioPath: './test.mp3', name: '테스트 BGM' });
  const setVisibility = state => {
    documentRef.visibilityState = state;
    documentRef.dispatchEvent(new Event('visibilitychange'));
  };
  const tap = async () => {
    button.dispatchEvent(new Event('click'));
    await new Promise(resolve => setImmediate(resolve));
  };
  const setNativeBackground = state => {
    windowRef.__MALLINOI_SITE_BACKGROUND__ = state;
    windowRef.dispatchEvent(new Event(state ? 'mallin:app-backgrounded' : 'mallin:app-foregrounded'));
  };
  return { audio, events, mediaSessionEvents, setVisibility, setNativeBackground, tap };
}

test('상점 BGM 미리듣기도 백그라운드에서 현재 지점에 멈추고 직접 재생할 때 이어진다', async () => {
  const {audio, events, mediaSessionEvents, setVisibility, setNativeBackground, tap} = createPreview();
  await tap();
  audio.currentTime = 19.5;
  setVisibility('hidden');
  setNativeBackground(true);
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  assert.equal(audio.currentTime, 0);
  assert.ok(mediaSessionEvents.includes('released'));
  assert.deepEqual(events, ['start', 'stop']);
  setVisibility('visible');
  setNativeBackground(false);
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  await tap();
  assert.equal(audio.paused, false);
  assert.equal(audio.src, './test.mp3');
  assert.equal(audio.currentTime, 19.5);
  assert.deepEqual(events, ['start', 'stop', 'start']);
});

test('상점 BGM 미리듣기의 지연된 재생도 백그라운드 전환 후 다시 시작되지 않는다', async () => {
  let finishPlay;
  const waitForPlay = new Promise(resolve => { finishPlay = resolve; });
  const {audio, events, setVisibility, tap} = createPreview({ waitForPlay });
  await tap();
  setVisibility('hidden');
  setVisibility('visible');
  finishPlay();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  assert.deepEqual(events, ['start', 'stop']);
});
