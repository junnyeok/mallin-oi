import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('chat requires the sender’s own purchase and inventory, regardless of equipment', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await read('tests/fixtures/site-chat.sql'));
  await db.exec(await read('supabase/migrations/20261227000000_site_chat.sql'));
  await db.exec(await read('tests/fixtures/site-chat-preview.sql'));
  await db.exec(await read('supabase/migrations/20261227013000_site_chat_emoticons.sql'));
  const alice = randomUUID(),
    bob = randomUUID();
  for (const [id, name] of [
    [alice, 'Alice'],
    [bob, 'Bob'],
  ]) {
    await db.query('insert into auth.users values ($1)', [id]);
    await db.query('insert into public.profiles(id, nickname) values ($1, $2)', [id, name]);
  }
  await db.query(
    `insert into public.user_store_items (user_id, item_id, purchase_price) values
    ($1, 'emo-cheer-01', 150), ($1, 'emo-basic-01', 0), ($1, 'emo-thanks-01', 0),
    ($1, 'emo-sorry-01', 150), ($2, 'emo-police-01', 230)`,
    [alice, bob],
  );
  await db.query(
    `insert into public.user_emoticons (user_id, item_id, emoticon_code, is_equipped) values
    ($1, 'emo-cheer-01', 'cheer-1', false), ($1, 'emo-basic-01', 'free-1', true),
    ($1, 'emo-thanks-01', 'thanks-1', true), ($1, 'emo-police-01', 'police-1', true),
    ($2, 'emo-police-01', 'police-1', true)`,
    [alice, bob],
  );
  const as = (id, expr, args = []) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [id ?? '']);
      await tx.exec('set local role authenticated');
      return (await tx.query('select ' + expr + ' as value', args)).rows[0].value;
    });
  const list = (id) => as(id, 'public.chat_emoticons()');
  await assert.rejects(list(null), { code: '42501' });
  await assert.rejects(as(bob, 'private.chat_paid_emoticons($1)', [alice]), { code: '42501' });
  await db.exec("set test.mfa = 'false'");
  await assert.rejects(list(alice), /MFA_REQUIRED/);
  await db.exec("set test.mfa = 'true'");
  assert.deepEqual(await list(alice), [{ item_id: 'emo-cheer-01', emoticon_code: 'cheer-1' }]);
  assert.deepEqual(await list(bob), [{ item_id: 'emo-police-01', emoticon_code: 'police-1' }]);

  const room = await as(alice, 'public.chat_create($1::uuid[])', [[bob]]);
  const send = (id, body, key = randomUUID()) => as(id, 'public.chat_send($1,$2,$3)', [room, body, key]);
  for (const code of ['free-1', 'police-1', 'thanks-1', 'sorry-1', 'cheer-2']) {
    await assert.rejects(send(alice, `[emo:cheer-1][EmO:${code}]`), /Chat emoticon unavailable/);
  }
  await assert.rejects(send(bob, '[emo:cheer-1]'), /Chat emoticon unavailable/);
  assert.equal((await db.query('select * from public.user_notifications')).rows.length, 0);
  const key = randomUUID();
  const body = '힘내! [emo:cheer-1]';
  const sent = await send(alice, body, key);
  await db.query('delete from public.user_store_items where user_id = $1', [alice]);
  assert.deepEqual(await list(alice), []);
  await assert.rejects(send(alice, body), /Chat emoticon unavailable/);
  assert.equal(await send(alice, body, key), sent);
  await send(alice, '고마워 😊');
  assert.deepEqual(
    (await as(bob, 'public.chat_messages($1)', [room])).map((row) => row.body),
    [body, '고마워 😊'],
  );
});

const packTabs = '[data-action="select-emoticon-pack"]';
const packPanes = '[data-role="emoticon-pack-pane"]';
const activePane = packPanes + ':not([hidden])';

