import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import { withVideoFirstFrame } from '../assets/js/modules/video-first-frame.js';

const source = await readFile('assets/js/modules/posts-ui.js', 'utf8');
const renderSource = source.slice(source.indexOf('function getSafePreviewUrl('), source.indexOf('function renderCareerBestCard('));
const bindSource = source.slice(source.indexOf('function releaseCareerBestVideo('), source.indexOf('function cleanupCareerBestCarousel('));
const escapeSource = source.slice(source.indexOf('function escapeHtml('), source.indexOf('function getDateParts('));

function mediaHarness(tagName, properties = {}) {
  const message = { textContent: '미리보기를 불러오는 중이야.' };
  const container = {
    dataset: { previewState: 'loading' },
    querySelector: () => message,
  };
  const media = Object.assign(new EventTarget(), {
    tagName,
    dataset: { careerBestVideoSrc: 'https://example.com/clip.mp4#t=0.033' },
    readyState: 0,
    seeking: false,
    complete: false,
    naturalWidth: 0,
    hidden: false,
    isConnected: true,
    loadCalls: 0,
    load() { this.loadCalls++; },
    removeAttribute(name) { delete this[name]; },
    closest: () => container,
    hasAttribute: (name) => Boolean(media[name]),
  }, properties);
  return { media, message, container };
}

function bindHarness(items, { intersectionObserver = true } = {}) {
  const observers = [];
  class Observer {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const listEl = {
    querySelectorAll(selector) {
      const matches = selector === '[data-career-best-video-src]'
        ? items.filter(({ media }) => media.tagName === 'VIDEO')
        : items;
      return matches.map(({ media }) => media);
    },
  };
  const controller = new AbortController();
  const context = vm.createContext({
    IntersectionObserver: intersectionObserver ? Observer : undefined,
    CAREER_BEST_PRELOAD_MARGIN: '900px 0px',
    CAREER_BEST_FRAME_MAX_SIZE: 768,
  });
  vm.runInContext(bindSource, context);
  context.bindCareerBestMedia(listEl, controller.signal);
  return { observer: observers[0], controller, listEl };
}

test('영상 미리보기는 불러오는 중으로 표시하고 첫 프레임만 요청한다', () => {
  const context = vm.createContext({ URL, window: { location: { origin: 'https://example.com' } }, withVideoFirstFrame });
  vm.runInContext(escapeSource + renderSource, context);
  const video = context.renderCareerBestMedia({ title: '영상', mediaItems: [{ type: 'video', url: '/clip.mp4' }] });
  assert.match(video, /data-preview-kind="video" data-preview-state="loading"/);
  assert.match(video, /미리보기를 불러오는 중이야\./);
  assert.match(video, /data-career-best-video-src="https:\/\/example\.com\/clip\.mp4#t=0\.033"/);
  assert.match(video, /preload="metadata"/);
  assert.doesNotMatch(video, /autoplay|미리보기를 표시할 수 없어/);
  const empty = context.renderCareerBestMedia({ title: '글', mediaItems: [] });
  assert.match(empty, /data-preview-state="empty"/);
  assert.match(empty, /미디어 없는 게시물/);
  assert.doesNotMatch(empty, /미리보기를 불러오는 중/);
});

test('순위 영역에 접근만 해도 아직 좌우로 넘어가지 않은 영상들이 함께 준비된다', () => {
  const first = mediaHarness('VIDEO');
  const third = mediaHarness('VIDEO');
  const { observer, listEl } = bindHarness([first, third]);
  assert.equal(observer.target, listEl);
  assert.equal(observer.options.rootMargin, '900px 0px');
  observer.callback([{ isIntersecting: false }]);
  assert.equal(first.media.src, undefined);
  assert.equal(third.media.src, undefined);
  observer.callback([{ isIntersecting: true }]);
  assert.equal(first.media.src, first.media.dataset.careerBestVideoSrc);
  assert.equal(third.media.src, third.media.dataset.careerBestVideoSrc);
  assert.equal(observer.disconnected, true);
});

test('영상에는 프레임이 준비될 때까지 로딩 문구가 표시되고 실제 오류일 때만 실패한다', () => {
  const video = mediaHarness('VIDEO');
  const { observer } = bindHarness([video]);
  observer.callback([{ isIntersecting: true }]);
  video.media.readyState = 1;
  video.media.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.container.dataset.previewState, 'loading');
  assert.equal(video.message.textContent, '미리보기를 불러오는 중이야.');
  video.media.readyState = 2;
  video.media.seeking = true;
  video.media.dispatchEvent(new Event('loadeddata'));
  assert.equal(video.container.dataset.previewState, 'loading');
  video.media.seeking = false;
  video.media.dispatchEvent(new Event('seeked'));
  assert.equal(video.container.dataset.previewState, 'ready');

  const failed = mediaHarness('VIDEO');
  bindHarness([failed]);
  failed.media.dispatchEvent(new Event('error'));
  assert.equal(failed.container.dataset.previewState, 'error');
  assert.equal(failed.message.textContent, '미리보기를 표시할 수 없어.');
  assert.equal(failed.media.hidden, true);
});

