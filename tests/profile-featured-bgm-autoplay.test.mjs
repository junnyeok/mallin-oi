import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {
  configureBgmPlaybackSession,
  isBgmPlaybackForeground,
  releaseSiteMediaSession,
} from '../assets/js/modules/bgm-audio-session.js';

import {
  configureSecondaryAudioSession,
  shouldPlaySecondaryAudio,
} from '../assets/js/modules/completion-audio-session.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profileSource = fs.readFileSync(
  path.join(rootDir, 'assets/js/modules/profile.js'),
  'utf8',
);

function createProfilePlayer({
  isPlaying = false,
  isStarting = false,
  resumeCheck = Promise.resolve(),
} = {}) {
  const personalPlayback = { isPlaying, isStarting };
  const calls = [];
  const featuredButton = new EventTarget();
  const audioSession = { type: 'ambient' };
  const windowRef = Object.assign(new EventTarget(), { navigator: { audioSession } });
  const documentRef = Object.assign(new EventTarget(), {
    body: { dataset: { page: 'profile' } },
    visibilityState: 'visible',
    hidden: false,
  });
  let activeAudio;
  let resolveExternalAudioCheck;
  const externalAudioCheck = new Promise((resolve) => {
    resolveExternalAudioCheck = resolve;
  });
  const profileAudioSource = profileSource.slice(
    profileSource.indexOf('async function playProfileFeaturedBgm('),
    profileSource.indexOf('function escapeHtml('),
  );
  const init = runInNewContext(`${profileAudioSource}\ninitProfileFeaturedBgm`, {
    AbortController,
    setTimeout,
    Audio: class extends EventTarget {
      paused = true;
      currentTime = 0;
      src = '';

      getAttribute(name) {
        return this[name] || null;
      }

      removeAttribute(name) {
        this[name] = '';
      }

      load() { this.currentTime = 0; }

      constructor() {
        super();
        activeAudio = this;
      }

      pause() {
        if (this.paused) return;
        this.paused = true;
        calls.push('pause featured BGM');
        this.dispatchEvent(new Event('pause'));
      }

      async play() {
        this.paused = false;
        calls.push('play featured BGM');
      }
    },
    window: windowRef,
    document: documentRef,
    isBgmPlaybackForeground: (win, doc) => isBgmPlaybackForeground(win ?? windowRef, doc ?? documentRef),
    $: (id) => id === 'profileFeaturedBgmBtn' ? featuredButton : new EventTarget(),
    profileFeaturedBgmState: null,
    profileFeaturedBgmResumeHandle: null,
    PERSONAL_BGM_PLAY_EVENT: 'mallin:personal-bgm-play',
    PROFILE_FEATURED_BGM_SOURCE: 'profile-featured-bgm',
    destroyProfileFeaturedBgm: async () => {},
    getProfileFeaturedBgmTrack: () => ({
      audioPath: 'featured.mp3',
      coverPath: 'featured.png',
    }),
    isUsableProfileBgmTrack: () => true,
    updateProfileFeaturedBgmUi: () => {},
    shouldPlaySecondaryAudio: () => externalAudioCheck,
    getBgmPlaybackState: () => personalPlayback,
    waitForBgmResumeCheck: () => resumeCheck,
    configureBgmPlaybackSession: win => {
      calls.push('configure media audio session');
      return configureBgmPlaybackSession(win);
    },
    releaseSiteMediaSession: win => {
      calls.push('release system media session');
      releaseSiteMediaSession(win);
    },
    pauseBgmForExternalAudio: () => calls.push('pause personal BGM'),
    releaseProfileFeaturedBgmSession: async ({ resume = true } = {}) => {
      calls.push(resume ? 'restore personal BGM' : 'discard personal BGM resume');
      return false;
    },
  });

  const setVisibility = state => {
    documentRef.visibilityState = state;
    documentRef.hidden = state === 'hidden';
    documentRef.dispatchEvent(new Event('visibilitychange'));
  };
  const setNativeBackground = state => {
    windowRef.__MALLINOI_SITE_BACKGROUND__ = state;
    windowRef.dispatchEvent(new Event(state ? 'mallin:app-backgrounded' : 'mallin:app-foregrounded'));
  };
  return { init, calls, resolveExternalAudioCheck, personalPlayback, featuredButton, setVisibility, setNativeBackground, audioSession, getAudio: () => activeAudio };
}

