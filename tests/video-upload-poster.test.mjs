import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { isVideoPosterDataUrl, MAX_VIDEO_POSTER_DATA_URL_LENGTH } from '../assets/js/modules/video-upload-poster.js';

const samplePoster = 'data:image/jpeg;base64,/9j/AAAA';

test('영상 미리보기는 길이와 JPEG 형식이 검증된 데이터 URL만 허용한다', () => {
  assert.equal(isVideoPosterDataUrl(samplePoster), true);
  for (const value of [
    samplePoster + '\n',
    samplePoster + '" onclick="alert(1)',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:image/jpeg;base64,abcd',
    samplePoster + 'A',
    samplePoster + 'A'.repeat(MAX_VIDEO_POSTER_DATA_URL_LENGTH),
    'https://example.com/preview.jpg',
  ]) {
    assert.equal(isVideoPosterDataUrl(value), false);
  }
});

const source = fs.readFileSync(new URL('../assets/js/modules/write.js', import.meta.url), 'utf8');
const persistSource = source.slice(source.indexOf('function buildPersistedBodyHtml('), source.indexOf('\nfunction focusEditor('));
const buildPersistedBodyHtml = vm.runInNewContext(`${persistSource}\nbuildPersistedBodyHtml`, {
  isVideoPosterDataUrl,
  removeEmptyNodesAroundAttachments() {},
  stripEmoticonCaretMarkers: (html) => html,
});

function makeVideoBody(existingPoster) {
  const attributes = new Map([['src', 'blob:local-video']]);
  if (existingPoster) attributes.set('poster', existingPoster);
  const video = { setAttribute: (key, value) => attributes.set(key, value) };
  const node = {
    classList: { remove() {} },
    querySelectorAll: () => [],
    getAttribute: () => 'clip',
    querySelector: (selector) => selector === 'video' ? video : null,
  };
  return {
    querySelectorAll: (selector) => selector === '.write-embed' ? [node] : [],
    get innerHTML() {
      return `<figure><video ${Array.from(attributes, ([key, value]) => `${key}="${value}"`).join(' ')}></video></figure>`;
    },
  };
}

const mediaItem = { id: 'clip', type: 'video', url: 'https://media.example/clip.mp4' };

test('첨부 영상 첫 화면은 보호된 본문에만 포함하고 첨부 메타데이터는 변경하지 않는다', () => {
  const items = [{ ...mediaItem }];
  const html = buildPersistedBodyHtml(makeVideoBody(), items, new Map([['clip', samplePoster]]));
  assert.ok(html.includes(`src="${mediaItem.url}"`));
  assert.ok(html.includes(`poster="${samplePoster}"`));
  assert.deepEqual(items, [mediaItem]);
});

test('본문 수정 시 기존 영상 미리보기를 보존하고 새 미리보기 실패는 게시를 막지 않는다', () => {
  const saved = buildPersistedBodyHtml(makeVideoBody(samplePoster), [mediaItem]);
  assert.ok(saved.includes(`poster="${samplePoster}"`));
  const missing = buildPersistedBodyHtml(makeVideoBody(), [mediaItem], new Map([['clip', '']]));
  assert.ok(missing.includes(`src="${mediaItem.url}"`));
  assert.ok(!missing.includes('poster='));
});
