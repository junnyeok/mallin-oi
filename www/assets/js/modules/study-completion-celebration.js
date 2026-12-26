export const STUDY_COMPLETION_IMAGE_PATH =
  './images/calendar/study-completion-group.webp';
export const STUDY_COMPLETION_AUDIO_PATH = './assets/mp3/mallinoi-reward.mp3';
export const STUDY_COMPLETION_PARTICLE_LIMIT = 18;
export const STUDY_COMPLETION_AUDIO_GAIN = 2.25;

const PARTICLES = ['🎉', '🎊', '✨', '⭐', '💚'];
const AUDIO_RESUME_TIMEOUT_MS = 300;

function stopAudio(audio) {
  if (!audio) return;
  audio.pause?.();
  try {
    audio.currentTime = 0;
  } catch {
    // 메타데이터가 준비되기 전 currentTime 변경 실패는 무시한다.
  }
}

export function createStudyCompletionAudioOutput({
  windowRef = window,
  player,
  gain = STUDY_COMPLETION_AUDIO_GAIN,
} = {}) {
  if (!player) return null;
  player.volume = 1;

  const AudioContextClass =
    windowRef?.AudioContext || windowRef?.webkitAudioContext;
  if (typeof AudioContextClass !== 'function') return null;

  let context = null;
  let source = null;
  let compressor = null;
  let output = null;

  try {
    context = new AudioContextClass();
    compressor = context.createDynamicsCompressor();
    output = context.createGain();

    compressor.threshold.value = -18;
    compressor.knee.value = 6;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    output.gain.value = Math.max(1, Number(gain) || 1);

    compressor.connect(output);
    output.connect(context.destination);
    source = context.createMediaElementSource(player);
    source.connect(compressor);
  } catch {
    void context?.close?.();
    return null;
  }

  return {
    async resume() {
      if (context.state === 'suspended') await context.resume();
      return context.state === 'running';
    },
    close() {
      source?.disconnect?.();
      compressor?.disconnect?.();
      output?.disconnect?.();
      return context.close?.();
    },
  };
}

