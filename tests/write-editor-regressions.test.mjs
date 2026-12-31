import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/modules/write.js', import.meta.url), 'utf8');
const guardSource = source.slice(source.indexOf('function createWriteLeaveGuard('), source.indexOf('\nfunction navigateWithPjax('));

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(x => x !== fn)); },
    dispatch(type, event = {}) {
      event.stopImmediatePropagation = () => { event.stopped = true; };
      event.preventDefault = () => { event.defaultPrevented = true; };
      for (const fn of [...(listeners.get(type) || [])]) { fn(event); if (event.stopped) break; }
      return event;
    },
  };
}

function createHarness({ guarded = false, answer = true } = {}) {
  const tasks = [];
  const editor = { innerHTML: '' };
  const form = eventTarget();
  const window = eventTarget();
  const document = eventTarget();
  const entries = [{ url: '/study.html', state: { pjax: true } }, { url: '/write.html', state: { pjax: true } }];
  if (guarded) entries.push({ url: '/write.html', state: { pjax: true, __mallinWriteGuard: true } });
  let index = entries.length - 1;
  let renderedUrl = '/write.html';
  let confirms = 0;
  let observer;
  const location = { get href() { return 'https://mallin-oi.com' + entries[index].url; } };
  function traverse(delta) {
    tasks.push(() => {
      const next = index + delta;
      if (next < 0 || next >= entries.length) return;
      index = next;
      const event = window.dispatch('popstate', { state: entries[index].state });
      // The real router sees only popstate events the guard lets through.
      if (!event.stopped) renderedUrl = entries[index].url;
    });
  }
  window.location = location;
  window.history = {
    get state() { return entries[index].state; },
    pushState(state, _, href) { entries.splice(index + 1); entries.push({ state, url: new URL(href).pathname }); index++; },
    back() { traverse(-1); }, forward() { traverse(1); },
  };
  window.confirm = () => { confirms++; return answer; };
  const context = {
    window, document, URL,
    $: selector => selector === '#bodyEditor' ? editor : null,
    attachmentState: [], removedStoragePaths: new Set(),
    getWriteEditorHtml: element => element?.innerHTML || '',
    WRITE_LEAVE_MESSAGE: '글이 삭제됩니다. 이동하시겠습니까?', WRITE_HISTORY_GUARD_KEY: '__mallinWriteGuard',
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} disconnect() {} },
    setTimeout: fn => tasks.push(fn),
  };
  const guard = vm.runInNewContext(guardSource + '\ncreateWriteLeaveGuard', context)(form);
  return {
    guard, editor, entries,
    mutate(value) { editor.innerHTML = value; observer(); },
    input(value) { editor.innerHTML = value; form.dispatch('input'); },
    back() { window.history.back(); },
    flush() { for (let n = 0; tasks.length; n++) { assert.ok(n < 30, 'history must settle'); tasks.shift()(); } },
    get renderedUrl() { return renderedUrl; }, get url() { return entries[index].url; }, get confirms() { return confirms; },
  };
}

test('초기화 중 본문 변환은 뒤로가기용 방문 기록을 추가하지 않는다', () => {
  const h = createHarness();
  h.mutate('<p><br></p>');
  h.mutate('<p>불러온 수정 대상 글</p>');
  assert.equal(h.entries.length, 2);
  h.guard.resetBaseline();
  h.back(); h.flush();
  assert.equal(h.renderedUrl, '/study.html');
  assert.equal(h.confirms, 0);
});

test('작성 후 뒤로가기 확인은 이전 페이지까지 이동한다', () => {
  const h = createHarness();
  h.guard.resetBaseline();
  h.input('<p>한글 작성 중</p>');
  h.back(); h.flush();
  assert.equal(h.confirms, 1);
  assert.equal(h.url, '/study.html');
  assert.equal(h.renderedUrl, '/study.html');
});

test('새로고침으로 남은 보호 기록을 재사용하여 글쓰기 페이지가 중복되지 않는다', () => {
  const h = createHarness({ guarded: true });
  h.guard.resetBaseline(); h.input('<p>다시 작성</p>');
  assert.equal(h.entries.length, 3);
  h.back(); h.flush();
  assert.equal(h.renderedUrl, '/study.html');
  assert.equal(h.confirms, 1);
});

