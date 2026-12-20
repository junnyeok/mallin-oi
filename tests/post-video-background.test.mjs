import assert from 'node:assert/strict';
import test from 'node:test';
import { bindPostVideoPreviews } from '../assets/js/modules/post-video-preview.js';

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.style = { removeProperty() {} };
    this.isConnected = true;
  }
  append(...nodes) {
    this.children.push(...nodes);
    for (const node of nodes) {
      node.parentElement = this;
      node.isConnected = true;
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  replaceWith(node) {
    const parent = this.parentElement;
    parent.children.splice(parent.children.indexOf(this), 1, node);
    node.parentElement = parent;
    node.isConnected = true;
    this.isConnected = false;
  }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => {
      const match = selector === '.post-video-preview__poster-image'
        ? child.className === 'post-video-preview__poster-image'
        : selector === 'source[data-post-video-src]'
          ? child.tag === 'source' && child.dataset.postVideoSrc
          : child.tag === selector;
      return [...(match ? [child] : []), ...child.querySelectorAll(selector)];
    });
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  contains(node) { return this.children.includes(node); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  get src() { return this.getAttribute('src'); }
  set src(value) { this.setAttribute('src', value); }
  getBoundingClientRect() { return { width: 340 }; }
  getContext() { return { drawImage() {} }; }
  focus() {}
}

test('post videos release media and keep their manual resume position when the app leaves the foreground', async (t) => {
  const window = new EventTarget();
  window.location = { href: 'https://mallin-oi.com/post.html' };
  window.navigator = {
    audioSession: { type: 'playback' },
    mediaSession: { metadata: { title: 'Video' }, playbackState: 'playing', setActionHandler() {}, setPositionState() {} },
  };
  const document = new EventTarget();
  document.visibilityState = 'visible';
  document.createElement = (tag) => new Element(tag);
  document.createComment = () => new Element('comment');

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  globalThis.window = window;
  globalThis.document = document;
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  const root = new Element('main');
  const video = new Element('video');
  const source = new Element('source');
  source.dataset.postVideoSrc = 'https://mallin-oi.com/clip.mp4#t=0.033';
  video.append(source);
  Object.assign(video, {
    currentTime: 0, paused: true, readyState: 0, videoWidth: 640, videoHeight: 360, duration: 120,
    pause() { this.paused = true; },
    load() { this.currentTime = 0; this.readyState = 0; },
    async play() {
      this.paused = false;
      this.readyState = 4;
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('play'));
      this.dispatchEvent(new Event('playing'));
    },
  });
  const embed = new Element('iframe');
  embed.src = 'https://www.youtube.com/embed/test?autoplay=1';
  embed.allow = 'autoplay; picture-in-picture; encrypted-media';
  root.append(video, embed);
  const controller = new AbortController();

  bindPostVideoPreviews(root, controller.signal);
  assert.equal(source.src, source.dataset.postVideoSrc);
  await video.play();
  video.currentTime = 24.5;

  window.__MALLINOI_SITE_BACKGROUND__ = true;
  window.dispatchEvent(new Event('mallin:app-backgrounded'));
  assert.equal(video.paused, true);
  assert.equal(source.src, null);
  assert.equal(root.querySelector('iframe'), null);
  assert.equal(window.navigator.audioSession.type, 'auto');
  assert.equal(window.navigator.mediaSession.metadata, null);
  assert.equal(window.navigator.mediaSession.playbackState, 'none');
  const poster = video.parentElement.children.find((element) => element.tag === 'button');
  assert.equal(poster.hidden, false);

  // The video remains unloaded until the user starts it again.
  window.__MALLINOI_SITE_BACKGROUND__ = false;
  window.dispatchEvent(new Event('mallin:app-foregrounded'));
  assert.equal(video.paused, true);
  assert.equal(source.src, null);
  assert.equal(new URL(embed.src).searchParams.get('autoplay'), '0');

  // A stale play event after return must not reset the document's new audio session.
  window.navigator.audioSession.type = 'playback';
  window.navigator.mediaSession.metadata = { title: 'New BGM' };
  video.dispatchEvent(new Event('playing'));
  assert.equal(window.navigator.audioSession.type, 'playback');
  assert.deepEqual(window.navigator.mediaSession.metadata, { title: 'New BGM' });

  poster.dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 24.5);
  assert.equal(source.src, 'https://mallin-oi.com/clip.mp4');
  assert.equal(poster.hidden, true);

  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(video.paused, true);
  assert.equal(source.src, null);
  assert.equal(window.navigator.audioSession.type, 'auto');
  controller.abort();
});
