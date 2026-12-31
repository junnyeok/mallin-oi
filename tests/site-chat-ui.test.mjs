import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = (path) =>
  readFile(new URL('../assets/js/modules/' + path + '.js', import.meta.url), 'utf8');
const withoutImports = (text) => text.replace(/^import .*;$/gm, '').replace(/^export /gm, '');

test('composer serializes stickers and line breaks without sending browser caret placeholders', async () => {
  const script = (await source('chat-composer')).replace(/^import [^;]+;/gm, '');
  const read = runInNewContext(withoutImports(script) + '\nreadContent', {
    Node: { TEXT_NODE: 3 },
    stripEmoticonCaretMarkers: (text) => text.replaceAll('\uFEFF', ''),
  });
  const text = (data) => ({ nodeType: 3, data });
  const group = (nodeName, ...childNodes) => {
    childNodes.forEach((child, index) => { child.previousSibling = childNodes[index - 1]; });
    return { nodeName, childNodes, lastChild: childNodes.at(-1) };
  };
  const image = { nodeName: 'IMG', dataset: { emoticonCode: 'cheer-1' } };
  assert.equal(read(group('DIV', group('BR'), text(''), text('\uFEFF'))), '');
  assert.equal(
    read(group('DIV', text('안녕 '), image, text('\uFEFF'), group('BR'), text('오이'))),
    '안녕 [emo:cheer-1]\n오이',
  );
  assert.equal(read(group('DIV', text('첫 줄'), group('DIV', text('다음 줄')))), '첫 줄\n다음 줄');
});

test('chat composer lets Enter insert a newline and counts it toward the draft limit', async () => {
  const script = (await source('chat-composer')).replace(/^import [^;]+;/gm, '');
  const bind = runInNewContext(withoutImports(script) + '\nbindChatComposer', {
    Node: { TEXT_NODE: 3 },
    stripEmoticonCaretMarkers: (text) => text,
    bindInlineEmoticonDeletion() {},
  });
  const doc = Object.assign(new EventTarget(), { getSelection: () => null });
  const text = { nodeType: 3, data: '가' };
  const editor = Object.assign(new EventTarget(), {
    ownerDocument: doc, childNodes: [text], lastChild: text,
  });
  let limitReached = 0;
  bind(editor, { onLimit: () => { limitReached++; } });
  const enter = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter' });
  assert.equal(editor.dispatchEvent(enter), true);
  for (const inputType of ['insertParagraph', 'insertLineBreak']) {
    const press = () => Object.assign(new Event('beforeinput', { cancelable: true }), { inputType });
    text.data = '가'.repeat(1999);
    assert.equal(editor.dispatchEvent(press()), true);
    text.data += '나';
    assert.equal(editor.dispatchEvent(press()), false);
  }
  assert.equal(limitReached, 2);
});

test('chat badge ignores a late response after sign-out or a more recent read', async () => {
  const window = new EventTarget();
  const document = new EventTarget();
  const badge = { parentElement: { closest: () => ({ setAttribute() {} }) } };
  document.getElementById = (id) => (id === 'chatNavBadge' ? badge : null);
  const requests = [];
  let user = { id: 'alice' },
    authChanged;
  const init = runInNewContext(withoutImports(await source('chat-badge')) + '\ninitChatBadge', {
    window,
    document,
    setInterval() {},
    setTimeout: (callback) => queueMicrotask(callback),
    getCurrentUser: async () => user,
    supabase: {
      auth: {
        onAuthStateChange(callback) {
          authChanged = callback;
        },
      },
      rpc: (name) =>
        new Promise((resolve) => {
          assert.equal(name, 'chat_unread');
          requests.push(resolve);
        }),
    },
  });
  const wait = () => new Promise((resolve) => setImmediate(resolve));
  init();
  await wait();
  requests.shift()({ data: 3 });
  await wait();
  assert.equal(badge.textContent, '3');
  window.dispatchEvent(new Event('mallin:chat-notified'));
  await wait();
  window.dispatchEvent(new CustomEvent('mallin:chat-count', { detail: { userId: 'alice', count: 0 } }));
  requests.shift()({ data: 4 });
  await wait();
  assert.equal(badge.hidden, true);
  window.dispatchEvent(new Event('focus'));
  await wait();
  user = null;
  authChanged('SIGNED_OUT');
  requests.shift()({ data: 12 });
  await wait();
  assert.equal(badge.textContent, '');
  assert.equal(badge.hidden, true);
});