test('이미 로드된 이미지와 로딩 중인 이미지, 실패한 이미지를 각각 처리한다', () => {
  const cached = mediaHarness('IMG', { complete: true, naturalWidth: 320 });
  const pending = mediaHarness('IMG');
  const failed = mediaHarness('IMG', { complete: true });
  bindHarness([cached, pending, failed]);
  assert.equal(cached.container.dataset.previewState, 'ready');
  assert.equal(pending.container.dataset.previewState, 'loading');
  assert.equal(failed.container.dataset.previewState, 'error');
  pending.media.dispatchEvent(new Event('load'));
  assert.equal(pending.container.dataset.previewState, 'ready');
});

test('순위 페이지를 벗어나면 관찰을 중단하고 대기 중인 영상 로딩을 시작하지 않는다', () => {
  const video = mediaHarness('VIDEO');
  const { observer, controller } = bindHarness([video]);
  controller.abort();
  assert.equal(observer.disconnected, true);
  observer.callback([{ isIntersecting: true }]);
  assert.equal(video.media.src, undefined);
  video.media.dispatchEvent(new Event('error'));
  assert.equal(video.container.dataset.previewState, 'loading');
});

test('IntersectionObserver를 지원하지 않는 브라우저에서는 바로 첫 프레임을 준비한다', () => {
  const video = mediaHarness('VIDEO');
  bindHarness([video], { intersectionObserver: false });
  assert.equal(video.media.src, video.media.dataset.careerBestVideoSrc);
});


test('첫 프레임을 카드 내부 이미지로 유지하고 영상 요청을 중단한다', () => {
  const drawCalls = [];
  const canvas = {
    setAttribute() {},
    getContext: () => ({ drawImage: (...args) => drawCalls.push(args) }),
  };
  const video = mediaHarness('VIDEO', {
    videoWidth: 1920,
    videoHeight: 1080,
    className: 'career-best-card__media-el',
    ownerDocument: { createElement: () => canvas },
    requestVideoFrameCallback(callback) { this.frameCallback = callback; return 1; },
    cancelVideoFrameCallback() {},
    replaceWith(element) { this.replacement = element; },
  });
  const { observer } = bindHarness([video]);
  observer.callback([{ isIntersecting: true }]);
  video.media.readyState = 2;
  video.media.dispatchEvent(new Event('seeked'));
  assert.equal(video.container.dataset.previewState, 'ready');
  assert.equal(video.media.replacement, undefined);
  assert.ok(video.media.src);
  video.media.frameCallback();
  assert.equal(video.media.replacement, canvas);
  assert.equal(canvas.width, 768);
  assert.equal(canvas.height, 432);
  assert.equal(canvas.className, video.media.className);
  assert.deepEqual(drawCalls, [[video.media, 0, 0, 768, 432]]);
  assert.equal(video.media.src, undefined);
  assert.equal(video.media.loadCalls, 1);
  video.media.dispatchEvent(new Event('error'));
  assert.equal(video.container.dataset.previewState, 'ready');
});

test('프레임 복사가 지원되지 않는 영상도 준비된 플레이어로 미리보기할 수 있다', () => {
  const video = mediaHarness('VIDEO', {
    videoWidth: 1080,
    videoHeight: 1920,
    ownerDocument: { createElement: () => ({
      setAttribute() {},
      getContext: () => ({ drawImage() { throw new Error('canvas draw failed'); } }),
    }) },
    requestVideoFrameCallback(callback) { this.frameCallback = callback; return 1; },
    cancelVideoFrameCallback() {},
    replaceWith() { assert.fail('실패한 캔버스는 표시하지 않는다'); },
  });
  const { observer, controller } = bindHarness([video]);
  observer.callback([{ isIntersecting: true }]);
  video.media.readyState = 2;
  video.media.dispatchEvent(new Event('loadeddata'));
  assert.equal(video.container.dataset.previewState, 'ready');
  video.media.frameCallback();
  assert.ok(video.media.src);
  controller.abort();
  assert.equal(video.media.src, undefined);
  assert.equal(video.media.loadCalls, 1);
});


test('실제 표시된 프레임 콜백이 없거나 페이지를 벗어난 경우 영상 미리보기를 비우지 않는다', () => {
  const video = mediaHarness('VIDEO', {
    requestVideoFrameCallback(callback) { this.frameCallback = callback; return 42; },
    cancelVideoFrameCallback(id) { this.cancelledFrame = id; },
    replaceWith() { assert.fail('표시되지 않은 프레임으로 교체하지 않는다'); },
  });
  const { observer, controller } = bindHarness([video]);
  observer.callback([{ isIntersecting: true }]);
  video.media.readyState = 2;
  video.media.dispatchEvent(new Event('seeked'));
  assert.equal(video.container.dataset.previewState, 'ready');
  assert.ok(video.media.src);
  controller.abort();
  assert.equal(video.media.cancelledFrame, 42);
  video.media.frameCallback();
  assert.equal(video.media.src, undefined);
});
