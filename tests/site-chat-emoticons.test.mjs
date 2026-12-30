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

test('chat picker filters defaults, respects pack order and refreshes on every open', async () => {
  globalThis.window = {
    __SITE_VERSION__: 'test',
    location: {
      hostname: 'localhost',
      origin: 'http://localhost',
      pathname: '/',
      href: 'http://localhost/',
    },
  };
  globalThis.document = {
    createElement: () => ({
      setAttribute() {},
      append(child) {
        this.link = child;
      },
    }),
  };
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
  const url = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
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
  const { showChatEmoticons } = await import(
    url(
      (await module('chat-emoticons.js'))
        .replace('./inventory-order.js', order)
        .replace('./emoticons.js?v=20261230-12', icons)
        .replace('./site-version.js', site.href)
        .replace('./chat-emoticon-previews.js?v=20261230-12',
          new URL('../assets/js/modules/chat-emoticon-previews.js', import.meta.url).href),
    )
  );
  const panel = {
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    replaceChildren(status) {
      if (this.status) this.status.isConnected = false;
      this.innerHTML = '';
      this.status = status;
      status.isConnected = true;
    },
  };
  const basic = { item_id: 'emo-basic-01', emoticon_code: 'free-1' };
  result = {
    data: [
      basic,
      { item_id: 'emo-cheer-01', emoticon_code: 'cheer-2' },
      { item_id: 'emo-cheer-01', emoticon_code: 'cheer-1' },
      { item_id: 'emo-police-01', emoticon_code: 'police-1' },
    ],
  };
  await showChatEmoticons(panel, user.id);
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
  result = { data: [basic] };
  await showChatEmoticons(panel, user.id);
  assert.equal(panel.innerHTML, '');
  assert.equal(panel.status.link.href, './store.html?category=emoticon');
  result = { error: new Error('offline') };
  await showChatEmoticons(panel, user.id);
  assert.match(panel.status.textContent, /불러오지 못했어/);
});