function createNativeWindow(isPlaying) {
  return {
    Capacitor: {
      isNativePlatform: () => true,
      registerPlugin: (name) => {
        assert.equal(name, 'CompletionAudioSession');
        return {
          async isExternalAudioPlaying() {
            return { playing: isPlaying };
          },
        };
      },
    },
  };
}

test('네이티브 외부 오디오 재생 여부에 따라 대표 BGM 자동재생을 결정한다', async () => {
  assert.equal(await shouldPlaySecondaryAudio(createNativeWindow(true)), false);
  assert.equal(await shouldPlaySecondaryAudio(createNativeWindow(false)), true);
});

test('네이티브 판별 실패 시 외부 오디오 보호를 위해 자동재생을 생략한다', async () => {
  const windowRef = {
    Capacitor: {
      isNativePlatform: () => true,
      registerPlugin: () => ({
        async isExternalAudioPlaying() {
          throw new Error('unavailable');
        },
      }),
    },
  };

  assert.equal(await shouldPlaySecondaryAudio(windowRef), false);
});

test('웹 오디오 세션은 ambient로 설정해 다른 오디오를 중단하지 않는다', () => {
  const audioSession = { type: 'auto' };
  assert.equal(
    configureSecondaryAudioSession({ navigator: { audioSession } }),
    true,
  );
  assert.equal(audioSession.type, 'ambient');
  assert.equal(configureSecondaryAudioSession({}), false);
});

test('외부 오디오가 재생 중이면 대표 BGM을 시작하지 않는다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  profile.resolveExternalAudioCheck(false);
  await ready;
  assert.deepEqual(profile.calls, []);
});

test('내 BGM 재생이나 이어재생이 진행 중이면 대표 BGM이 개입하지 않는다', async () => {
  for (const playback of [{ isPlaying: true }, { isStarting: true }]) {
    const profile = createProfilePlayer(playback);
    const ready = profile.init();
    profile.resolveExternalAudioCheck(true);
    await ready;
    assert.deepEqual(profile.calls, []);
  }
});

test('자동재생 판단 중에 시작된 내 BGM을 유지한다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  await Promise.resolve();
  assert.deepEqual(profile.calls, []);
  profile.personalPlayback.isPlaying = true;
  profile.resolveExternalAudioCheck(true);
  await ready;
  assert.deepEqual(profile.calls, []);
});

test('내 BGM이 멈춰 있고 외부 오디오도 없으면 대표 BGM을 미디어 오디오 세션에서 자동재생한다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  profile.resolveExternalAudioCheck(true);
  await ready;
  assert.deepEqual(profile.calls, [
    'pause personal BGM',
    'configure media audio session',
    'play featured BGM',
  ]);
  assert.equal(profile.audioSession.type, 'playback');
});

test('대표 BGM 재생 버튼을 직접 누르면 미디어 오디오 세션을 사용한다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  profile.resolveExternalAudioCheck(false);
  await ready;

  profile.featuredButton.dispatchEvent(new Event('click'));
  assert.deepEqual(profile.calls, [
    'pause personal BGM',
    'configure media audio session',
    'play featured BGM',
  ]);
  assert.equal(profile.audioSession.type, 'playback');
});