export function createStudyCompletionCelebration({
  documentRef = document,
  windowRef = window,
  soundFactory = () => new Audio(),
  pathResolver = (path) => new URL(path, documentRef.baseURI).href,
  pauseBgm = () => null,
  restoreBgm = async () => false,
  shouldPlaySound = async () => true,
  playNativeSound = async () => null,
  beginAudioSession = async () => false,
  endAudioSession = async () => false,
  imagePath = STUDY_COMPLETION_IMAGE_PATH,
  audioPath = STUDY_COMPLETION_AUDIO_PATH,
  audioGain = STUDY_COMPLETION_AUDIO_GAIN,
  durationMs = 3000,
  audioEndFallbackMs = 10000,
  particleLimit = STUDY_COMPLETION_PARTICLE_LIMIT,
} = {}) {
  let overlay = null;
  let cleanupTimer = 0;
  let audio = null;
  let audioOutput = null;
  let bgmHandle = null;
  let nativeAudioSessionActive = false;
  let pendingAudioRelease = Promise.resolve();
  let pendingAudioStart = Promise.resolve();
  let artwork = null;
  let destroyed = false;
  let runSequence = 0;
  let activePlaybackSequence = 0;

  function isReducedMotion() {
    return Boolean(
      windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
    );
  }

  function queueAudioRelease() {
    const handle = bgmHandle;
    const shouldEndAudioSession = nativeAudioSessionActive;
    bgmHandle = null;
    nativeAudioSessionActive = false;

    if (!handle && !shouldEndAudioSession) return pendingAudioRelease;

    pendingAudioRelease = pendingAudioRelease
      .catch(() => {})
      .then(async () => {
        if (shouldEndAudioSession) {
          try {
            await endAudioSession();
          } catch {
            // 네이티브 오디오 세션 반납 실패도 일정 저장을 막지 않는다.
          }
        }

        if (handle) {
          try {
            await restoreBgm(handle);
          } catch {
            // 사이트 BGM 복원 실패는 일정 저장 결과에 영향을 주지 않는다.
          }
        }
      });

    return pendingAudioRelease;
  }

  function clearTimer() {
    if (!cleanupTimer) return;
    windowRef.clearTimeout(cleanupTimer);
    cleanupTimer = 0;
  }

  function scheduleCleanup(sequence, delayMs) {
    if (
      destroyed ||
      sequence !== runSequence ||
      !overlay?.isConnected
    ) return;
    clearTimer();
    cleanupTimer = windowRef.setTimeout(() => {
      if (sequence !== runSequence) return;
      cleanupTimer = 0;
      cleanup();
    }, Math.max(0, Number(delayMs) || 0));
  }

  function removeOverlay() {
    clearTimer();
    overlay?.remove?.();
    overlay = null;
  }

  function stopPlayback() {
    activePlaybackSequence = 0;
    stopAudio(audio);
    if (audioOutput) {
      void audioOutput.close?.();
      audioOutput = null;
      audio = null;
    }
    void queueAudioRelease();
  }

  function cleanup() {
    removeOverlay();
    stopPlayback();
  }

  function ensureAudio() {
    if (audio) return audio;
    const player = soundFactory();
    audio = player;
    player.preload = 'auto';
    player.playsInline = true;
    player.loop = false;
    player.src = pathResolver(audioPath);
    player.addEventListener?.('ended', () => {
      if (audio !== player || !activePlaybackSequence) return;
      const sequence = activePlaybackSequence;
      activePlaybackSequence = 0;
      if (sequence && sequence === runSequence && !destroyed) {
        cleanup();
        return;
      }
      void queueAudioRelease();
    });
    player.addEventListener?.('error', () => {
      if (audio !== player || !activePlaybackSequence) return;
      const sequence = activePlaybackSequence;
      activePlaybackSequence = 0;
      void queueAudioRelease();
      scheduleCleanup(sequence, durationMs);
    });
    return player;
  }

  function prepare() {
    if (destroyed) return false;
    ensureArtwork();
    try {
      ensureAudio().load?.();
      return true;
    } catch {
      return false;
    }
  }

  function isCurrentRun(sequence) {
    return sequence === runSequence && !destroyed && overlay?.isConnected;
  }

  async function playSound(sequence) {
    await pendingAudioRelease.catch(() => {});
    if (!isCurrentRun(sequence)) return false;

    let soundAllowed = false;
    try {
      soundAllowed = Boolean(await shouldPlaySound());
    } catch {
      soundAllowed = false;
    }

    if (!isCurrentRun(sequence) || !soundAllowed) return false;

    bgmHandle = pauseBgm('study-completion-celebration');
    let nativePlayback = null;
    try {
      nativePlayback = await playNativeSound();
    } catch {
      // Keep the original media player available if native playback fails.
    }
    if (nativePlayback?.played) nativeAudioSessionActive = true;

    if (!isCurrentRun(sequence) || nativePlayback?.played === false) {
      await queueAudioRelease();
      return false;
    }
    if (nativePlayback?.played) {
      const soundDuration = Number(nativePlayback.durationMs);
      scheduleCleanup(
        sequence,
        soundDuration > 0 ? Math.min(soundDuration + 80, audioEndFallbackMs) : durationMs,
      );
      return true;
    }

    let player = ensureAudio();
    stopAudio(player);
    player.src = pathResolver(audioPath);
    try {
      player.load?.();
    } catch {
      // 일부 WebView에서는 명시적 load가 없어도 play가 가능하다.
    }

    try {
      nativeAudioSessionActive = Boolean(await beginAudioSession());
    } catch {
      nativeAudioSessionActive = false;
    }

    if (!isCurrentRun(sequence)) {
      stopAudio(player);
      await queueAudioRelease();
      return false;
    }

    audioOutput = createStudyCompletionAudioOutput({
      windowRef,
      player,
      gain: audioGain,
    });
    if (audioOutput) {
      const output = audioOutput;
      let resumeTimeout;
      try {
        const resumed = await Promise.race([
          output.resume(),
          new Promise((resolve) => {
            resumeTimeout = windowRef.setTimeout(() => resolve(false), AUDIO_RESUME_TIMEOUT_MS);
          }),
        ]);
        if (!resumed) throw new Error('audio output remained suspended');
      } catch {
        if (audioOutput !== output) return false;
        stopAudio(player);
        void output.close?.();
        audioOutput = null;
        audio = null;
        if (!isCurrentRun(sequence)) return false;
        player = ensureAudio();
        player.volume = 1;
      } finally {
        windowRef.clearTimeout(resumeTimeout);
      }
    }

    if (!isCurrentRun(sequence)) {
      stopAudio(player);
      if (audioOutput) {
        void audioOutput.close?.();
        audioOutput = null;
        audio = null;
      }
      await queueAudioRelease();
      return false;
    }

    activePlaybackSequence = sequence;

    try {
      await player.play();
      if (!isCurrentRun(sequence)) {
        activePlaybackSequence = 0;
        stopAudio(player);
        await queueAudioRelease();
        return false;
      }
      return true;
    } catch {
      if (activePlaybackSequence === sequence) activePlaybackSequence = 0;
      await queueAudioRelease();
      return false;
    }
  }

  function ensureArtwork() {
    if (artwork) return artwork;
    artwork = documentRef.createElement('img');
    artwork.className = 'study-completion-celebration__image';
    artwork.alt = '';
    artwork.setAttribute('aria-hidden', 'true');
    artwork.decoding = 'async';
    artwork.src = pathResolver(imagePath);
    return artwork;
  }

  function createOverlay(reducedMotion) {
    const root = documentRef.createElement('div');
    root.className = 'study-completion-celebration';
    root.dataset.reducedMotion = reducedMotion ? 'true' : 'false';

    const particleCount = Math.min(
      STUDY_COMPLETION_PARTICLE_LIMIT,
      Math.max(0, Number(particleLimit) || 0),
      reducedMotion ? 6 : STUDY_COMPLETION_PARTICLE_LIMIT,
    );
    const particles = documentRef.createElement('div');
    particles.className = 'study-completion-celebration__particles';
    particles.setAttribute('aria-hidden', 'true');

    for (let index = 0; index < particleCount; index += 1) {
      const particle = documentRef.createElement('span');
      const angle = (Math.PI * 2 * index) / Math.max(1, particleCount);
      const distanceX = 24 + (index % 4) * 5;
      const distanceY = 18 + (index % 3) * 5;
      particle.className = 'study-completion-celebration__particle';
      particle.textContent = PARTICLES[index % PARTICLES.length];
      particle.style.setProperty(
        '--celebration-x',
        `${Math.round(Math.cos(angle) * distanceX)}vw`,
      );
      particle.style.setProperty(
        '--celebration-y',
        `${Math.round(Math.sin(angle) * distanceY)}vh`,
      );
      particle.style.setProperty(
        '--celebration-rotate',
        `${(index % 2 === 0 ? 1 : -1) * (80 + index * 19)}deg`,
      );
      particle.style.setProperty(
        '--celebration-delay',
        `${(index % 6) * 35}ms`,
      );
      particles.append(particle);
    }

    const status = documentRef.createElement('p');
    status.className = 'study-completion-celebration__status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.textContent = '일정 완료! 잘했어!';

    root.append(ensureArtwork(), particles, status);
    return root;
  }

  function celebrate() {
    if (destroyed || !documentRef.body) return false;

    runSequence += 1;
    const sequence = runSequence;
    cleanup();
    const reducedMotion = isReducedMotion();
    overlay = createOverlay(reducedMotion);
    documentRef.body.append(overlay);

    scheduleCleanup(sequence, audioEndFallbackMs);
    pendingAudioStart = pendingAudioStart
      .catch(() => {})
      .then(() => playSound(sequence));
    void pendingAudioStart
      .then((started) => {
        if (!started) scheduleCleanup(sequence, durationMs);
      })
      .catch(() => {
        scheduleCleanup(sequence, durationMs);
      });
    return true;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    runSequence += 1;
    cleanup();
    audio = null;
    artwork = null;
  }

  return {
    celebrate,
    cleanup,
    destroy,
    prepare,
    getState: () => ({
      active: Boolean(overlay?.isConnected),
      destroyed,
      particleCount: overlay?.querySelectorAll?.(
        '.study-completion-celebration__particle',
      )?.length || 0,
    }),
  };
}