test('chat list escapes user text and never renders executable avatar URLs', async () => {
  const { roomRow, memberRow } = runInNewContext(
    withoutImports(await source('chat-view')) + '\n({roomRow, memberRow})',
    {},
  );
  const person = { id: 'b', nickname: '<b>봄</b>', profile_image_url: 'javascript:alert(1)' };
  const row = roomRow(
    {
      id: 'r',
      kind: 'direct',
      members: [{ id: 'a' }, person],
      last_message: { body: '<img onerror="1">', sender_id: 'b', created_at: new Date().toISOString() },
      unread_count: 2,
    },
    'a',
  );
  assert.match(row, /안 읽은 메시지 2개/);
  assert.match(row, /&lt;img onerror=&quot;1&quot;&gt;/);
  for (const fragment of [row, memberRow(person, false, true)]) {
    assert.doesNotMatch(fragment, /<img|javascript:|<b>/);
    assert.match(fragment, /&lt;b&gt;봄&lt;\/b&gt;/);
  }
});

test('chat avatar and nickname links target the displayed member profile', async () => {
  const { contact, timeline } = runInNewContext(
    withoutImports(await source('chat-view')) + '\n({contact, timeline})',
    {
      publicProfileHref: (id) => '/profile.html?user=' + encodeURIComponent(id),
      renderTextWithEmoticons: (body) => body,
    },
  );
  const me = { id: 'me', nickname: '새싹오이' };
  const peer = { id: 'friend', nickname: '토마토 & 오이', profile_image_url: '/images/friend.png' };
  const room = { kind: 'direct', members: [me, peer] };
  assert.match(contact(room, me.id), /href="\/profile\.html\?user=friend"[\s\S]*<img[\s\S]*<h2>토마토 &amp; 오이<\/h2>[\s\S]*<\/a>$/);
  assert.match(contact({ kind: 'self', members: [me] }, me.id), /href="\/profile\.html\?user=me"/);

  const group = { ...room, kind: 'group', title: '산책 모임' };
  assert.doesNotMatch(contact(group, me.id), /href=/);
  const message = { id: 1, sender_id: peer.id, created_at: '2026-12-27T11:00:00Z', body: '안녕' };
  const groupMessage = timeline([message], group, me.id);
  assert.match(groupMessage, /class="ct-sender-avatar" href="\/profile\.html\?user=friend"/);
  assert.match(groupMessage, /class="ct-sender-name" href="\/profile\.html\?user=friend"/);
  const departedMessage = timeline([{ ...message, sender_id: 'former' }], group, me.id);
  assert.match(departedMessage, /이전 참여자/);
  assert.doesNotMatch(departedMessage, /href=/);
});

test('received receipts follow the timestamp, sent receipts precede it, and self chat has none', async () => {
  const timeline = runInNewContext(withoutImports(await source('chat-view')) + '\ntimeline', {
    renderTextWithEmoticons: String,
  });
  const incoming = { id: 1, sender_id: 'friend', created_at: '2026-12-27T11:00:00Z', body: '안녕' };
  const outgoing = { ...incoming, id: 2, sender_id: 'me' };

  for (const kind of ['group', 'direct']) {
    const rows = timeline([incoming, outgoing], { kind, members: [] }, 'me');
    const [receivedMeta, sentMeta] = Array.from(
      rows.matchAll(/<div class="ct-message-meta">(.*?)<\/div>/gs),
      ([, meta]) => meta,
    );
    assert.match(receivedMeta, /<time>.*<\/time>\s*<span class="ct-receipt" data-receipt-for="1" hidden>/);
    assert.match(sentMeta, /<span class="ct-receipt" data-receipt-for="2" hidden><\/span>\s*<time>/);
  }
  const self = timeline([outgoing], { kind: 'self', members: [] }, 'me');
  assert.doesNotMatch(self, /data-receipt-for=/);
});