test('뒤로가기 취소는 본문과 작성 페이지를 유지하고 재시도할 수 있다', () => {
  const h = createHarness({ answer: false });
  h.guard.resetBaseline(); h.input('<p>보존할 본문</p>');
  for (let n = 0; n < 2; n++) {
    h.back(); h.flush();
    assert.equal(h.url, '/write.html');
    assert.equal(h.renderedUrl, '/write.html');
    assert.equal(h.editor.innerHTML, '<p>보존할 본문</p>');
    assert.equal(h.entries.length, 3);
  }
  assert.equal(h.confirms, 2);
});

test('작성 내용을 전부 지우고 뒤로가면 확인 없이 이전 페이지로 이동한다', () => {
  const h = createHarness();
  h.guard.resetBaseline(); h.input('본문'); h.input('');
  h.back(); h.flush();
  assert.equal(h.renderedUrl, '/study.html'); assert.equal(h.confirms, 0);
});

function listener(type, parameter) {
  const prefix = `editor.addEventListener('${type}', (${parameter}) => {`;
  const start = source.indexOf(prefix);
  assert.ok(start >= 0);
  // These handlers end before the next listener declaration.
  const end = source.indexOf('\n  });', start);
  return source.slice(start + prefix.length, end);
}

test('한글 조합 시작과 첫 입력에서 안내 문구를 즉시 숨기고 본문은 다시 쓰지 않는다', () => {
  let empty = true;
  const editor = { innerHTML: 'ㅎ', classList: { remove(name) { assert.equal(name, 'is-empty'); empty = false; } } };
  const context = vm.createContext({ editor, isEditorComposing: false, editorCompositionSequence: 0,
    updateEditorEmptyState(root) { empty = !root.innerHTML; },
    reconcileAttachmentStateWithEditor() { assert.fail('IME 중 DOM 변환 금지'); },
  });
  vm.runInContext(`(() => {${listener('compositionstart', '')}})()`, context);
  assert.equal(empty, false);
  empty = true;
  vm.runInContext(`((event) => {${listener('input', 'event')}})({isComposing:true})`, context);
  assert.equal(empty, false); assert.equal(editor.innerHTML, 'ㅎ');
  editor.innerHTML = '';
  vm.runInContext(`((event) => {${listener('input', 'event')}})({isComposing:true})`, context);
  assert.equal(empty, true);
});

test('사진 선택기를 닫은 뒤 본문 포커스가 이전 커서로 돌아가도 지정한 위치에 첨부한다', () => {
  const document = {};
  const text = '첫 문장. 다음 문장';
  const textNode = { nodeType: 3, getRootNode: () => document };
  const rangeAt = (offset) => ({
    startContainer: textNode,
    endContainer: textNode,
    commonAncestorContainer: textNode,
    startOffset: offset,
    cloneRange: () => rangeAt(offset),
  });
  let liveRange = rangeAt(1);
  let placedAt;
  const selection = {
    get rangeCount() { return liveRange ? 1 : 0; },
    getRangeAt: () => liveRange,
    removeAllRanges() { liveRange = null; },
    addRange(range) { liveRange = range; },
  };
  const editor = {
    contains: (node) => node === textNode,
    focus() {
      liveRange = rangeAt(1);
      vm.runInContext(`(() => {${listener('focusin', '')}})()`, context);
    },
  };
  const context = vm.createContext({
    $: (selector) => selector === '#bodyEditor' ? editor : null,
    document,
    Node: { DOCUMENT_NODE: 9 },
    window: { getSelection: () => selection },
    attachmentState: [],
    savedSelectionRange: liveRange,
    createLocalId: () => 'photo',
    createPreviewUrl: () => 'blob:photo',
    createInlineEmbedNode: (item) => ({ dataset: { mediaType: item.type } }),
    isAttachmentEmbedNode: (node) => node.dataset.mediaType === 'image',
    insertBlockAttachmentAtRange(root, range) {
      assert.equal(root, editor);
      placedAt = range.startOffset;
      return range;
    },
    refreshEditorToolbarState() {},
    syncBodyFromEditor() {},
  });
  const attachPhoto = vm.runInContext([
    source.slice(source.indexOf('function getBodyEditor('), source.indexOf('function initWriteEmoticonPicker(')),
    source.slice(source.indexOf('function saveCurrentSelectionRange('), source.indexOf('function getSelectionContainerElement(')),
    source.slice(source.indexOf('function insertNodeAtCaret('), source.indexOf('function createPreviewUrl(')),
    source.slice(source.indexOf('function insertAttachmentIntoEditor('), source.indexOf('function validateAttachment(')),
    '(file, range) => pushAttachment(file, "image", range)',
  ].join('\n'), context);
  const photo = { name: 'photo.jpg', type: 'image/jpeg', size: 200 };
  for (const beforePhoto of ['첫 문장.', '첫 문장. 다']) {
    attachPhoto(photo, rangeAt(beforePhoto.length));
    assert.equal(placedAt, beforePhoto.length);
    assert.equal(text.slice(0, placedAt), beforePhoto);
  }
});

