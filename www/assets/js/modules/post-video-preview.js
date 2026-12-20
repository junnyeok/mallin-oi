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
    image.onload = resolve;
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
  video.replaceWith(wrapper);
  wrapper.append(video, status);

  const sourceElements = [...video.querySelectorAll('source[data-post-video-src]')];
  const source = video.dataset.postVideoSrc || sourceElements[0]?.dataset.postVideoSrc || '';
  const inlinePoster = isVideoPosterDataUrl(video.dataset.postVideoPoster) ? video.dataset.postVideoPoster : '';
  const storedSource = !inlinePoster && getStoredPoster ? publicVideoSourceUrl(source) : '';
  const hasPoster = Boolean(inlinePoster || storedSource);
  let posterAttempt = 0;
  let mediaReady = false;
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

  function showError() {
    mediaReady = false;
    setState('error', ERROR_MESSAGE);
  }

  async function preparePoster() {
    const attempt = ++posterAttempt;
    if (!hasPoster) return;
    try {
      const poster = inlinePoster || await getStoredPoster(storedSource);
      if (!active() || attempt !== posterAttempt || mediaReady) return;
      if (!isVideoPosterDataUrl(poster)) throw new Error('Poster unavailable');
      // An embedded JPEG can be drawn independently of the video's range requests.
      video.poster = poster;
      await preparePosterImage(poster);
      if (!active() || attempt !== posterAttempt || mediaReady) return;
      if (!video.error) setState('ready');
    } catch {
      // A missing or invalid thumbnail must never prevent the actual video loading.
      if (active() && attempt === posterAttempt && !mediaReady && !video.error) {
        video.removeAttribute('poster');
        video.preload = 'auto';
      }
    }
  }

  ['loadeddata', 'seeked', 'canplay', 'playing'].forEach((event) => {
    video.addEventListener(event, updateVideoState, { signal });
  });
  video.addEventListener('error', showError, { signal });
  retry.addEventListener('click', () => {
    setState('loading');
    mediaReady = false;
    video.preload = inlinePoster ? 'metadata' : 'auto';
    void preparePoster();
    video.load();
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