const { addPage, formatBytes } = runInNewContext(
  withoutImports(await source('chat-history')) + '\n({addPage, formatBytes})',
);

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function firstChatView(initialUnread = 0) {
  const receiptData = deferred();
  const media = deferred();
  const digits = [];
  const requested = [];
  const view = {
    room: { id: 'room', kind: 'group', members: [{ id: 'me', last_read_id: 41 }] },
    initialUnread, messages: [], loaded: false,
  };
  const attributes = new Map();
  const loadingScreen = { hidden: false };
  const messages = { setAttribute: (name, value) => attributes.set(name, value), removeAttribute: (name) => attributes.delete(name) };
  const receipt = {
    dataset: { receiptFor: '42' },
    hidden: true,
    children: [],
    get textContent() { return this.children.map((child) => typeof child === 'string' ? child : child.textContent).join(''); },
    append(child) { child.parentElement = this; this.children.push(child); },
    replaceChildren(...children) {
      for (const child of this.children) if (typeof child !== 'string') child.parentElement = null;
      this.children = children;
    },
  };
  const feed = {
    scrollHeight: 100,
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll(selector) {
      if (selector === '[data-receipt-for]') return [receipt];
      if (selector === '.ct-receipt img') return receipt.children.filter((child) => child.src);
      return [];
    },
  };
  let deadline;
  const script = await source('chat');
  const load = runInNewContext([
    script.slice(script.indexOf('function setThreadLoading('), script.indexOf('function openRoom(')),
    script.slice(script.indexOf('function jump('), script.indexOf('async function refresh(')),
    'load',
  ].join('\n'), {
    active: view, current: () => true, feed, loadingScreen, addPage,
    user: { id: 'me' },
    $: (selector) => selector === '#ctMessages' ? messages : { querySelector: () => ({}) },
    markRead() {},
    timeline() {},
    albums: {
      render() {},
      prepareMedia(_view, inspected) {
        if (inspected.has(media)) return [];
        inspected.add(media);
        return [media.promise];
      },
    },
    request(name, args) {
      requested.push(name);
      if (name === 'chat_messages') return [{ id: 42 }];
      assert.equal(name, 'chat_receipt_counts');
      assert.equal(args.p_room_id, 'room');
      assert.deepEqual([...args.p_message_ids], [42]);
      return receiptData.promise;
    },
    document: {
      createElement(tag) {
        if (tag === 'span') return { textContent: '' };
        return {
          addEventListener() {},
          decode() {
            const decoded = deferred();
            digits.push({ src: this.src, ...decoded });
            return decoded.promise;
          },
        };
      },
    },
    withAssetVersion: (url) => url,
    addAttachments() {},
    notify: (error) => assert.fail(error),
    CHAT_MEDIA_WAIT_MS: 10_000,
    setTimeout(callback) { deadline = callback; return 1; },
    clearTimeout() { deadline = null; },
  });
  return {
    opening: load(view), view, loadingScreen, attributes, receipt, receiptData, media, digits, requested,
    expire: () => deadline(),
  };
}

const nextTurn = () => new Promise(setImmediate);

test('the first chat view waits for unread people counts and every digit to decode', async () => {
  const h = await firstChatView();
  await nextTurn();
  assert.deepEqual(h.requested, ['chat_messages', 'chat_receipt_counts']);
  h.media.resolve();
  await nextTurn();
  assert.equal(h.loadingScreen.hidden, false);
  assert.equal(h.attributes.get('aria-busy'), 'true');
  assert.deepEqual(h.digits, []);

  h.receiptData.resolve({ 42: 12 });
  await nextTurn();
  assert.deepEqual(h.digits.map(({ src }) => src), [
    './assets/images/chat-receipts/1.webp', './assets/images/chat-receipts/2.webp',
  ]);
  h.digits[0].resolve();
  await nextTurn();
  assert.equal(h.loadingScreen.hidden, false);
  assert.equal(h.view.loaded, false);

  h.digits[1].resolve();
  await h.opening;
  assert.equal(h.loadingScreen.hidden, true);
  assert.equal(h.attributes.has('aria-busy'), false);
  assert.equal(h.receipt.title, '아직 읽지 않은 사람 12명');
  assert.equal(h.receipt.children.filter((child) => child.src).length, 2);
  assert.equal(h.requested.filter((name) => name === 'chat_receipt_counts').length, 1);
});

test('unread rooms also warm digits that may appear after marking the room read', async () => {
  const h = await firstChatView(1);
  h.media.resolve();
  h.receiptData.resolve({ 42: 3 });
  await nextTurn();

  assert.deepEqual(h.digits.map(({ src }) => src), [...'01234567893'].map(
    (digit) => `./assets/images/chat-receipts/${digit}.webp`,
  ));
  const newDigit = h.digits[2];
  h.digits.filter((digit) => digit !== newDigit).forEach((digit) => digit.resolve());
  await nextTurn();
  assert.equal(h.loadingScreen.hidden, false);

  newDigit.resolve();
  await h.opening;
  assert.equal(h.loadingScreen.hidden, true);
  assert.ok(h.view.receiptDigitImages.has('2'));
});

