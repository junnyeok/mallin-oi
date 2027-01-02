import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import test from 'node:test';

globalThis.window = {
  __SITE_VERSION__: 'test',
  location: { hostname: 'localhost', origin: 'http://localhost', pathname: '/', href: 'http://localhost/' },
};
const catalog = await import('../assets/js/modules/store-data.js');
const itemId = 'skin-cucumberboy-03';
const skinCode = 'char-cucumber-boy-police-station';
const imagePath = 'images/skins/policeboy.png';
const editorPath = 'supabase-SQLEditor/20261012-policeboy-skin.sql';
const migrationPath = 'supabase/migrations/20261012000000_policeboy_skin.sql';

test('지구대 오이소년이 파프리카걸 다음이고 488피클·지정 문구·미리보기가 정확하다', () => {
  const item = catalog.getStoreItemById(itemId);
  const featuredIds = catalog.getFeaturedStoreItems(catalog.STORE_ITEMS.length).map((entry) => entry.id);
  const previousIndex = featuredIds.indexOf('character-paprikagirl-01');
  assert.deepEqual(featuredIds.slice(previousIndex, previousIndex + 2), ['character-paprikagirl-01', itemId]);
  const releaseIds = catalog.STORE_ITEMS
    .toSorted((a, b) => b.releaseDate.localeCompare(a.releaseDate))
    .map((entry) => entry.id);
  const releaseIndex = releaseIds.indexOf('character-paprikagirl-01');
  assert.deepEqual(releaseIds.slice(releaseIndex, releaseIndex + 2), ['character-paprikagirl-01', itemId]);
  assert.equal(item.name, '지구대 오이소년');
  assert.equal(item.category, 'skin');
  assert.equal(item.badge, '스킨');
  assert.equal(item.icon, '👮🏻‍♀️👦🏻🥒');
  assert.equal(item.price, 488);
  assert.equal(item.state, '판매 중');
  assert.equal(item.description, '기동대 의무복무를 마친 오이소년이야.');
  assert.equal(item.detailDescription, '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.');
  assert.equal(item.isPurchasable, true);
  assert.equal(item.releaseDate, '2026-10-12');
  assert.equal(item.thumbImagePath, `/${imagePath}?v=test`);
  assert.deepEqual(item.previewImages, [{ code: skinCode, label: item.name, imagePath: item.thumbImagePath, displayOrder: 1 }]);
  assert.equal(catalog.getStoreItemDetailHref(itemId), `./store-item.html?id=${itemId}`);
});

