import { isVideoPosterDataUrl } from './video-upload-poster.js';
import { configureBgmPlaybackSession, isBgmPlaybackForeground, releaseSiteMediaSession } from './bgm-audio-session.js';

const LOADING_MESSAGE = '미리보기를 불러오는 중입니다.';
const ERROR_MESSAGE = '영상을 불러오지 못했어.';
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const PUBLIC_VIDEO_PATH = new RegExp(`^/post-video/${UUID}/${UUID}\\.(?:mp4|mov|webm|m4v)$`);

export function publicVideoSourceUrl(source) {
  try {
    const url = new URL(source);
    if (url.origin !== 'https://media.mallin-oi.com' || !PUBLIC_VIDEO_PATH.test(url.pathname)) return '';
    url.hash = '';
    url.search = '';
    return url.href;
  } catch {
    return '';
  }
}

function preparePosterImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
}

function bindVideo(video, signal, getStoredPoster) {
  const wrapper = document.createElement('div');
  wrapper.className = 'post-video-preview';
  wrapper.dataset.previewState = 'loading';
  const status = document.createElement('div');
  status.className = 'post-video-preview__status';
  status.setAttribute('role', 'status');
  const message = document.createElement('span');
  message.dataset.postVideoPreviewMessage = '';
  message.textContent = LOADING_MESSAGE;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'post-video-preview__retry';
  retry.textContent = '다시 시도';
  retry.hidden = true;
  status.append(message, retry);
  const posterButton = document.createElement('button');
  posterButton.type = 'button';
  posterButton.className = 'post-video-preview__poster';
  posterButton.setAttribute('aria-label', '영상 재생');
  posterButton.hidden = true;
  const playIcon = document.createElement('span');
  playIcon.className = 'post-video-preview__play-icon';
  playIcon.setAttribute('aria-hidden', 'true');
  video.replaceWith(wrapper);
  wrapper.append(video, posterButton, status);

  const sourceElements = [...video.querySelectorAll('source[data-post-video-src]')];
  const source = video.dataset.postVideoSrc || sourceElements[0]?.dataset.postVideoSrc || '';
  const inlinePoster = isVideoPosterDataUrl(video.dataset.postVideoPoster) ? video.dataset.postVideoPoster : '';
  const storedSource = !inlinePoster && getStoredPoster ? publicVideoSourceUrl(source) : '';
  const hasPoster = Boolean(inlinePoster || storedSource);
  let posterAttempt = 0;
  let mediaReady = false;
  let playbackStarted = false;
  let sourceReleased = false;
  let resumeAt = null;
  let playbackRequest = 0;
  let playingInForeground = false;
  let resumeOnForeground = false;
  video.setAttribute('disablepictureinpicture', '');
  video.setAttribute('disableremoteplayback', '');
  video.setAttribute('x-webkit-airplay', 'deny');
  const videoTabIndex = video.getAttribute('tabindex');
  const active = () => !signal.aborted && wrapper.isConnected;

  function setState(state, text = LOADING_MESSAGE) {
    if (!active()) return;
    wrapper.dataset.previewState = state;
    status.hidden = state === 'ready';
    retry.hidden = state !== 'error';
    message.textContent = state === 'ready' ? '' : text;
  }

  function updateVideoState() {
    if (sourceReleased || video.readyState < 2 || video.seeking || !video.videoWidth) return;
    mediaReady = true;
    if (video.paused) video.preload = 'metadata';
    setState('ready');
  }

  function showPoster(image) {
    if (image) {
      image.className = 'post-video-preview__poster-image';
      image.alt = '';
      image.draggable = false;
      posterButton.replaceChildren(image, playIcon);
    } else if (!posterButton.contains(playIcon)) {
      posterButton.append(playIcon);
    }
    posterButton.disabled = false;
    posterButton.hidden = false;
    wrapper.dataset.posterVisible = 'true';
    video.tabIndex = -1;
  }

  function hidePoster() {
    const hadFocus = document.activeElement === posterButton;
    posterButton.hidden = true;
    delete wrapper.dataset.posterVisible;
    if (videoTabIndex === null) video.removeAttribute('tabindex');
    else video.setAttribute('tabindex', videoTabIndex);
    if (hadFocus && !video.error) video.focus({ preventScroll: true });
  }

  function showError() {
    if (sourceReleased) return;
    posterAttempt += 1;
    mediaReady = false;
    playbackStarted = false;
    hidePoster();
    setState('error', ERROR_MESSAGE);
  }

  async function preparePoster() {
    const attempt = ++posterAttempt;
    if (!hasPoster) return;
    try {
      const poster = inlinePoster || await getStoredPoster(storedSource);
      if (!active() || attempt !== posterAttempt || playbackStarted || video.error) return;
      if (!isVideoPosterDataUrl(poster)) throw new Error('Poster unavailable');
      // Keep the decoded JPEG visible independently of the native media layer.
      // WebKit can defer drawing its own poster even after the JPEG has loaded.
      video.poster = poster;
      const image = await preparePosterImage(poster);
      if (!active() || attempt !== posterAttempt || playbackStarted || video.error) return;
      showPoster(image);
      setState('ready');
    } catch {
      // A missing or invalid thumbnail must never prevent the actual video loading.
      if (active() && attempt === posterAttempt && !sourceReleased && !mediaReady && !video.error) {
        video.removeAttribute('poster');
        video.preload = 'auto';
      }
    }
  }

  function releaseSources() {
    sourceReleased = true;
    video.pause();
    video.removeAttribute('src');
    for (const element of sourceElements) element.removeAttribute('src');
    video.load();
  }

  function attachSources() {
    sourceReleased = false;
    video.preload = inlinePoster ? 'metadata' : 'auto';
    // The first-frame fragment is useful for initial previews, but WebKit can
    // seek back to it while a restored playback position is being applied.
    const playbackSource = (url) => resumeAt > 0.033 ? url.replace(/#t=0\.033$/, '') : url;
    for (const element of sourceElements) element.src = playbackSource(element.dataset.postVideoSrc);
    if (video.dataset.postVideoSrc) video.src = playbackSource(video.dataset.postVideoSrc);
    else if (sourceElements.length) video.load();
    else showError();
  }

  function restorePlaybackPosition() {
    if (resumeAt === null || sourceReleased) return;
    try {
      // Setting currentTime before metadata is available preserves the user gesture.
      // Retry when metadata arrives if the media engine could not apply it yet.
      video.currentTime = Number.isFinite(video.duration)
        ? Math.min(resumeAt, video.duration) : resumeAt;
      if (video.readyState >= 1) resumeAt = null;
    } catch {
      // Metadata may not be ready yet.
    }
  }

  function setResumeOnForeground(shouldResume) {
    resumeOnForeground = shouldResume;
    if (shouldResume) video.dataset.postVideoResumeOnForeground = 'true';
    else delete video.dataset.postVideoResumeOnForeground;
  }

  function releaseForBackground() {
    playbackRequest += 1;
    if (!sourceReleased) {
      const wasPlaying = !video.paused || playingInForeground;
      setResumeOnForeground(!video.ended && !video.error && (resumeOnForeground || wasPlaying));
      playingInForeground = false;
      if (!playbackStarted || video.ended) resumeAt = null;
      else if (video.readyState >= 1 || resumeAt === null) resumeAt = video.currentTime || 0;

      // The unloaded media element would otherwise lose its aspect ratio and
      // visible frame. Retain a still image in the page until the user plays it.
      const { videoWidth, videoHeight } = video;
      if (videoWidth && videoHeight) {
        const width = video.getBoundingClientRect().width;
        if (width > 0) wrapper.style.width = `${width}px`;
        video.style.aspectRatio = `${videoWidth} / ${videoHeight}`;
      }
      if (video.readyState >= 2 && videoWidth && videoHeight) {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 768 / Math.max(videoWidth, videoHeight));
        canvas.width = Math.max(1, Math.round(videoWidth * scale));
        canvas.height = Math.max(1, Math.round(videoHeight * scale));
        try {
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
          showPoster(canvas);
        } catch {
          // Keep the existing poster when a frame is not available yet.
        }
      }
      showPoster();
      setState('ready');
      mediaReady = false;
      releaseSources();
    } else if (!video.paused) {
      releaseSources();
    }
    releaseSiteMediaSession();
  }

  function clearDetachedLayout() {
    wrapper.style.removeProperty('width');
    video.style.removeProperty('aspect-ratio');
  }

  ['loadeddata', 'seeked', 'canplay'].forEach((event) => {
    video.addEventListener(event, updateVideoState, { signal });
  });
  video.addEventListener('loadedmetadata', restorePlaybackPosition, { signal });
  function stopBackgroundPlayback() {
    if (!isBgmPlaybackForeground()) {
      releaseForBackground();
      return true;
    }
    // A delayed media event from the previous playback can arrive after return.
    // Stop that video locally without disturbing any new foreground audio.
    if (sourceReleased) {
      if (!video.paused) releaseSources();
      return true;
    }
    return false;
  }

  video.addEventListener('play', () => {
    if (stopBackgroundPlayback()) return;
    playbackStarted = true;
    playingInForeground = true;
    configureBgmPlaybackSession();
  }, { signal });
  video.addEventListener('playing', () => {
    if (stopBackgroundPlayback()) return;
    playbackStarted = true;
    playingInForeground = true;
    setResumeOnForeground(false);
    clearDetachedLayout();
    hidePoster();
    updateVideoState();
  }, { signal });
  video.addEventListener('pause', () => {
    if (!sourceReleased && video.paused && isBgmPlaybackForeground()) {
      if (playingInForeground) setResumeOnForeground(false);
      playingInForeground = false;
    }
  }, { signal });
  video.addEventListener('ended', () => {
    playingInForeground = false;
    setResumeOnForeground(false);
  }, { signal });
  video.addEventListener('error', () => {
    if (sourceReleased) return;
    playingInForeground = false;
    setResumeOnForeground(false);
    showError();
  }, { signal });

  async function playVideo({ automatic = false, retry = false } = {}) {
    if (!active() || !isBgmPlaybackForeground()) return;
    const request = ++playbackRequest;
    posterButton.disabled = true;
    playbackStarted = true;
    try {
      configureBgmPlaybackSession();
      if (sourceReleased) {
        attachSources();
        restorePlaybackPosition();
      }
      // Reveal the native player on the user's play gesture while the poster
      // remains over it until a frame is playing.
      wrapper.dataset.posterVisible = 'starting';
      await video.play();
      if (!isBgmPlaybackForeground()) {
        releaseForBackground();
        return;
      }
      if (request === playbackRequest && !video.paused) setResumeOnForeground(false);
    } catch (error) {
      if (!active() || request !== playbackRequest || sourceReleased) return;
      if (automatic && !retry && resumeOnForeground &&
          (error?.name === 'AbortError' || error?.name === 'NotAllowedError')) {
        // Older native shells announce foreground shortly before WebKit
        // unsuspends its media. Retry once while this play request is current.
        window.setTimeout(() => {
          if (request === playbackRequest && resumeOnForeground && active() && isBgmPlaybackForeground()) {
            void playVideo({ automatic: true, retry: true });
          }
        }, 250);
        return;
      }
      if (automatic) {
        // Browser autoplay restrictions can still block playback when a tab
        // returns. Keep the in-app play button and the saved offset available.
        setResumeOnForeground(false);
        playingInForeground = false;
        if (video.readyState >= 1) resumeAt = video.currentTime;
        showPoster();
        setState('ready');
        releaseSources();
        window.dispatchEvent(new Event('mallin:post-video-background-resume-failed'));
      } else if (!video.error) {
        clearDetachedLayout();
        hidePoster();
        if (!mediaReady) setState('loading');
      }
    }
  }

  posterButton.addEventListener('click', () => void playVideo(), { signal });
  retry.addEventListener('click', () => {
    if (!isBgmPlaybackForeground()) return;
    setState('loading');
    mediaReady = false;
    playbackStarted = false;
    if (sourceReleased) attachSources();
    else {
      video.preload = inlinePoster ? 'metadata' : 'auto';
      video.load();
    }
    void preparePoster();
  }, { signal });
  const resumePreviewForForeground = () => {
    if (!sourceReleased || !isBgmPlaybackForeground()) return;
    if (resumeOnForeground) {
      void playVideo({ automatic: true });
      return;
    }
    // Videos that were manually paused stay paused. A video that had not
    // started can continue loading its preview in the foreground.
    if (playbackStarted) return;
    if (posterButton.querySelector('.post-video-preview__poster-image')) return;
    clearDetachedLayout();
    hidePoster();
    setState('loading');
    attachSources();
    restorePlaybackPosition();
    void preparePoster();
  };
  const onVisibilityChange = () => {
    if (isBgmPlaybackForeground()) resumePreviewForForeground();
    else releaseForBackground();
  };
  document.addEventListener('visibilitychange', onVisibilityChange, { signal });
  window.addEventListener('mallin:app-backgrounded', releaseForBackground, { signal });
  window.addEventListener('mallin:app-foregrounded', resumePreviewForForeground, { signal });
  window.addEventListener('pagehide', releaseForBackground, { signal });
  window.addEventListener('pageshow', resumePreviewForForeground, { signal });
  window.addEventListener('mallin:personal-bgm-play', (event) => {
    if (event.detail?.state !== 'request' || !resumeOnForeground) return;
    // Starting a different track while the video is restoring supersedes the
    // pending video (the normal BGM watcher pauses already-playing videos).
    playbackRequest += 1;
    setResumeOnForeground(false);
    playingInForeground = false;
    if (!sourceReleased) {
      if (video.readyState >= 1) resumeAt = video.currentTime;
      showPoster();
      releaseSources();
    }
  }, { signal });
  signal.addEventListener('abort', () => {
    playbackRequest += 1;
    setResumeOnForeground(false);
    if (!sourceReleased) releaseSources();
  }, { once: true });

  // Start the small first-frame image and the video metadata as soon as the post is rendered.
  // For sources with no independent poster, decode the first frame eagerly.
  void preparePoster();
  if (isBgmPlaybackForeground()) {
    attachSources();
    updateVideoState();
  } else {
    releaseForBackground();
  }
}