function pickerDocument(decodeImage) {
  function createElement() {
    const element = {
      className: '',
      childNodes: [],
      isConnected: false,
      setAttribute() {},
      removeAttribute() {},
      append(child) {
        child.parentNode = this;
        this.childNodes.push(child);
      },
      remove() {
        const siblings = this.parentNode.childNodes;
        siblings.splice(siblings.indexOf(this), 1);
      },
    };
    element.classList = {
      remove(name) { element.className = element.className.split(' ').filter((item) => item !== name).join(' '); },
      toggle() {},
    };
    return element;
  }

  function image(kind, source) {
    return {
      src: kind === 'icon' ? source : undefined,
      dataset: kind === 'icon' ? {} : { src: source },
      removeAttribute() { this.src = undefined; },
      decode() { return decodeImage({ kind, src: this.src, loading: this.loading }); },
    };
  }

  function stagePicker(element, markup) {
    const [tabMarkup, ...paneMarkup] = markup.split(/(?=data-role="emoticon-pack-pane")/);
    const tabs = Array.from(tabMarkup.matchAll(/data-pack-key="([^"]+)"[^>]*>\s*<img\s+src="([^"]+)"/g), ([, packKey, src]) => ({
      ...createElement(),
      dataset: { packKey },
      image: image('icon', src),
    }));
    const panes = paneMarkup.map((html) => {
      const [, packKey, attributes] = html.match(/data-pack-key="([^"]+)"([^>]*)>/);
      const images = Array.from(html.matchAll(/data-src="([^"]+)"/g), ([, src]) => image('detail', src));
      const getImages = (selector) => selector === 'img[data-src]' ? images : [];
      const grid = { ...createElement(), querySelectorAll: getImages };
      return {
        ...createElement(),
        dataset: { packKey },
        hidden: /\bhidden\b/.test(attributes),
        querySelector: (selector) => selector === '.emoticon-picker__grid' ? grid : null,
        querySelectorAll: getImages,
      };
    });
    const body = { querySelector: (selector) => selector === activePane ? panes.find((pane) => !pane.hidden) : null };
    const content = {
      markup,
      querySelector(selector) {
        if (selector === '.emoticon-picker__body') return body;
        return body.querySelector(selector);
      },
      querySelectorAll(selector) {
        if (selector === packTabs) return tabs;
        if (selector === packPanes) return panes;
        if (selector === '.emoticon-picker__pack-icon[src]') return tabs.map((tab) => tab.image);
        return [];
      },
    };
    Object.assign(element, content, { childNodes: [content] });
  }

  return {
    createElement() {
      const element = createElement();
      Object.defineProperty(element, 'innerHTML', { set: (markup) => stagePicker(element, markup) });
      return element;
    },
  };
}

async function createPickerHarness({ decodeImage = async () => {} } = {}) {
  globalThis.window = {
    __SITE_VERSION__: 'test',
    location: {
      hostname: 'localhost',
      origin: 'http://localhost',
      pathname: '/',
      href: 'http://localhost/',
    },
  };
  globalThis.document = pickerDocument(decodeImage);
  const user = {
    id: randomUUID(),
    user_metadata: { mallin_emoticon_order_v1: ['emo-police-01', 'emo-cheer-01'] },
  };
  let result;
  globalThis.__chatClient = {
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async (name) => {
      assert.equal(name, 'chat_emoticons');
      return result;
    },
  };
  // Use the site's actual pack catalog and renderer with only the database client replaced.
  const url = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64') + '#' + user.id;
  const module = async (name) =>
    (await read('assets/js/modules/' + name)).replace(
      "import { supabase } from './supabase-client.js';",
      'const supabase = globalThis.__chatClient;',
    );
  const order = url(await module('inventory-order.js'));
  const site = new URL('../assets/js/modules/site-version.js', import.meta.url);
  const store = new URL('../assets/js/modules/store-data.js?v=test', import.meta.url);
  const icons = url(
    (await module('emoticons.js'))
      .replace('./inventory-order.js', order)
      .replace('./site-version.js', site.href)
      .replace('await import(`./store-data.js?v=${MODULE_VERSION}`)', `await import('${store.href}')`),
  );
  const { selectChatEmoticonPack, showChatEmoticons } = await import(
    url(
      (await module('chat-emoticons.js'))
        .replace('./inventory-order.js', order)
        .replace(/\.\/emoticons\.js\?v=[\w-]+/, icons)
        .replace('./site-version.js', site.href)
        .replace(/\.\/chat-emoticon-previews\.js\?v=[\w-]+/,
          new URL('../assets/js/modules/chat-emoticon-previews.js', import.meta.url).href),
    )
  );
  const panel = {
    hidden: false,
    childNodes: [],
    get innerHTML() {
      return this.childNodes[0]?.markup ?? '';
    },
    get status() {
      return this.childNodes.find((child) => child.className?.startsWith('ct-emoticon-status'));
    },
    querySelectorAll(selector) {
      return this.childNodes[0]?.querySelectorAll?.(selector) ?? [];
    },
    querySelector(selector) {
      return this.childNodes[0]?.querySelector?.(selector) ?? null;
    },
    replaceChildren(...children) {
      this.childNodes.forEach((child) => { child.isConnected = false; });
      this.childNodes = children;
      children.forEach((child) => { child.isConnected = true; });
    },
  };
  return {
    panel,
    show(response) {
      result = response;
      return showChatEmoticons(panel, user.id);
    },
    select: (packKey) => selectChatEmoticonPack(panel, packKey),
  };
}

const basic = { item_id: 'emo-basic-01', emoticon_code: 'free-1' };
const police = { item_id: 'emo-police-01', emoticon_code: 'police-1' };
const cheer = [
  { item_id: 'emo-cheer-01', emoticon_code: 'cheer-2' },
  { item_id: 'emo-cheer-01', emoticon_code: 'cheer-1' },
];

