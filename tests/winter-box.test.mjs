import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import test from 'node:test';
import { buildStoreReleaseCatalog } from '../scripts/build-store-release-catalog.mjs';

const boxId = 'winter-edition-box';

async function loadStore(origin) {
  const location = new URL(origin);
  globalThis.window = { __SITE_VERSION__: 'test', location };
  // Evaluate the catalog separately for each simulated host.
  return import(`../assets/js/modules/store-data.js?host=${location.hostname}`);
}

const live = await loadStore('https://mallin-oi.com');
const localhost = await loadStore('http://localhost:8080');
const local = await loadStore('http://127.0.0.1:8080');
const box = local.getStoreItemById(boxId);
const { createWinterDraw } = await import('../assets/js/modules/winter-box.js');

test('겨울 박스의 출시 순서와 로컬·운영 구매 방식을 검증한다', () => {
  const released = live.getStoreItemById(boxId);
  assert.equal(live.getFeaturedStoreItems().find((item) => item.releaseDate <= released.releaseDate), released);
  assert.equal(released.category, 'skin');
  assert.equal(released.badge, '스킨');
  assert.equal(released.state, '판매 중');
  assert.equal(released.price, 1000);
  assert.equal(released.isRandomBox, true);
  assert.equal(released.isPurchasable, true);
  assert.equal(released.isLocalRandomBox, false);
  assert.deepEqual(buildStoreReleaseCatalog(live.STORE_ITEMS).items.find(({ id }) => id === boxId), {
    id: boxId, name: '겨울 에디션 랜덤 박스', price: 1000,
  });
  for (const store of [local, localhost]) {
    const item = store.STORE_ITEMS.find(({ id }) => id === boxId);
    assert.ok(item);
    assert.equal(store.getFeaturedStoreItems().find((featured) => featured.releaseDate <= item.releaseDate), item);
    assert.equal(item.name, '겨울 에디션 랜덤 박스');
    assert.equal(item.category, 'skin');
    assert.equal(item.badge, '스킨');
    assert.equal(item.price, 1000);
    assert.equal(item.isPurchasable, false);
    assert.equal(item.isLocalRandomBox, true);
    assert.equal(buildStoreReleaseCatalog(store.STORE_ITEMS).items.some(({ id }) => id === boxId), false);
  }

  const cheerleader = local.getStoreItemById('skin-paprikagirl-01');
  assert.equal(cheerleader.name, '치어리더 파프리카걸');
  assert.equal(cheerleader.price, 544);
  assert.equal(cheerleader.isPurchasable, true);
  assert.deepEqual(cheerleader, live.getStoreItemById(cheerleader.id));
});

test('11캐릭터가 각각 다른 겨울 스킨과 미리보기 이미지를 갖는다', async () => {
  const rewards = box.previewImages;
  assert.equal(rewards.length, 11);
  assert.equal(new Set(rewards.map(({ code }) => code)).size, 11);
  assert.deepEqual(
    new Set(rewards.map(({ characterCode }) => characterCode)),
    new Set(local.CHARACTER_CATALOG.map(({ character_code }) => character_code)),
  );

  const paths = new Set();
  for (const { code, label, imagePath } of rewards) {
    assert.match(code, /\S/);
    assert.match(label, /\S/);
    const { pathname } = new URL(imagePath, window.location);
    assert.match(pathname, /^\/images\/skins\/.+-winter-.+\.png$/);
    assert.ok((await stat(new URL(`..${pathname}`, import.meta.url))).size > 0);
    paths.add(pathname);
  }
  assert.equal(paths.size, 11);
  for (const reward of rewards) {
    const skin = live.getSkinCatalogItemBySkinCode(reward.code);
    assert.equal(skin.character_code, reward.characterCode);
    assert.equal(skin.image_path, reward.imagePath);
    assert.equal(skin.random_box_reward, true);
    assert.equal(skin.store_item_id, null);
    assert.equal(live.getSkinParentRequirementBySkinCode(reward.code).character_code, reward.characterCode);
  }
});

test('11회 동안 중복 없이 1,000피클씩 차감하고 소진 후에는 초기화해야 다시 뽑을 수 있다', () => {
  const draw = createWinterDraw(box);
  const remaining = new Set(box.previewImages.map(({ code }) => code));
  assert.equal(draw.balance, 11000);
  for (let count = 1; count <= 11; count++) {
    const reward = draw.draw();
    assert.ok(remaining.delete(reward.code), reward.code);
    assert.equal(draw.codes.length, count);
    assert.ok(draw.codes.includes(reward.code));
    assert.equal(draw.balance, 11000 - count * 1000);
  }
  assert.equal(draw.draw(), null);
  assert.equal(draw.balance, 0);
  assert.equal(draw.codes.length, 11);

  draw.reset();
  assert.deepEqual(draw.codes, []);
  assert.equal(draw.balance, 11000);
  assert.ok(draw.draw());
});

test('저장된 보상 중 중복과 잘못된 코드는 무시하고 이미 받은 스킨은 다시 뽑지 않는다', () => {
  const [first, ...claimed] = box.previewImages;
  const codes = claimed.map(({ code }) => code);
  const draw = createWinterDraw(box, [...codes, codes[0], '', 'unknown']);
  assert.deepEqual(new Set(draw.codes), new Set(codes));
  assert.equal(draw.codes.length, 10);
  assert.equal(draw.balance, 1000);
  assert.equal(draw.draw().code, first.code);
  assert.equal(draw.draw(), null);
  assert.equal(draw.balance, 0);
});