test('unavailable first-view digit art falls back to the full count before reveal', async () => {
  for (const failure of ['decode', 'deadline']) {
    const h = await firstChatView();
    h.media.resolve();
    h.receiptData.resolve({ 42: 12 });
    await nextTurn();
    h.digits[0].resolve();
    if (failure === 'decode') h.digits[1].reject(new Error('digit unavailable'));
    else h.expire();

    await h.opening;
    assert.equal(h.loadingScreen.hidden, true);
    assert.deepEqual(h.receipt.children, ['12']);
  }
});

test('the first chat view ignores a receipt response that arrives after the loading deadline', async () => {
  const h = await firstChatView();
  h.media.resolve();
  await nextTurn();
  h.expire();
  await h.opening;
  assert.equal(h.loadingScreen.hidden, true);
  h.receiptData.resolve({ 42: 12 });
  await nextTurn();
  assert.equal(h.receipt.hidden, true);
  assert.deepEqual(h.digits, []);
});

const range = (start, length = 50) => Array.from({ length }, (_, i) => ({ id: (start + i) * 3 }));

test('older and newer pages keep at most 150 messages without assuming consecutive ids', () => {
  const view = { room: { last_message: { id: 366 * 3 } }, messages: [] };
  addPage(view, range(317), 'latest');
  const seen = new Set();
  for (let i = 317; i > 0; i -= 50) {
    const cursor = view.messages[0].id / 3;
    view.messages.forEach((row) => seen.add(row.id));
    addPage(view, range(Math.max(cursor - 50, 1), Math.min(cursor - 1, 50)), 'earlier');
    assert.ok(view.messages.length <= 150);
  }
  view.messages.forEach((row) => seen.add(row.id));
  assert.equal(seen.size, 366);
  assert.equal(view.more, false);
  assert.equal(view.newer, true);
  for (let i = 151; i <= 366; i += 50) {
    addPage(view, range(i, Math.min(50, 367 - i)), 'later');
    assert.equal(view.messages.length, 150);
    assert.equal(view.messages.at(-1).id, Math.min(366, i + 49) * 3);
  }
  assert.equal(view.more, true);
  assert.equal(view.newer, false);
  assert.deepEqual(view.messages, range(217, 150));
});

test('refresh merges overlapping pages once and drops a disconnected window after a long absence', () => {
  const view = { messages: range(1, 150) };
  addPage(view, range(102), 'latest');
  assert.deepEqual(view.messages, range(2, 150));
  addPage(view, range(5000), 'latest');
  assert.deepEqual(view.messages, range(5000));
  assert.equal(view.more, true);
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(12665), '12.4 KB');
  assert.equal(formatBytes(1024 ** 2), '1.0 MB');
});

test('open chat drops expired content at the server clock even if maintenance is delayed', async () => {
  const discard = runInNewContext(withoutImports(await source('chat-history')) + '\ndiscardExpired');
  const past = '2026-03-05T18:59:59Z',
    now = '2026-03-05T19:00:00Z',
    future = '2026-03-06T19:00:00Z';
  const view = {
    loaded: true,
    newer: true,
    more: true,
    messages: [
      { id: 1, expires_at: past },
      { id: 2, expires_at: now },
      {
        id: 3,
        expires_at: future,
        has_attachment: true,
        attachment: { expires_at: now, name: 'old.txt' },
      },
      {
        id: 4,
        expires_at: future,
        has_attachment: true,
        attachment: { expires_at: future, name: 'new.txt' },
      },
    ],
  };
  assert.equal(discard(view, now), true);
  assert.deepEqual(
    view.messages.map((m) => m.id),
    [3, 4],
  );
  assert.equal(view.messages[0].attachment, undefined);
  assert.equal(view.messages[0].has_attachment, true);
  assert.equal(view.messages[1].attachment.name, 'new.txt');
  assert.equal(discard(view, now), false);
  assert.equal(discard(view, future), true);
  assert.equal(view.messages.length, 0);
  assert(!view.more && !view.newer && !view.loaded);
});

