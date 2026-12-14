import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
const catalog = await import('../assets/js/modules/store-data.js');

test('BF-04 uses the approved copy, two profile previews and dedicated square artwork', async () => {
  const product = catalog.getStoreItemById('BF-04');
  const frame = catalog.getProfileFrameByItemId(product.id);
  assert.equal(catalog.PROFILE_FRAME_CATALOG.filter(f => f.itemId === product.id).length, 1);
  assert.equal(product.name, '크리스마스가 왔오이');
  assert.equal(frame.name, product.name);
  assert.equal(product.description, '주인장은 크리스마스 야간 근무야..');
  assert.equal(product.detailDescription, '구매하면 인벤토리의 프로필테두리 항목에 추가되고, 장착하면 프로필카드 테두리에 표시돼.');
  assert.equal(product.category, 'profile');
  assert.equal(product.itemType, 'profile-frame');
  assert.equal(product.price, 627);
  assert.equal(product.isPurchasable, true);
  assert.equal(frame.thumbImagePath, product.thumbImagePath);
  assert.deepEqual(product.previewImages.map(p => p.imagePath), [frame.pcImagePath, frame.mobileImagePath]);
  for (const [url, w, h] of [[frame.pcImagePath, 1536, 1024], [frame.mobileImagePath, 1024, 1536], [frame.cardImagePath, 1254, 1254]]) {
    const file = new URL(url, window.location).pathname.slice(1);
    const png = await readFile(file);
    assert.equal(png.readUInt32BE(16), w);
    assert.equal(png.readUInt32BE(20), h);
    assert.equal(png[25], 6);
    assert.deepEqual(await readFile('www/' + file), png);
  }
});

test('BF-04 only hides the default border while equipped and resets on change', async () => {
  const source = await readFile('assets/js/modules/profile.js', 'utf8');
  const code = source.slice(source.indexOf('function setProfileFrameStyle('),source.indexOf('\nfunction applyProfileFrame'));
  const classes = new Set();
  const styles = new Map();
  const target = {
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c,on) => on ? classes.add(c) : classes.delete(c) },
    style: { setProperty: (k,v) => styles.set(k,v), removeProperty: k => styles.delete(k) },
  };
  const apply = vm.runInNewContext(code + ';setProfileFrameStyle', {
    getProfileFrameByItemId: catalog.getProfileFrameByItemId,
    MALLIN_SHINY_FRAME_ITEM_ID: 'BF-02', syncLeafFrameSize() {}, syncMallinShinyFrameMotion() {},
  });
  for (const next of ['BF-01', 'BF-02', 'BF-03', '']) {
    apply(target, 'BF-04');
    assert.ok(classes.has('has-profile-frame--christmas'));
    assert.match(styles.get('--profile-frame-mobile'), /christmas-mobile/);
    apply(target, next);
    assert.ok(!classes.has('has-profile-frame--christmas'));
  }
  assert.equal(styles.size, 0);
  assert.match(await readFile('assets/css/main/profile-main.css','utf8'), /has-profile-frame--christmas[^{]+\{\s*border-color: transparent/);
});

test('BF-04 SQL editor copy matches migration, including the debit and ownership checks', async () => {
  const sql = await readFile('supabase/migrations/20261215000000_christmas_profile_frame.sql', 'utf8');
  assert.equal(sql, await readFile('supabase-SQLEditor/20261215-christmas-profile-frame.sql','utf8'));
  assert.match(sql, /p_item_id = 'BF-04' then\s+v_price := 627;\s+v_name := '크리스마스가 왔오이'/);
  assert.match(sql, /usi.item_id in \('BF-01', 'BF-02', 'BF-03', 'BF-04'\)/);
  assert.match(sql, /insert into public.pickle_ledger/);
});

test('구매 확인창이 상품명 받침에 맞게 조사를 표시한다', async () => {
  const source = await readFile('assets/js/modules/store.js', 'utf8');
  const code = source.slice(source.indexOf('function getPurchaseConfirmMessage('), source.indexOf('function escapeAttribute('));
  const confirm = vm.runInNewContext(code + ';getPurchaseConfirmMessage');
  assert.equal(confirm(catalog.getStoreItemById('BF-04')), '크리스마스가 왔오이를 627피클로 구매할까?');
  assert.equal(confirm(catalog.getStoreItemById('BG-08')), '말오닷 헬스장을 608피클로 구매할까?');
});