test('내 BGM을 이어재생할 수 없다고 확인되면 대표 BGM을 시작한다', async () => {
  let finishResumeCheck;
  const resumeCheck = new Promise((resolve) => {
    finishResumeCheck = resolve;
  });
  const profile = createProfilePlayer({ isStarting: true, resumeCheck });
  const ready = profile.init();
  profile.resolveExternalAudioCheck(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(profile.calls, []);
  profile.personalPlayback.isStarting = false;
  finishResumeCheck();
  await ready;
  assert.deepEqual(profile.calls, [
    'pause personal BGM',
    'configure media audio session',
    'play featured BGM',
  ]);
  assert.equal(profile.audioSession.type, 'playback');
});

test('루트와 www의 프로필 오디오 모듈이 일치한다', () => {
  for (const relativePath of [
    'assets/js/modules/completion-audio-session.js',
    'assets/js/modules/bgm-audio-session.js',
    'assets/js/modules/profile.js',
  ]) {
    assert.deepEqual(
      fs.readFileSync(path.join(rootDir, relativePath)),
      fs.readFileSync(path.join(rootDir, 'www', relativePath)),
    );
  }
});

test('iOS와 Android 네이티브 브리지가 외부 오디오를 감지한다', () => {
  const iosPlugin = fs.readFileSync(
    path.join(rootDir, 'ios/App/App/CompletionAudioSessionPlugin.swift'),
    'utf8',
  );
  const androidPlugin = fs.readFileSync(
    path.join(
      rootDir,
      'android/app/src/main/java/com/mallinoi/calendar/CompletionAudioSessionPlugin.java',
    ),
    'utf8',
  );

  assert.match(iosPlugin, /session\.isOtherAudioPlaying/);
  assert.match(androidPlugin, /getAudioManager\(\)\.isMusicActive\(\)/);
});


test('대표 BGM은 백그라운드에서 미디어를 해제하고 돌아오면 자동으로 같은 위치에서 이어진다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  profile.resolveExternalAudioCheck(true);
  await ready;
  const audio = profile.getAudio();
  assert.equal(audio.paused, false);
  audio.currentTime = 23;
  profile.setVisibility('hidden');
  profile.setNativeBackground(true);
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  assert.equal(audio.currentTime, 0);
  assert.ok(profile.calls.includes('release system media session'));
  assert.equal(profile.audioSession.type, 'auto');
  assert.equal(profile.calls.includes('discard personal BGM resume'), false);
  profile.setVisibility('visible');
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  profile.setNativeBackground(false);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(audio.paused, false);
  assert.equal(audio.src, 'featured.mp3');
  assert.equal(audio.currentTime, 23);
  assert.equal(profile.audioSession.type, 'playback');
  assert.equal(profile.calls.filter(call => call === 'configure media audio session').length, 2);
  assert.equal(profile.calls.filter(call => call === 'play featured BGM').length, 2);
  assert.equal(profile.calls.filter(call => call === 'pause personal BGM').length, 1);
});

test('직접 일시 정지한 대표 BGM은 앱 복귀 후에도 멈춰 있다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  profile.resolveExternalAudioCheck(true);
  await ready;
  const audio = profile.getAudio();
  audio.currentTime = 9;
  profile.featuredButton.dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(audio.paused, true);
  profile.setVisibility('hidden');
  profile.setNativeBackground(true);
  profile.setNativeBackground(false);
  profile.setVisibility('visible');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  assert.equal(profile.calls.filter(call => call === 'play featured BGM').length, 1);
  profile.featuredButton.dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 9);
});

test('대표 BGM 자동재생을 판별 중 앱에서 나가면 복귀한 뒤에도 자동 재생하지 않는다', async () => {
  const profile = createProfilePlayer();
  const ready = profile.init();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(profile.getAudio());
  profile.setVisibility('hidden');
  profile.setVisibility('visible');
  profile.resolveExternalAudioCheck(true);
  await ready;
  assert.equal(profile.getAudio().paused, true);
  assert.equal(profile.calls.includes('play featured BGM'), false);
});