test('chat file picker rejects empty, oversize and unsupported files; metadata never downloads bytes', async () => {
  const { fileError, addAttachments } = runInNewContext(
    withoutImports(await source('chat-files')) + '\n({fileError,addAttachments})',
  );
  for (const [name, mb] of [
    ['산책.JPG', 20],
    ['초대장.png', 20],
    ['문서.pdf', 50],
    ['백업.zip', 50],
    ['영상.MOV', 1024],
    ['영상.mp4', 1024],
    ['영상.webm', 1024],
  ]) {
    const size = mb * 1024 ** 2;
    assert.equal(fileError({ name, size }), '', name);
    assert(fileError({ name, size: size + 1 }), name);
  }
  for (const [name, size] of [
    ['사진.png', 0],
    ['../사진.txt', 5],
    ['사진.png.html', 40],
    ['invalid', 40],
    ['a\u202eb.pdf', 60],
  ]) {
    assert(fileError({ name, size }));
  }
  const messages = [{ id: 1 }, { id: 2, has_attachment: true }, { id: 3, has_attachment: true }];
  let calls = 0;
  const request = async (name, args) => {
    calls++;
    assert.equal(name, 'chat_attachments');
    assert.equal(args.p_room_id, 'room');
    assert.deepEqual(Array.from(args.p_message_ids), [2, 3]);
    return [{ message_id: 3, name: '오늘.txt' }];
  };
  await addAttachments(request, 'room', messages.slice(0, 1));
  await addAttachments(request, 'room', messages);
  assert.equal(calls, 1);
  assert.equal(messages[1].attachment, undefined);
  assert.equal(messages[2].attachment.name, '오늘.txt');
});

function roomTitleForm() {
  const fields = { input: { blur() {} }, button: { disabled: true }, '[role=alert]': {} };
  return { isConnected: true, querySelector: key => fields[key] };
}

