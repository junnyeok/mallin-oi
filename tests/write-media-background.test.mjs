import assert from 'node:assert/strict';
import test from 'node:test';
import { bindWriteMediaLifecycle, cloneWriteEditorContent, getWriteEditorHtml } from '../assets/js/modules/write-media-lifecycle.js';

class MediaNode {
  constructor(tag, attributes = []) {
    this.tag = tag;
    this.attrs = new Map(attributes);
    this.paused = true;
    this.readyState = 4;
    this.duration = 60;
    this.currentTime = 15;
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttributeNames() { return [...this.attrs.keys()]; }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  setAttribute(name, value) { this.attrs.set(name, value); }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  closest(tag) { return this.tag === tag ? this : this.parentVideo || null; }
  querySelectorAll(selector) { return selector === 'source' && this.source ? [this.source] : []; }
  pause() { this.paused = true; }
  async play() { this.paused = false; this.readyState = 4; }
  load() { this.currentTime = 0; this.readyState = 0; }
  clone() { return new MediaNode(this.tag, this.attrs); }
  get html() {
    return `<${this.tag}${[...this.attrs].map(([name, value]) => ` ${name}="${value}"`).join('')}>`;
  }
}

class Editor extends EventTarget {
  constructor(nodes) { super(); this.nodes = nodes; }
  contains(node) { return this.nodes.includes(node); }
  querySelectorAll(selector) {
    return selector === 'video, video source, iframe' ? this.nodes : this.nodes.filter((node) => node.tag === selector);
  }
  cloneNode() { return new Editor(this.nodes.map((node) => node.clone())); }
  get innerHTML() { return this.nodes.map((node) => node.html).join(''); }
}

test('write editor resumes active media without changing serialized content or restarting manually paused media', async (t) => {
  const original = { window: globalThis.window, document: globalThis.document, MutationObserver: globalThis.MutationObserver };
  const window = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  window.navigator = { audioSession: { type: 'playback' } };
  globalThis.window = window;
  globalThis.document = document;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });

  const video = new MediaNode('video', [['controls', ''], ['autoplay', ''], ['src', '/clip.mp4']]);
  video.paused = false;
  const iframe = new MediaNode('iframe', [['title', 'clip'], ['src', 'https://www.youtube.com/embed/test?autoplay=1']]);
  const editor = new Editor([video, iframe]);
  const before = editor.innerHTML;
  bindWriteMediaLifecycle(editor);

  window.__MALLINOI_SITE_BACKGROUND__ = true;
  window.dispatchEvent(new Event('mallin:app-backgrounded'));
  assert.equal(video.paused, true);
  assert.equal(video.readyState, 0);
  assert.equal(video.getAttribute('src'), '');
  assert.equal(iframe.getAttribute('src'), 'about:blank');
  assert.equal(window.navigator.audioSession.type, 'auto');
  assert.equal(getWriteEditorHtml(editor), before);
  assert.equal(cloneWriteEditorContent(editor).innerHTML, before);

  window.__MALLINOI_SITE_BACKGROUND__ = false;
  window.dispatchEvent(new Event('mallin:app-foregrounded'));
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 15);
  assert.equal(video.getAttribute('src'), '/clip.mp4');
  assert.equal(video.hasAttribute('autoplay'), false);
  assert.equal(new URL(iframe.getAttribute('src')).searchParams.get('autoplay'), '0');
  assert.equal(getWriteEditorHtml(editor), before);

  await Promise.resolve();
  // Another background/foreground cycle must keep the original serialized URL and a manual pause.
  video.pause();
  window.__MALLINOI_SITE_BACKGROUND__ = true;
  window.dispatchEvent(new Event('mallin:app-backgrounded'));
  window.__MALLINOI_SITE_BACKGROUND__ = false;
  window.dispatchEvent(new Event('mallin:app-foregrounded'));
  assert.equal(getWriteEditorHtml(editor), before);
  assert.equal(video.currentTime, 15);
  assert.equal(video.paused, true);
});