test('오이소년 전용 매핑이며 상품·스킨·정렬 ID가 중복되지 않는다', () => {
  assert.deepEqual(catalog.getSkinCatalogItemBySkinCode(skinCode), {
    character_code: 'char-cucumber-boy', skin_code: skinCode, skin_name: '지구대 오이소년',
    image_path: `/${imagePath}?v=test`, display_order: 504, store_item_id: itemId,
  });
  assert.deepEqual(catalog.getSkinParentRequirementByStoreItemId(itemId), {
    character_code: 'char-cucumber-boy', character_name: '오이소년 캐릭터', parent_store_item_id: 'character-cucumberboy-01',
  });
  for (const ids of [catalog.STORE_ITEMS.map(item => item.id), catalog.CHARACTER_SKIN_CATALOG.map(item => item.skin_code), catalog.CHARACTER_SKIN_CATALOG.map(item => item.display_order)]) {
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('원본 PNG를 디코딩할 수 있고 www·생성 목록·파일 목록이 일치한다', async () => {
  const image = await readFile(imagePath);
  assert.deepEqual(image.subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]));
  assert.equal(image.readUInt32BE(16), 1024);
  assert.equal(image.readUInt32BE(20), 1536);
  assert.equal(image[24], 8);
  assert.equal(image[25], 6);
  assert.equal(image[28], 0);
  const chunks = [];
  for (let offset = 8; offset < image.length;) {
    const length = image.readUInt32BE(offset);
    if (image.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(image.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  assert.equal(inflateSync(Buffer.concat(chunks)).length, (1024 * 4 + 1) * 1536);
  assert.deepEqual(image, await readFile(`www/${imagePath}`));
  assert.ok((await readFile('scripts/prepare-capacitor-web.mjs', 'utf8')).includes(`'${imagePath}'`));
  assert.deepEqual(await readFile('assets/js/modules/store-data.js'), await readFile('www/assets/js/modules/store-data.js'));
  const files = (await readFile('file-list.txt', 'utf8')).trim().split(/\r?\n/);
  for (const path of [imagePath, `www/${imagePath}`, editorPath, migrationPath, 'tests/policeboy-skin.test.mjs']) assert.equal(files.filter(line => line === `./${path}`).length, 1);
});

test('SQL은 새 상품만 추가하며 488 차감·부모 보유·중복 구매·원장·권한을 보호한다', async () => {
  const sql = await readFile('supabase-SQLEditor/store-item_purchase-functions.sql', 'utf8');
  const migration = await readFile(migrationPath, 'utf8');
  assert.equal(migration, await readFile(editorPath, 'utf8'));
  assert.ok((await readFile('supabase-SQLEditor/99_all_backup.sql', 'utf8')).includes(migration));
  for (const name of ['price', 'inventory', 'message', 'balance', 'topup']) {
    const block = migration.match(new RegExp(`  v_${name} text := \\$b\\$([\\s\\S]*?)\\$b\\$;`))[1];
    assert.ok(sql.includes(block), `${name} 분기 동기화`);
  }
  assert.match(sql, /p_item_id = 'skin-cucumberboy-03' then\s+v_price := 488;[\s\S]*?v_required_character_code := 'char-cucumber-boy';/);
  assert.match(sql, /p_item_id = 'skin-cucumberboy-03' then\s+v_can_bypass_store_balance := false;/);
  assert.match(sql, /p_item_id = 'skin-cucumberboy-03' then\s+v_is_auto_topup_admin := false;/);
  const grant = sql.split("elsif p_item_id = 'skin-cucumberboy-03' then")[2].split('elsif p_item_id')[0];
  assert.doesNotMatch(grant, /insert into public\.user_characters/);
  assert.match(grant, /'char-cucumber-boy',\s+'char-cucumber-boy-police-station',\s+'지구대 오이소년',\s+'\.\/images\/skins\/policeboy\.png',\s+504,/);
  assert.match(grant, /on conflict \(user_id, skin_code\) do nothing/);
  assert.match(sql, /character_code = v_required_character_code/);
  assert.match(sql, /for update/);
  assert.match(sql, /if v_exists then/);
  assert.match(sql, /set pickles = coalesce\(pickles, 0\) - v_price[\s\S]*?coalesce\(pickles, 0\) >= v_price;/);
  assert.match(sql, /insert into public\.pickle_ledger[\s\S]*?-v_charged_amount/);
  assert.match(migration, /if position\('skin-cucumberboy-03' in v_sql\) = 0 then/);
  assert.match(migration, /POLICEBOY_SKIN_ID_CONFLICT/);
  assert.match(migration, /POLICEBOY_SKIN_PURCHASE_SECURITY_MISMATCH/);
  assert.doesNotMatch(migration, /delete from|update public\./i);
});

test('기존 상품·인벤토리·프로필·작성자·댓글·답글·피클 내역 경로에 연결한다', async () => {
  const read = path => readFile(`assets/js/modules/${path}.js`, 'utf8');
  const [store, profile, post, comments, history] = await Promise.all(['store', 'profile', 'post-detail', 'post-comments', 'profile-history'].map(read));
  assert.match(store, /getSkinParentRequirementByStoreItemId\(item.id\)/);
  assert.match(profile, /CHARACTER_SKIN_CATALOG.map/);
  assert.match(profile, /normalizeCharacterCode\(item\?\.character_code\) === selectedCharacterCode/);
  assert.match(profile, /equipped_character_image_url: nextImagePath/);
  assert.match(profile, /previewEl.src = getPreviewImageForCharacter/);
  assert.match(post, /select\('id, equipped_character_image_url'\)/);
  assert.match(comments, /renderAuthorProfileLink\([\s\S]*characterImageUrl/);
  assert.match(history, /\.rpc\('get_pickle_activity_history'\)/);
});