function bindVideoIframe(iframe, signal) {
  const originalSrc = iframe.getAttribute('src');
  if (!originalSrc) return;
  const url = new URL(originalSrc, window.location.href);
  const hosts = ['youtube.com', 'www.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'];
  if (!hosts.includes(url.hostname) || !url.pathname.startsWith('/embed/')) return;
  url.searchParams.set('autoplay', '0');
  iframe.allow = iframe.allow.split(';').map((value) => value.trim())
    .filter((value) => !['autoplay', 'picture-in-picture'].includes(value)).join('; ');

  const placeholder = document.createComment('video iframe');
  const detachIframe = () => {
    if (!iframe.isConnected) return;
    // Embedded YouTube playback is in a different origin. Removing the frame's
    // document is the reliable way to end its playback on app exit.
    iframe.replaceWith(placeholder);
    iframe.removeAttribute('src');
  };
  const release = () => {
    detachIframe();
    releaseSiteMediaSession();
  };
  const restore = () => {
    if (!placeholder.isConnected || !isBgmPlaybackForeground()) return;
    iframe.src = url.href;
    placeholder.replaceWith(iframe);
  };
  document.addEventListener('visibilitychange', () => {
    if (isBgmPlaybackForeground()) restore();
    else release();
  }, { signal });
  window.addEventListener('mallin:app-backgrounded', release, { signal });
  window.addEventListener('mallin:app-foregrounded', restore, { signal });
  window.addEventListener('pagehide', release, { signal });
  window.addEventListener('pageshow', restore, { signal });
  signal.addEventListener('abort', detachIframe, { once: true });
  if (!isBgmPlaybackForeground()) release();
}

export function bindPostVideoPreviews(root, signal, getStoredPoster) {
  root?.querySelectorAll('video').forEach((video) => bindVideo(video, signal, getStoredPoster));
  root?.querySelectorAll('iframe').forEach((iframe) => bindVideoIframe(iframe, signal));
}
