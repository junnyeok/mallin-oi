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

const { addPage, formatBytes } = runInNewContext(
  withoutImports(await source('chat-history')) + '\n({addPage, formatBytes})',
);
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

test('chat room info leaves retention to the service and keeps participant controls', async () => {
  const close = {};
  const dialog = {
    querySelector: (selector) => (selector === '[data-cmd="close"]' ? close : null),
    querySelectorAll: () => [],
    classList: { toggle() {} },
    addEventListener() {},
    removeAttribute() {},
    showModal() { this.open = true; },
  };
  const init = runInNewContext(withoutImports(await source('chat-sheet')) + '\ninitChatSheet', {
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
  assert.doesNotMatch(dialog.innerHTML, /두 사람만 볼 수|회원을 차단하면/);

  const { shell, memberRow } = runInNewContext(
    withoutImports(await source('chat-view')) + '\n({shell, memberRow})',
    { publicProfileHref: (id) => '/profile.html?user=' + id },
  );
  assert.doesNotMatch(shell(), /ct-expiry|data-cmd="expiry"/);
  assert.match(memberRow({ id: 'b', nickname: '오이소녀' }, false), /data-member="b"\s+aria-label="오이소녀 신고 및 차단"/);
  assert.doesNotMatch(memberRow({ id: 'a', nickname: '새싹오이' }, true), /data-member=/);
});

test('new chat shows people immediately and focuses its heading without opening the keyboard', async () => {
  const focused = [];
  const list = { isConnected: true, querySelectorAll: () => [] };
  const elements = {
    '[data-cmd="close"]': {},
    '#ctSheetTitle': { focus: (options) => focused.push(options.preventScroll) },
    ul: list,
    '.ct-chips': {},
    input: { value: '', focus: () => assert.fail('Search should only focus on user input') },
    '.ct-subject': {},
    '.ct-primary': {},
    '[role=alert]': {},
  };
  const dialog = {
    querySelector: (selector) => elements[selector],
    classList: { toggle() {} },
    addEventListener() {},
    removeAttribute() {},
    showModal() { this.open = true; },
  };
  const init = runInNewContext(withoutImports(await source('chat-sheet')) + '\ninitChatSheet', {
    search: () => '<input type="search">',
    control: () => '<button data-cmd="close">닫기</button>',
    memberRow: (person) => '<li>' + person.nickname + '</li>',
  });
  const sheet = init(dialog, {
    userId: 'a',
    async request(name, args) {
      assert.equal(name, 'chat_people');
      assert.equal(args.p_query, '');
      return [{ id: 'b', nickname: '오이소녀' }];
    },
  });
  sheet.choose();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(dialog.innerHTML, /id="ctSheetTitle" tabindex="-1" autofocus/);
  assert.deepEqual(focused, [true]);
  assert.match(list.innerHTML, /오이소녀/);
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
