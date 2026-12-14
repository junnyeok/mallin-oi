import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

globalThis.window = {
  __SITE_VERSION__: 'test',
  location: new URL('http://localhost/'),
};

const root = new URL('../', import.meta.url);
const storeUrl = new URL('assets/js/modules/store-data.js?v=test', root);
const catalog = await import(storeUrl.href);
const itemId = 'emo-cristmas-01';
const imagesDir = 'images/emoticons/christmas-pack';
const assets = catalog.CHRISTMAS_EMOTICON_PACK;

// Run the real shared picker and renderers without opening a browser session.
const emptyOrderModule = `data:text/javascript,${encodeURIComponent(
  'export const loadItemOrder = async () => []; export const sortByItemOrder = (items) => items;',
)}`;
const emoticonSource = await readFile(new URL('assets/js/modules/emoticons.js', root), 'utf8');
const emoticonModule = emoticonSource
  .replace("from './inventory-order.js'", `from '${emptyOrderModule}'`)
  .replace("from './site-version.js'", `from '${new URL('assets/js/modules/site-version.js', root).href}'`)
  .replace("import { supabase } from './supabase-client.js';", 'const supabase = {};')
  .replace('await import(`./store-data.js?v=${MODULE_VERSION}`)', `await import('${storeUrl.href}')`);
const renderers = await import(`data:text/javascript;base64,${Buffer.from(emoticonModule).toString('base64')}`);

test('Christmas pack links all 11 previews to the equipped picker and comment tokens', async () => {
  const item = catalog.getStoreItemById(itemId);
  assert.equal(item.category, 'emoticon');
  assert.equal(item.description, '크리스마스 옷을 입은 말오닷 캐릭터들이야.');
  assert.equal(item.thumbImagePath, assets[0].imagePath);
  assert.equal(item.previewImages, assets);
  assert.equal(renderers.getEmoticonPackByItemId(itemId), assets);
  assert.equal(assets.length, 11);
  const rows = assets.map(({ code, label, imagePath, displayOrder }) => ({
    item_id: itemId, emoticon_code: code, emoticon_label: label,
    image_path: imagePath, display_order: displayOrder, is_equipped: true,
  }));
  const picker = renderers.renderOwnedEmoticonPicker(rows);
  assert.match(picker, /data-pack-key="christmas"/);
  assert.equal((picker.match(/data-action="select-emoticon"/g) || []).length, 11);
  for (const { code, imagePath } of assets) {
    assert.ok(picker.includes(`data-emoticon-code="${code}"`));
    assert.ok(renderers.renderTextWithEmoticons(`[emo:${code}]`).includes(`src="${imagePath}"`));
  }
});

test('Christmas purchase SQL matches all image files, labels, and ownership defaults', async () => {
  const sql = await readFile('supabase/migrations/20261215010000_christmas_emoticon_pack.sql', 'utf8');
  assert.equal(sql, await readFile('supabase-SQLEditor/20261215-christmas-emoticon-pack.sql', 'utf8'));
  const schema = await readFile('supabase-SQLEditor/store-item_purchase-functions.sql', 'utf8');
  const files = (await readdir(imagesDir)).filter(f => f.endsWith('.png')).sort();
  assert.equal(files.length, 11);
  for (const source of [sql, schema]) {
    assert.match(source, /p_item_id = 'emo-cristmas-01' then\s+v_price := 698;\s+v_name := '크리스마스가 왔오이 이모티콘팩';/);
    assert.ok(source.includes('insert into public.pickle_ledger'));
    assert.ok(source.includes('-v_charged_amount'));
  }
  for (const [index, file] of files.entries()) {
    const path = `./${imagesDir}/${file}`;
    const { code, label, imagePath, displayOrder } = assets[index];
    assert.equal(imagePath, path.slice(1) + '?v=test');
    assert.equal(code, 'christmas-' + String(index + 1).padStart(2, '0'));
    const row = `(v_user_id, '${itemId}', '${code}', '${label}', '${path}', ${displayOrder}, true)`;
    assert.ok(sql.includes(row) && schema.includes(row));
    assert.deepEqual(await readFile(path), await readFile('www/' + path));
  }
});
