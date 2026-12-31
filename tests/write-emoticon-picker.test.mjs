import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('assets/js/modules/write.js');
const pickerSource = source.slice(source.indexOf('function initWriteEmoticonPicker('), source.indexOf('\nfunction saveCurrentSelectionRange()'));

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ handler, options });
    },
    dispatch(type, event = {}) {
      for (const { handler, options } of listeners.get(type) || []) {
        if (!options.signal?.aborted) handler(event);
      }
    },
  };
}

function makeHarness() {
  const document = { ...eventTarget(), activeElement: null };
  const editor = { isConnected: true, contains: node => node === editor, blur() { document.activeElement = null; } };
  const attrs = new Map();
  const toggle = { ...eventTarget(), disabled: true, contains: node => node === toggle, setAttribute(key, value) { attrs.set(key, value); }, focus() { document.activeElement = toggle; } };
  const panel = { ...eventTarget(), hidden: true, querySelectorAll: () => [], contains: node => node === panel };
  const content = { dataset: {}, innerHTML: '', replaceChildren() { this.innerHTML = ''; } };
  const window = eventTarget();
  let selectionSaves = 0;
  const requests = [], inserted = [], packs = [];
  const context = vm.createContext({ window, document, AbortController,
    console: { warn() {} },
    $: id => ({ '#writeEmoticonToggle': toggle, '#writeEmoticonPanel': panel, '#writeEmoticonContent': content })[id],
    getBodyEditor: () => editor, isEditorComposing: false,
    saveCurrentSelectionRange: () => { ++selectionSaves; },
    loadOwnedEmoticons: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    renderOwnedEmoticonPicker: (items, { emptyText }) => items.length ? items.map(item => item.emoticon_code).join(',') : emptyText,
    async showAuthoringEmoticonPicker(host, loadRows, { isCurrent }) {
      host.dataset.loadState = 'loading';
      host.innerHTML = '이모티콘을 불러오는 중이야';
      try {
        const rows = await loadRows();
        if (!isCurrent()) return;
        host.dataset.loadState = 'ready';
        host.innerHTML = rows.map(row => row.emoticon_code).join(',');
      } catch {
        if (!isCurrent()) return;
        host.dataset.loadState = 'error';
        host.innerHTML = '이모티콘을 불러오지 못했어.';
      }
    },
    selectLazyEmoticonPickerPack: (_, key) => packs.push(key),
    createInlineEmoticonNode: item => item,
    insertInlineNodeAtCaret: item => inserted.push(item),
  });
  vm.runInContext(pickerSource + '\ninitWriteEmoticonPicker({id: "test"});', context);
  return { document, window, editor, toggle, panel, content, attrs, requests, packs, inserted, get selectionSaves() { return selectionSaves; } };
}

test('본문 아래에 오른쪽 이모티콘 버튼이 하나 있고, 선택창은 그 다음 순서로 배치한다', () => {
  const html = read('write.html');
  assert.equal((html.match(/id="writeEmoticonToggle"/g) || []).length, 1);
  const toggle = html.match(/<button[^>]*id="writeEmoticonToggle"[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.match(toggle, /<img src="\.\/images\/good\.webp"/);
  const icon = readFileSync(new URL('../images/good.webp', import.meta.url));
  assert.equal(icon.toString('ascii', 8, 12), 'WEBP');
  assert.deepEqual(icon, readFileSync(new URL('../www/images/good.webp', import.meta.url)));
  assert.ok(html.indexOf('id="bodyEditor"') < html.indexOf('id="writeEmoticonToggle"'));
  assert.ok(html.indexOf('id="writeEmoticonToggle"') < html.indexOf('id="writeEmoticonPanel"'));
  assert.ok(html.indexOf('id="writeEmoticonPanel"') < html.indexOf('for="writeImage"'));
  const css = read('assets/css/main/write-main.css');
  assert.match(css, /\.write-emoticon-toggle\s*\{[^}]*align-self:\s*flex-end;/);
  assert.doesNotMatch(css, /--write-emoticon-(?:top|panel-top|editor-extra-height)|\.write-emoticon-toggle\s*\{[^}]*position:\s*absolute/);
  assert.doesNotMatch(source, /attachWriteEmoticonAnchor/);
  for (const path of ['write.html','assets/css/main/write-main.css','assets/js/modules/write.js','assets/js/modules/emoticons.js']) {
    assert.equal(read(path), read(`www/${path}`));
  }
});

test('장착팩을 가져오는 중에도 버튼을 누를 수 있고 커서를 읽기만 한다', async () => {
  const h = makeHarness();
  assert.equal(h.toggle.disabled, false);
  assert.equal(h.requests.length, 1);
  h.document.activeElement = h.editor;
  const event = { preventDefault() { assert.fail('정상 터치 클릭을 막으면 안 됨'); } };
  h.toggle.dispatch('pointerdown', event);
  assert.equal(h.selectionSaves, 1);
  h.toggle.dispatch('click');
  assert.equal(h.panel.hidden, false);
  assert.equal(h.attrs.get('aria-expanded'), 'true');
  assert.equal(h.document.activeElement, null);
  assert.match(h.content.innerHTML, /불러오는 중이야/);
  const item = { emoticon_code: 'free-1' };
  h.requests[0].resolve([item]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.content.innerHTML, 'free-1');
  h.panel.dispatch('click', { target: { closest: selector => selector.includes('select-emoticon"') ? { dataset: { emoticonCode: 'free-1' } } : null } });
  assert.deepEqual(h.inserted, [item]);
  assert.equal(h.panel.hidden, false);
  h.toggle.dispatch('click');
  assert.equal(h.panel.hidden, true);
  assert.equal(h.attrs.get('aria-expanded'), 'false');
});

test('조회 실패 후 다시 열면 재시도하고 페이지 이탈 후에는 응답을 무시한다', async () => {
  const h = makeHarness();
  h.toggle.dispatch('click');
  h.requests[0].reject(new Error('offline'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(h.content.innerHTML, /불러오지 못했어/);
  h.toggle.dispatch('click');
  h.toggle.dispatch('click');
  assert.equal(h.requests.length, 2);
  assert.match(h.content.innerHTML, /불러오는 중이야/);
  h.window.dispatch('mallin:before-pjax-swap');
  h.requests[1].resolve([{ emoticon_code: 'free-1' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(h.content.innerHTML, /불러오는 중이야/);
  h.window.dispatch('focus');
  assert.equal(h.requests.length, 2);
});


test('본문·댓글·답글의 이모티콘 선택 색상은 공통 테마를 따른다', () => {
  for (const name of ['write-main.css', 'post-main.css']) {
    const path = `assets/css/main/${name}`;
    const css = read(path);
    assert.doesNotMatch(css, /#b26bff|#faf5ff|rgba\(178,\s*107,\s*255/i);
    assert.match(css, /\.emoticon-picker__pack-tab\.is-active\s*\{[^}]*border-color:\s*var\(--color-primary\);[^}]*background:\s*var\(--color-primary-sub\);/);
    assert.match(css, /\.emoticon-picker__item\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/);
    assert.doesNotMatch(css, /\.emoticon-picker__item:hover\s*\{[^}]*border-color:/);
    assert.equal(css, read(`www/${path}`));
  }
});