test('chat picker filters defaults, respects pack order and refreshes on every open', async () => {
  const { panel, show } = await createPickerHarness();
  await show({ data: [basic, ...cheer, police] });
  assert.deepEqual(
    Array.from(panel.innerHTML.matchAll(/data-emoticon-code="([^"]+)"/g), (match) => match[1]),
    ['police-1', 'cheer-1', 'cheer-2'],
  );
  assert.doesNotMatch(panel.innerHTML, /basic|free-|data-char/);
  assert.deepEqual(
    [...panel.innerHTML.matchAll(/data-src="\/images\/emoticons\/chat-preview\/([^?]+)\?v=test"/g)]
      .map((match) => match[1]),
    ['police-1.webp', 'cheer-1.webp', 'cheer-2.webp'],
  );
  await show({ data: [basic] });
  assert.equal(panel.innerHTML, '');
  assert.equal(panel.status.childNodes[0].href, './store.html?category=emoticon');
  await show({ error: new Error('offline') });
  assert.match(panel.status.textContent, /불러오지 못했어/);
});

function controlDecodes(t) {
  const requests = [];
  t.after(() => requests.forEach(({ resolve }) => resolve()));
  return {
    requests,
    decodeImage: (request) => new Promise((resolve) => requests.push({ ...request, resolve })),
  };
}

const nextTurn = () => new Promise(setImmediate);

test('opening and reopening waits for every category icon and the initial pack together', async (t) => {
  const { requests, decodeImage } = controlDecodes(t);
  const { panel, show, select } = await createPickerHarness({ decodeImage });
  for (const firstToFinish of ['icon', 'detail']) {
    const previousRequests = requests.length;
    const opening = show({ data: [...cheer, police] });
    const loading = panel.status;
    await nextTurn();
    const awaiting = requests.slice(previousRequests);
    assert.deepEqual(awaiting.map(({ kind, src }) => [kind, src.split('/').pop()]), [
      ['icon', 'police-1.webp?v=test'],
      ['icon', 'cheer-1.webp?v=test'],
      ['detail', 'police-1.webp?v=test'],
    ]);
    assert.ok(awaiting.every(({ loading: mode }) => mode === 'eager'));
    assert.equal(panel.innerHTML, '');
    for (const request of awaiting.filter(({ kind }) => kind === firstToFinish)) request.resolve();
    await nextTurn();
    assert.equal(panel.status, loading);
    assert.equal(panel.innerHTML, '');
    for (const request of awaiting) request.resolve();
    await opening;
    assert.equal(panel.status, undefined);
    assert.equal(panel.querySelectorAll(packTabs).length, 2);
    assert.equal(panel.querySelector(activePane).dataset.loadState, 'ready');
  }

  const previousRequests = requests.length;
  const categoryTabs = panel.querySelectorAll(packTabs);
  select('cheer');
  const detailRequests = requests.slice(previousRequests);
  assert.deepEqual(detailRequests.map(({ kind, src }) => [kind, src.split('/').pop()]), [
    ['detail', 'cheer-1.webp?v=test'],
    ['detail', 'cheer-2.webp?v=test'],
  ]);
  assert.equal(panel.status, undefined);
  assert.deepEqual(panel.querySelectorAll(packTabs), categoryTabs);
  const selected = panel.querySelector(activePane);
  assert.equal(selected.dataset.loadState, 'loading');
  assert.match(selected.childNodes[0].className, /ct-emoticon-pack-status/);
  detailRequests.forEach(({ resolve }) => resolve());
  await nextTurn();
  assert.equal(selected.dataset.loadState, 'ready');
  assert.deepEqual(selected.childNodes, []);
});

test('rapidly closing and reopening discards delayed artwork from the previous opening', async (t) => {
  const { requests, decodeImage } = controlDecodes(t);
  const { panel, show } = await createPickerHarness({ decodeImage });
  const oldOpening = show({ data: cheer });
  await nextTurn();
  const oldRequests = requests.slice();
  assert.equal(oldRequests.length, 3);
  panel.hidden = true;
  panel.hidden = false;
  const newOpening = show({ data: [police] });
  const loading = panel.status;
  await nextTurn();
  const newRequests = requests.slice(oldRequests.length);
  assert.equal(newRequests.length, 2);
  oldRequests.forEach(({ resolve }) => resolve());
  await oldOpening;
  assert.equal(panel.status, loading);
  assert.equal(panel.innerHTML, '');
  newRequests.forEach(({ resolve }) => resolve());
  await newOpening;
  assert.match(panel.innerHTML, /data-emoticon-code="police-1"/);
  assert.doesNotMatch(panel.innerHTML, /data-emoticon-code="cheer-/);
});