test('게시글 첨부 사진 20MB, 파일 50MB, 영상 1GB 경계에서 1바이트 초과만 차단한다', () => {
  const validate = vm.runInNewContext([
    source.slice(source.indexOf('const IMAGE_MAX_BYTES'), source.indexOf('let attachmentState')),
    source.slice(source.indexOf('function formatBytes('), source.indexOf('function setAttachNotice(')),
    source.slice(source.indexOf('function validateAttachment('), source.indexOf('function bindAttachmentInputs(')),
    'validateAttachment',
  ].join('\n'));
  for (const [type, mb] of [['image', 20], ['file', 50], ['video', 1024]]) {
    const size = mb * 1024 ** 2;
    assert.equal(validate({ name: '경계', size }, type), '');
    assert.match(validate({ name: '초과', size: size + 1 }, type), /초과.*이하/);
  }
});

function createUploadHarness({ uploadOk = true, invalidUrl = false } = {}) {
  const owner = '258f1b87-6614-4ae5-86ab-331143c457e7';
  const key = `posts/${owner}/65066c75-b486-4ce0-8864-e1abceeb50f5.mp4`;
  const privateKey = key.replace(/^posts/, 'private-post');
  const videoUrl = `https://media.mallin-oi.com/post-video/${key.slice('posts/'.length)}`;
  const events = [];
  const supabase = {
    functions: {
      async invoke(name, { body }) {
        assert.equal(name, 'post-video-storage');
        assert.equal(body.action, 'remove');
        events.push([body.action, body]);
        return { data: { removed: body.paths } };
      },
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'post-assets');
        return {
          async upload(path) { events.push(['supabase-upload', path]); return {}; },
          getPublicUrl(path) { return { data: { publicUrl: `https://supabase.example/${path}` } }; },
          async remove(paths) { events.push(['supabase-remove', Array.from(paths)]); return {}; },
        };
      },
    },
  };
  const constants = source.slice(source.indexOf('const STORAGE_BUCKET ='), source.indexOf('const IMAGE_MAX_BYTES'));
  const helpers = source.slice(source.indexOf('function getPublicVideoContentType('),
    source.indexOf('function applyUploadedMediaToEditor('));
  const file = { name: 'sample.mov', type: '', size: 430 * 1024 ** 2 };
  const prepared = { name: 'sample.mp4', type: 'video/mp4', size: 160 * 1024 ** 2 };
  const api = vm.runInNewContext(`${constants}\n${helpers}\n({uploadSingleAttachment, hasR2VideoReference, removeStorageObjects})`, {
    supabase, URL, console,
    async prepareClip(sourceFile, onProgress) {
      assert.equal(sourceFile, file);
      events.push(['prepare', onProgress]);
      return { file: prepared, duration: 600 };
    },
    async uploadMedia(options) {
      events.push(['upload', options]);
      if (!uploadOk) throw Error('업로드 실패');
      if (options.scope === 'private-post') return { path: privateKey, url: 'https://private.example/?secret' };
      return { path: key, url: invalidUrl ? 'https://other.example/' : videoUrl };
    },
  });
  return { ...api, user: {id: owner}, key, privateKey, videoUrl, events, file, prepared };
}

