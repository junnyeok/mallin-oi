import { configureBgmPlaybackSession, isBgmPlaybackForeground, releaseSiteMediaSession } from './bgm-audio-session.js';

const editorSources = new WeakMap();
const MEDIA_SOURCES = 'video, video source, iframe';

function isYoutubeEmbed(src) {
  try {
    const url = new URL(src);
    return ['youtube.com', 'www.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']
      .includes(url.hostname) && url.pathname.startsWith('/embed/');
  } catch {
    return false;
  }
}

export function cloneWriteEditorContent(editor) {
  const clone = editor.cloneNode(true);
  const state = editorSources.get(editor);
  if (!state || (!state.sources.size && !state.autoplay.size)) return clone;

  // The live editor temporarily has empty media sources while backgrounded.
  // Serialize its original URLs without altering the draft or resuming playback.
  const originalNodes = editor.querySelectorAll(MEDIA_SOURCES);
  const clonedNodes = clone.querySelectorAll(MEDIA_SOURCES);
  originalNodes.forEach((node, index) => {
    const copy = clonedNodes[index];
    const saved = state.sources.get(node);
    if (saved && node.getAttribute('src') === saved.runtime) copy.setAttribute('src', saved.src);

    const autoplay = state.autoplay.get(node);
    if (autoplay && !node.hasAttribute('autoplay')) {
      const attributes = new Map(Array.from(copy.attributes, ({ name, value }) => [name, value]));
      attributes.set('autoplay', autoplay.value);
      for (const name of attributes.keys()) copy.removeAttribute(name);
      for (const name of autoplay.names) {
        if (!attributes.has(name)) continue;
        copy.setAttribute(name, attributes.get(name));
        attributes.delete(name);
      }
      for (const [name, value] of attributes) copy.setAttribute(name, value);
    }
  });
  return clone;
}

export function getWriteEditorHtml(editor) {
  if (!editor) return '';
  const state = editorSources.get(editor);
  return state && (state.sources.size || state.autoplay.size)
    ? cloneWriteEditorContent(editor).innerHTML : editor.innerHTML;
}