test('chat room info leaves retention to the service and keeps participant controls', async () => {
  const close = {};
  const titleForm = roomTitleForm();
  const { defaultRoomName, roomName, contact, shell, memberRow } = runInNewContext(
    withoutImports(await source('chat-view')) + '\n({defaultRoomName, roomName, contact, shell, memberRow})',
    { publicProfileHref: (id) => '/profile.html?user=' + id },
  );
  const dialog = {
    querySelector: (selector) => ({
      '[data-cmd="close"]': close,
      '#ctSheetTitle': { focus() {} },
      '.ct-room-title': titleForm,
    })[selector],
    querySelectorAll: () => [],
    classList: { toggle() {} },
    addEventListener() {},
    removeAttribute() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const init = runInNewContext(withoutImports(await source('chat-sheet')) + '\ninitChatSheet', {
    defaultRoomName,
    icon: () => '',
    control: () => '<button data-cmd="close">닫기</button>',
    memberRow: (member) => '<li>' + member.nickname + '</li>',
  });
  const sheet = init(dialog, {
    userId: 'a',
    request: () => assert.fail('Room info does not request storage or history operations'),
  });
  sheet.info({ kind: 'group', members: [{ id: 'a', nickname: '새싹오이' }, { id: 'b', nickname: '오이소녀' }] });
  assert.match(dialog.innerHTML, /오이소녀/);
  assert.match(dialog.innerHTML, /참여자 초대/);
  assert.match(dialog.innerHTML, /채팅방 나가기/);
  assert.doesNotMatch(dialog.innerHTML, /대화 관리|내보내기|비우기/);
  assert.equal(sheet.manage, undefined);
  assert.equal(typeof sheet.admin, 'function');

  sheet.info({ kind: 'direct', members: [{ id: 'a', nickname: '새싹오이' }, { id: 'b', nickname: '오이소녀' }] });
  assert.match(dialog.innerHTML, /참여자 초대/);
  assert.match(dialog.innerHTML, /id="ctSheetTitle" tabindex="-1" autofocus/);
  assert.doesNotMatch(dialog.innerHTML, /두 사람만 볼 수|회원을 차단하면/);

  sheet.info({ kind: 'self', members: [{ id: 'a', nickname: '새싹오이' }] });
  assert.doesNotMatch(dialog.innerHTML, /참여자 초대/);

  const room = { id: 'g', kind: 'group', members: [], title: '함께', personal_title: '나의 <모임>' };
  assert.equal(roomName(room, 'a'), '나의 <모임>');
  assert.match(contact(room, 'a'), /나의 &lt;모임&gt;/);
  const saved = [];
  const editor = init(dialog, {
    userId: 'a',
    async request(name, args) { saved.push([name, args.p_room_id, args.p_title]); },
    async refresh() { saved.push('refresh'); },
  });
  editor.info(room);
  const title = titleForm.querySelector('input');
  assert.doesNotMatch(dialog.innerHTML, /나에게만 보여|ctTitleNote/);
  assert.equal(title.placeholder, '함께');
  assert.equal(title.value, room.personal_title);
  title.value = ' 바꾼 이름 ';
  title.oninput();
  await titleForm.onsubmit({ preventDefault() {} });
  assert.deepEqual(saved, [['chat_set_title', 'g', '바꾼 이름'], 'refresh']);
  assert.equal(dialog.open, false);
  assert.doesNotMatch(shell(), /ct-expiry|data-cmd="expiry"/);
  assert.doesNotMatch(shell(), /data-cmd="self"/);
  assert.match(memberRow({ id: 'b', nickname: '오이소녀' }, false), /data-member="b"\s+aria-label="오이소녀 더보기"/);
  assert.doesNotMatch(memberRow({ id: 'a', nickname: '새싹오이' }, true), /data-member=/);
});

test('new chat and invitations choose the correct room and participants', async () => {
  const focused = [];
  const conversations = [];
  const opened = [];
  const list = { isConnected: true, querySelectorAll: () => [] };
  const me = { id: 'a', nickname: '새싹오이' };
  const peer = { id: 'b', nickname: '오이소녀' };
  const elements = {
    '[data-cmd="close"]': {},
    '#ctSheetTitle': { focus: (options) => focused.push(options.preventScroll) },
    ul: list,
    '.ct-chips': {},
    input: { value: '', closest: () => ({}), focus: () => assert.fail('Search should only focus on user input') },
    '.ct-subject': {},
    '.ct-room-title': roomTitleForm(),
    '.ct-primary': {},
    '.ct-add': { addEventListener(event, handler) { this.activate = handler; } },
    '[role=alert]': {},
  };
  const dialog = {
    querySelector: (selector) => elements[selector],
    querySelectorAll: () => [],
    classList: { toggle() {} },
    addEventListener() {},
    removeAttribute() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const init = runInNewContext(withoutImports(await source('chat-sheet')) + '\ninitChatSheet', {
    setTimeout, clearTimeout,
    defaultRoomName: () => '기본 제목',
    search: () => '<input type="search">',
    control: () => '<button data-cmd="close">닫기</button>',
    memberRow: (person, self) => '<li>' + person.nickname + (self ? ' (나)' : '') + '</li>',
    escape: (value) => value,
    icon: () => '',
  });
  const sheet = init(dialog, {
    userId: 'a',
    loadSelfProfile: async () => me,
    refresh: async (id) => opened.push(id),
    async request(name, args) {
      if (name === 'chat_people') {
        if (args.p_query === '토마') return [{ id: 'c', nickname: '토마토' }];
        assert.equal(args.p_query, '');
        return [peer, { id: 'c', nickname: '토마토' }];
      }
      conversations.push({ name, args });
      return name === 'chat_create_self' ? 'self-room' : 'other-room';
    },
  });
  async function selectPeople(...ids) {
    await new Promise((resolve) => setImmediate(resolve));
    for (const id of ids) list.onclick({ target: { closest: () => ({ dataset: { person: id } }) } });
  }
  sheet.choose();
  await selectPeople('a');
  assert.match(dialog.innerHTML, /id="ctSheetTitle" tabindex="-1" autofocus/);
  assert.deepEqual(focused, [true]);
  assert.match(list.innerHTML, /새싹오이 \(나\).*오이소녀/);
  assert.equal(elements['.ct-primary'].textContent, '나와의 채팅 시작');
  const nickname = elements.input;
  assert.equal(nickname.enterKeyHint, 'search');
  let blurs = 0;
  nickname.blur = () => blurs++;
  nickname.isConnected = true;
  nickname.value = '토마';
  nickname.oninput();
  nickname.onkeydown({ key: 'Enter', isComposing: true, preventDefault: assert.fail });
  assert.equal(blurs, 0);
  nickname.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.equal(blurs, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nickname.value, '토마');
  assert.equal(list.innerHTML, '<li>토마토</li>');
  assert.match(elements['.ct-chips'].innerHTML, /새싹오이/);
  assert.equal(dialog.open, true);
  assert.equal(conversations.length, 0);
  nickname.value = '';
  await elements['.ct-primary'].onclick();
  assert.equal(conversations[0].name, 'chat_create_self');

  sheet.choose();
  await selectPeople('a', 'b');
  assert.equal(elements['.ct-subject'].hidden, true);
  await elements['.ct-primary'].onclick();
  assert.equal(conversations[1].name, 'chat_create');
  assert.deepEqual([...conversations[1].args.p_member_ids], ['b']);
  assert.equal(conversations[1].args.p_title, null);

  sheet.choose();
  await selectPeople('a', 'b', 'c');
  assert.equal(elements['.ct-subject'].hidden, false);
  elements['.ct-subject'].value = '새로운 모임';
  await elements['.ct-primary'].onclick();
  assert.deepEqual([...conversations[2].args.p_member_ids], ['b', 'c']);
  assert.equal(conversations[2].args.p_title, '새로운 모임');

  sheet.info({ kind: 'direct', id: 'direct-room', members: [me, peer] });
  elements['.ct-add'].activate();
  await selectPeople('c');
  assert.match(dialog.innerHTML, /기존 1:1 대화는 원래 방에 남아/);
  assert.doesNotMatch(list.innerHTML, /새싹오이|오이소녀/);
  await elements['.ct-primary'].onclick();
  assert.equal(conversations[3].name, 'chat_create');
  assert.deepEqual([...conversations[3].args.p_member_ids], ['b', 'c']);
  assert.equal(conversations[3].args.p_title, null);

  sheet.info({ kind: 'group', id: 'group-room', members: [me, peer] });
  elements['.ct-add'].activate();
  await selectPeople('c');
  await elements['.ct-primary'].onclick();
  assert.equal(conversations[4].name, 'chat_invite');
  assert.equal(conversations[4].args.p_room_id, 'group-room');
  assert.deepEqual([...conversations[4].args.p_member_ids], ['c']);
  assert.deepEqual(opened, ['self-room', 'other-room', 'other-room', 'other-room', 'group-room']);
});

test('chat retries the message without uploading an already prepared video twice', async () => {
  const calls = [];
  const file = { name: '영상.mov', size: 430 * 1024 ** 2, type: 'video/quicktime' };
  const clip = { name: '영상.mp4', size: 160 * 1024 ** 2, type: 'video/mp4' };
  const path = 'chat/alice/clip.mp4';
  const options = { userId: 'alice', signal: new AbortController().signal, prepared: {} };
  const args = { p_room_id: 'room', p_body: '산책', p_client_id: 'key' };
  const send = runInNewContext(withoutImports(await source('chat-files')) + '\nsendFile', {
    async prepareClip(source, progress, signal) {
      assert.equal(source, file);
      assert.equal(signal, options.signal);
      return { file: clip, duration: 600 };
    },
    async uploadMedia(upload) {
      assert.equal(upload.scope, 'chat');
      assert.equal(upload.roomId, args.p_room_id);
      assert.equal(upload.userId, options.userId);
      assert.equal(upload.signal, options.signal);
      assert.equal(upload.duration, 600);
      assert.equal(upload.file, clip);
      assert.equal(upload.contentType, clip.type);
      calls.push('upload');
      return { path };
    },
  });
  const request = async (name, params) => {
    assert.deepEqual({ ...params }, { ...args, p_name: clip.name, p_path: path });
    calls.push(name);
    if (calls.length === 2) throw Error('offline');
  };
  await assert.rejects(send(request, args, file, options), /offline/);
  await send(request, args, file, options);
  assert.deepEqual(calls, ['upload', 'chat_send_media', 'chat_send_media']);
});

test('the chat Files button requests documents only while the gallery keeps media support', async () => {
  const { acceptedFiles, typeOf } = runInNewContext(
    withoutImports(await source('chat-files')) + '\n({acceptedFiles, typeOf})',
  );
  assert.deepEqual(acceptedFiles.split(',').sort(),
    ['.doc', '.docx', '.hwp', '.pdf', '.ppt', '.pptx', '.txt', '.xls', '.xlsx', '.zip']);
  assert.equal(typeOf({ name: 'photo.JPG' }), 'image/jpeg');
  assert.equal(typeOf({ name: 'clip.mov' }), 'video/quicktime');
});

test('chat documents bypass video processing and canceled sends never post a message', async () => {
  const controller = new AbortController();
  const file = { name: '안내.pdf', size: 50 * 1024 ** 2 };
  const send = runInNewContext(withoutImports(await source('chat-files')) + '\nsendFile', {
    async uploadMedia(upload) {
      assert.equal(upload.file, file);
      assert.equal(upload.contentType, 'application/pdf');
      assert.equal(upload.duration, undefined);
      controller.abort();
      return { path: 'chat/alice/doc.pdf' };
    },
  });
  const options = { userId: 'alice', signal: controller.signal, prepared: {} };
  await assert.rejects(send(assert.fail, { p_room_id: 'room' }, file, options), { name: 'AbortError' });
});

test('photos and albums render as a single media stack without exposing filenames in the message', async () => {
  const { timeline, shell } = runInNewContext(
    withoutImports(await source('chat-view')) + '\n({timeline, shell})',
    { renderTextWithEmoticons: (body) => body, formatBytes: String, seoulTime: String },
  );
  const photo = { name: 'IMG_7078.jpeg', type: 'image/jpeg', storage: 'r2' };
  const message = {
    id: 123, sender_id: 'a', has_attachment: true, body: '첨부파일', created_at: new Date().toISOString(),
  };
  const render = (attachment) => timeline([{ ...message, attachment }], { members: [] }, 'a');
  assert.match(shell(), /id="ctPhotos" multiple accept="image\/\*,video\/\*"/);
  for (const item of [photo, { ...photo, storage: undefined }, { ...photo, type: 'video/mp4' }]) {
    const single = render(item);
    assert.match(single, /data-album="123"/);
    assert.doesNotMatch(single, /IMG_7078|첨부파일|ct-photo-count|data-download/);
  }
  const group = render({ ...photo, items: Array(10).fill(photo) });
  assert.equal(group.match(/data-album=/g).length, 1);
  assert.equal(group.match(/data-item=/g).length, 3);
  assert.equal(group.match(/data-receipt-for=/g).length, 1);
  assert.match(group, /묶음 10개 보기/);
  assert.doesNotMatch(group, /IMG_7078|첨부파일|data-download/);
  assert.match(render({ type: 'application/pdf', name: '문서.pdf' }), /data-download="123".*\n.*문서.pdf/);
  assert.match(render(null), /보관 기간이 지난/);
});

test('album validates the entire selection before uploads and resumes from a failed item in order', async () => {
  const uploaded = [];
  const commits = [];
  const send = runInNewContext(withoutImports(await source('chat-files')) + '\nsendFile', {
    async uploadMedia({ file }) {
      uploaded.push(file.name);
      if (uploaded.length === 2) throw Error('offline');
      return { path: 'chat/alice/' + file.name };
    },
  });
  const request = async (name, params) => {
    assert.equal(name, 'chat_send_album');
    commits.push(params);
    if (commits.length === 1) throw Error('lost response');
  };
  const options = { userId: 'alice', signal: new AbortController().signal, prepared: {} };
  const args = { p_room_id: 'room', p_client_id: 'key', p_body: '' };
  const files = ['3.png','1.png','2.png'].map((name) => ({ name, size: 8 }));
  for (const bad of [[], Array(11).fill(files[0]), [...files, { name: 'private.txt', size: 32 }]]) {
    await assert.rejects(send(request, args, bad, options));
  }
  assert.deepEqual(uploaded, []);
  await assert.rejects(send(request, args, files, options), /offline/);
  assert.equal(commits.length, 0);
  await assert.rejects(send(request, args, files, options), /lost response/);
  await send(request, args, files, options);
  assert.deepEqual(uploaded, ['3.png','1.png','1.png','2.png']);
  for (const payload of commits) {
    assert.equal(payload.p_client_id, 'key');
    assert.deepEqual(Array.from(payload.p_files, (file) => file.name), ['3.png','1.png','2.png']);
  }
});

test('native gallery reads confirmed handles in chunks and releases them on completion', async () => {
  const { nativeItems, releaseGalleryFiles } = runInNewContext(
    withoutImports(await source('chat-gallery')) + '\n({ nativeItems, releaseGalleryFiles })',
    { Blob, File, atob },
  );
  const offsets = [], released = [];
  const bridge = {
    async postMessage({ action, offset, id }) {
      if (action === 'chatGalleryRelease') return released.push(id);
      if (id === 'stale') throw Error('UNAVAILABLE');
      assert.equal(action, 'chatGalleryRead');
      offsets.push(offset);
      return btoa('abcdefg'.slice(offset, offset + 3));
    },
  };
  const descriptor = { name: 'test.jpg', type: 'image/jpeg', size: 7 };
  const chosen = nativeItems(bridge, [{ ...descriptor, id: 'ok' }, { ...descriptor, id: 'stale' }]);
  const cancel = new AbortController();
  assert.deepEqual(offsets, []);
  const file = await chosen[0].read(cancel.signal, () => {});
  assert.equal(await file.text(), 'abcdefg');
  assert.equal(file.type, 'image/jpeg');
  assert.deepEqual(offsets, [0, 3, 6]);
  await assert.rejects(chosen[1].read(cancel.signal, () => {}), { reselect: true });
  cancel.abort();
  await assert.rejects(chosen[0].read(cancel.signal, () => {}), { name: 'AbortError' });
  releaseGalleryFiles(chosen);
  assert.deepEqual(released, ['ok', 'stale']);
});