test('공개 동영상은 압축한 파일과 길이를 전송하고 실제 재생 경로와 용량을 보관한다', async () => {
  const h = createUploadHarness();
  const writtenPaths = [];
  const progress = () => {};
  const result = await h.uploadSingleAttachment(h.user, {id: 'clip', type: 'video', file: h.file}, false, writtenPaths, progress);
  assert.deepEqual(h.events.map(([event]) => event), ['prepare', 'upload']);
  assert.equal(h.events[0][1], progress);
  const upload = h.events[1][1];
  assert.equal(upload.onProgress, progress);
  assert.equal(upload.file, h.prepared);
  assert.equal(upload.contentType, 'video/mp4');
  assert.equal(upload.duration, 600);
  assert.equal(upload.scope, 'post');
  assert.equal(upload.userId, h.user.id);
  assert.equal(result.fileName, h.prepared.name);
  assert.equal(result.mimeType, h.prepared.type);
  assert.equal(result.size, h.prepared.size);
  assert.equal(result.url, h.videoUrl);
  assert.equal(result.storage, 'r2');
  assert.equal(result.path, h.key);
  assert.deepEqual(writtenPaths, [h.key]);
});

test('일반 파일로 선택한 영상도 준비하고 비밀글에는 공개 주소나 서명 토큰을 남기지 않는다', async () => {
  const h = createUploadHarness();
  const publicVideo = await h.uploadSingleAttachment(h.user, {type: 'file', file: h.file}, false, []);
  assert.equal(publicVideo.storage, 'r2');
  assert.equal(publicVideo.type, 'video');
  const privateVideo = await h.uploadSingleAttachment(h.user, {type: 'video', file: h.file}, true, []);
  const photo = await h.uploadSingleAttachment(h.user, {
    type: 'image', file: {name: 'image.jpg', type: 'image/jpeg', size: 200},
  }, false, []);
  assert.equal(privateVideo.storage, 'private-r2');
  assert.equal(privateVideo.path, h.privateKey);
  assert.equal(privateVideo.url, './' + h.privateKey);
  assert(!JSON.stringify(privateVideo).includes('secret'));
  assert.equal(h.events[3][1].scope, 'private-post');
  assert.equal(photo.storage, undefined);
  assert.deepEqual(h.events.map(([event]) => event), ['prepare', 'upload', 'prepare', 'upload', 'supabase-upload']);
});

test('재생 주소가 본문 또는 첨부에 남아 있으면 비밀글로 전환하기 전 교체를 안내한다', async () => {
  const h = createUploadHarness();
  assert.equal(h.hasR2VideoReference([], `<video src="${h.videoUrl}"></video>`, ''), true);
  const original = {id: 'clip', type: 'video', url: h.videoUrl, path: h.key};
  assert.equal(h.hasR2VideoReference([original], '', ''), true);
  assert.equal(h.hasR2VideoReference([], '<p>Text</p>', ''), false);
  const result = await h.uploadSingleAttachment(h.user, original, false, []);
  assert.equal(result.storage, 'r2');
  assert.equal(h.events.length, 0);
});

test('실패한 업로드와 잘못된 재생 주소는 완료된 첨부로 기록하지 않는다', async () => {
  for (const options of [{uploadOk: false}, {invalidUrl: true}]) {
    const h = createUploadHarness(options);
    const writtenPaths = [];
    await assert.rejects(h.uploadSingleAttachment(h.user, {type: 'video', file: h.file}, false, writtenPaths), /업로드|영상 주소/);
    assert.deepEqual(writtenPaths, []);
  }
});

test('게시글 저장 실패 시 공개 R2와 Supabase 첨부를 각 저장소에서 중복 없이 정리한다', async () => {
  const h = createUploadHarness();
  const legacyPath = `${h.user.id}/test.jpg`;
  await h.removeStorageObjects([h.key, h.privateKey, legacyPath, h.key, legacyPath]);
  assert.deepEqual(h.events.map(([event]) => event), ['supabase-remove', 'remove']);
  assert.deepEqual(h.events[0][1], [legacyPath]);
  assert.deepEqual(Array.from(h.events[1][1].paths), [h.key]);
});