export function bindWriteMediaLifecycle(editor) {
  if (!editor) return;

  const controller = new AbortController();
  const { signal } = controller;
  const sources = new Map();
  const positions = new Map();
  const autoplay = new Map();
  const playingVideos = new Set();
  const resumeVideos = new Set();
  let playbackGeneration = 0;
  editorSources.set(editor, { sources, autoplay });
  let backgrounded = !isBgmPlaybackForeground();

  function suspendSource(node, placeholder) {
    const runtime = node.getAttribute('src');
    if (!runtime || runtime === placeholder) return false;
    const saved = sources.get(node);
    const src = saved?.runtime === runtime ? saved.src : runtime;
    sources.set(node, { src, runtime: placeholder, suspended: true });
    // Keep the existing attribute in place so its serialized order is unchanged.
    node.setAttribute('src', placeholder);
    return true;
  }

  function releaseMedia() {
    let hadMedia = false;
    for (const video of editor.querySelectorAll('video')) {
      hadMedia = true;
      if (video.hasAttribute('autoplay')) {
        autoplay.set(video, {
          value: video.getAttribute('autoplay'),
          names: video.getAttributeNames(),
        });
        video.removeAttribute('autoplay');
      }
      if (!sources.get(video)?.suspended &&
          !Array.from(video.querySelectorAll('source')).some((source) => sources.get(source)?.suspended)) {
        if (video.ended || video.error) resumeVideos.delete(video);
        else if (!video.paused || playingVideos.has(video)) resumeVideos.add(video);
      }
      playingVideos.delete(video);
      if (video.ended) positions.set(video, 0);
      else if (video.readyState >= 1 || !positions.has(video)) {
        positions.set(video, video.currentTime || 0);
      }
      video.pause();
      let released = suspendSource(video, '');
      for (const source of video.querySelectorAll('source')) {
        if (suspendSource(source, '')) released = true;
      }
      if (released) video.load();
    }
    for (const iframe of editor.querySelectorAll('iframe')) {
      if (!isYoutubeEmbed(iframe.getAttribute('src'))) continue;
      hadMedia = true;
      suspendSource(iframe, 'about:blank');
    }
    return hadMedia;
  }

  function suspend() {
    backgrounded = true;
    playbackGeneration += 1;
    if (releaseMedia()) releaseSiteMediaSession();
  }

  function restorePosition(video) {
    if (backgrounded || !positions.has(video)) return;
    try {
      const time = positions.get(video);
      video.currentTime = Number.isFinite(video.duration) ? Math.min(time, video.duration) : time;
      if (video.readyState >= 1) positions.delete(video);
    } catch {
      // Retry the seek when metadata becomes available.
    }
  }

  function resumeVideo(video, generation, retry = false) {
    if (generation !== playbackGeneration || backgrounded || !isBgmPlaybackForeground() ||
        !editor.contains(video) || !resumeVideos.has(video)) return;
    configureBgmPlaybackSession();
    void video.play().then(() => {
      if (generation === playbackGeneration && !backgrounded) resumeVideos.delete(video);
    }).catch((error) => {
      if (generation !== playbackGeneration || backgrounded) return;
      if (!retry && (error?.name === 'AbortError' || error?.name === 'NotAllowedError')) {
        // The native shell may still be unsuspending WebKit media.
        window.setTimeout(() => resumeVideo(video, generation, true), 250);
        return;
      }
      // Browser policy may reject the restart; preserve the in-app controls
      // and the restored position for manual playback.
      resumeVideos.delete(video);
    });
  }

  function restore() {
    if (!backgrounded || !isBgmPlaybackForeground()) return;
    backgrounded = false;
    const generation = ++playbackGeneration;
    const videos = new Set();
    for (const [node, saved] of sources) {
      if (!editor.contains(node) || node.getAttribute('src') !== saved.runtime) {
        sources.delete(node);
        continue;
      }
      if (!saved.suspended) continue;
      let runtime = saved.src;
      if (isYoutubeEmbed(saved.src)) {
        const url = new URL(saved.src);
        if (url.searchParams.has('autoplay') && url.searchParams.get('autoplay') !== '0') {
          url.searchParams.set('autoplay', '0');
          runtime = url.href;
        }
      }
      node.setAttribute('src', runtime);
      if (runtime === saved.src) sources.delete(node);
      else sources.set(node, { src: saved.src, runtime, suspended: false });
      const video = node.closest('video');
      if (video) videos.add(video);
    }
    for (const video of videos) {
      video.load();
      restorePosition(video);
      resumeVideo(video, generation);
    }
  }

  editor.addEventListener('loadedmetadata', (event) => {
    if (event.target.matches?.('video')) restorePosition(event.target);
  }, { capture: true, signal });
  for (const eventName of ['play', 'playing']) {
    editor.addEventListener(eventName, (event) => {
      const video = event.target;
      if (!video.matches?.('video')) return;
      if (backgrounded || !isBgmPlaybackForeground()) suspend();
      else {
        playingVideos.add(video);
        if (eventName === 'playing') resumeVideos.delete(video);
        configureBgmPlaybackSession();
      }
    }, { capture: true, signal });
  }
  editor.addEventListener('pause', (event) => {
    const video = event.target;
    if (!video.matches?.('video') || !video.paused || backgrounded || !isBgmPlaybackForeground()) return;
    if (playingVideos.delete(video)) resumeVideos.delete(video);
  }, { capture: true, signal });
  for (const eventName of ['ended', 'error']) {
    editor.addEventListener(eventName, (event) => {
      if (backgrounded || !isBgmPlaybackForeground()) return;
      playingVideos.delete(event.target);
      resumeVideos.delete(event.target);
    }, { capture: true, signal });
  }

  document.addEventListener('visibilitychange', () => {
    if (isBgmPlaybackForeground()) restore();
    else suspend();
  }, { signal });
  window.addEventListener('mallin:app-backgrounded', suspend, { signal });
  window.addEventListener('mallin:app-foregrounded', restore, { signal });
  window.addEventListener('pagehide', suspend, { signal });
  window.addEventListener('pageshow', restore, { signal });

  // File selection or edit hydration can finish after the app has gone inactive.
  const observer = new MutationObserver(() => {
    for (const node of sources.keys()) if (!editor.contains(node)) sources.delete(node);
    for (const video of positions.keys()) if (!editor.contains(video)) positions.delete(video);
    for (const video of autoplay.keys()) if (!editor.contains(video)) autoplay.delete(video);
    for (const video of playingVideos) if (!editor.contains(video)) playingVideos.delete(video);
    for (const video of resumeVideos) if (!editor.contains(video)) resumeVideos.delete(video);
    if (backgrounded || !isBgmPlaybackForeground()) suspend();
  });
  observer.observe(editor, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });

  window.addEventListener('mallin:before-pjax-swap', () => {
    observer.disconnect();
    controller.abort();
    // A same-site navigation must not reset the global BGM session.
    releaseMedia();
    editorSources.delete(editor);
  }, { once: true, signal });
  if (backgrounded) suspend();
}
