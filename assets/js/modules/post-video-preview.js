import { isVideoPosterDataUrl } from './video-upload-poster.js';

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
    if (video.readyState < 2 || video.seeking || !video.videoWidth) return;
    mediaReady = true;
    if (video.paused) video.preload = 'metadata';
    setState('ready');
  }

  function showPoster(image) {
    image.className = 'post-video-preview__poster-image';
    image.alt = '';
    image.draggable = false;
    posterButton.replaceChildren(image, playIcon);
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
      if (active() && attempt === posterAttempt && !mediaReady && !video.error) {
        video.removeAttribute('poster');
        video.preload = 'auto';
      }
    }
  }

  ['loadeddata', 'seeked', 'canplay'].forEach((event) => {
    video.addEventListener(event, updateVideoState, { signal });
  });
  video.addEventListener('play', () => { playbackStarted = true; }, { signal });
  video.addEventListener('playing', () => {
    playbackStarted = true;
    hidePoster();
    updateVideoState();
  }, { signal });
  video.addEventListener('error', showError, { signal });
  posterButton.addEventListener('click', async () => {
    posterButton.disabled = true;
    playbackStarted = true;
    try {
      // Reveal the native player on the user's play gesture while the poster
      // remains over it until a frame is playing.
      wrapper.dataset.posterVisible = 'starting';
      await video.play();
    } catch {
      if (!active() || video.error) return;
      hidePoster();
      if (!mediaReady) setState('loading');
    }
  }, { signal });
  retry.addEventListener('click', () => {
    setState('loading');
    mediaReady = false;
    playbackStarted = false;
    video.preload = inlinePoster ? 'metadata' : 'auto';
    video.load();
    void preparePoster();
  }, { signal });
  signal.addEventListener('abort', () => {
    video.pause();
    video.removeAttribute('src');
    for (const element of sourceElements) element.removeAttribute('src');
    video.load();
  }, { once: true });

  // Start the small first-frame image and the video metadata as soon as the post is rendered.
  // For sources with no independent poster, decode the first frame eagerly.
  video.preload = inlinePoster ? 'metadata' : 'auto';
  void preparePoster();
  for (const element of sourceElements) element.src = element.dataset.postVideoSrc;
  if (video.dataset.postVideoSrc) video.src = video.dataset.postVideoSrc;
  else if (sourceElements.length) video.load();
  else showError();
  updateVideoState();
}

export function bindPostVideoPreviews(root, signal, getStoredPoster) {
  root?.querySelectorAll('video').forEach((video) => bindVideo(video, signal, getStoredPoster));
}
