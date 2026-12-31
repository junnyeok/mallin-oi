import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildStoreReleaseCatalog } from '../scripts/build-store-release-catalog.mjs';

const product = {
  id: 'paid-item',
  name: '유료 상품',
  price: 413,
  state: '판매 중',
  isPurchasable: true,
};

test('catalog includes purchasable items and free claims in stable ID order', () => {
  const items = [
    product,
    { ...product, id: 'future', state: '준비 중' },
    { ...product, id: 'retired', state: '판매 종료', isPurchasable: false },
    { ...product, id: 'unavailable', isPurchasable: false },
    { ...product, id: 'Free', name: '무료 상품', price: 0, state: '무료 지급' },
    { ...product, id: 'free', name: '0피클 상품', price: 0 },
  ];

  const catalog = buildStoreReleaseCatalog(items);
  assert.deepEqual(catalog, {
    version: 1,
    items: [
      { id: 'Free', name: '무료 상품', price: null },
      { id: 'free', name: '0피클 상품', price: null },
      { id: 'paid-item', name: '유료 상품', price: 413 },
    ],
  });
  assert.deepEqual(buildStoreReleaseCatalog(items.toReversed()), catalog);
});

test('malformed active products stop the release build', () => {
  assert.throws(() => buildStoreReleaseCatalog([product, product]), /Duplicate/);
  assert.throws(() => buildStoreReleaseCatalog([{ ...product, id: 'new&id' }]), /ID/);
  assert.throws(() => buildStoreReleaseCatalog([{ ...product, id: 'x'.repeat(101) }]), /ID/);
  assert.throws(() => buildStoreReleaseCatalog([{ ...product, name: ' ' }]), /name/);
  assert.throws(() => buildStoreReleaseCatalog([{ ...product, name: '줄바꿈\n상품' }]), /name/);
  assert.throws(() => buildStoreReleaseCatalog([{ ...product, name: '오'.repeat(121) }]), /name/);
  for (const price of [-1, 1.5, '413', 2147483648]) {
    assert.throws(() => buildStoreReleaseCatalog([{ ...product, price }]), /price/);
  }
  const tooManyItems = Array.from({ length: 501 }, (_, index) => ({ ...product, id: `item-${index}` }));
  assert.throws(() => buildStoreReleaseCatalog(tooManyItems), /at most 500/);
});

test('the deployment command exports the actual store catalog to JSON', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'mallinoi-store-release-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const outputPath = join(temp, 'store-release-catalog.json');
  const script = fileURLToPath(new URL('../scripts/build-store-release-catalog.mjs', import.meta.url));
  execFileSync(process.execPath, [script, outputPath]);

  const raw = await readFile(outputPath, 'utf8');
  const { version, items } = JSON.parse(raw);
  assert.equal(version, 1);
  assert.ok(items.length > 0);
  assert.deepEqual(items.map(({ id }) => id), items.map(({ id }) => id).sort());
  assert.ok(items.every((item) => Object.keys(item).join() === 'id,name,price'));
  assert.deepEqual(items.find(({ id }) => id === 'bgm-cucumbergirl&grilledegg-01'), {
    id: 'bgm-cucumbergirl&grilledegg-01',
    name: 'シャキッ！ムキッ！マッスル祭！',
    price: 687,
  });
});

test('New items lead with Hambucksday, followed by the winter box and other recent products', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const featured = catalog.getFeaturedStoreItems();
  assert.equal(featured.length, 15);
  assert.deepEqual(featured.slice(0, 12).map(({ id }) => id), [
    'BG-09', 'winter-edition-box', 'bgm-avocado-02', 'bgm-eggplant-02', 'bgm-cristmas-01', 'emo-cristmas-01', 'BF-04', 'BG-08', 'skin-broccoli-convenience-01', 'bgm-paprikegirl-01', 'skin-paprikagirl-01', 'bgm-cucumbergirl&grilledegg-01',
  ]);
  const [hambucksday, , , , , pack, frame, gym, skin] = featured;
  assert.equal(hambucksday.itemType, 'profile-background');
  assert.equal(hambucksday.description, '정크푸드와 맞서는 말린오이친구들이야.');
  assert.deepEqual(hambucksday.previewImages.map(({ imagePath }) => imagePath), [
    '/images/profile-background/hambucksday-preview-pc.jpg?v=test',
    '/images/profile-background/hambucksday-preview-mobile.jpg?v=test',
  ]);
  const equipped = catalog.getProfileBackgroundByItemId(hambucksday.id);
  assert.equal(equipped.pcImagePath, '/images/profile-background/hambucksday-pc.webp?v=test');
  assert.equal(equipped.mobileImagePath, '/images/profile-background/hambucksday-mobile.webp?v=test');
  assert.deepEqual(buildStoreReleaseCatalog([hambucksday]).items, [
    { id: 'BG-09', name: '말린져스 햄벅스데이', price: 1720 },
  ]);
  assert.deepEqual(buildStoreReleaseCatalog([pack, frame]).items, [
    { id: 'BF-04', name: '크리스마스가 왔오이', price: 627 },
    { id: 'emo-cristmas-01', name: '크리스마스가 왔오이 이모티콘팩', price: 698 },
  ]);
  assert.equal(skin.price, 558);
  const desktop = '/images/profile-background/mallodot-gym.png?v=test';
  const mobile = '/images/profile-background/mallodot-gym-mobile.png?v=test';
  assert.equal(gym.itemType, 'profile-background');
  assert.equal(gym.isPurchasable, true);
  assert.equal(gym.releaseDate, '2026-12-05');
  assert.equal(gym.thumbImagePath, desktop);
  assert.deepEqual(gym.previewImages.map(({ imagePath }) => imagePath), [desktop, mobile]);
  assert.deepEqual(catalog.getProfileBackgroundByItemId(gym.id), {
    itemId: gym.id, name: '말오닷 헬스장', profileBioTone: 'light',
    pcImagePath: desktop, mobileImagePath: mobile, thumbImagePath: desktop, displayOrder: 8,
  });
  assert.deepEqual(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.find(({ id }) => id === gym.id),
    { id: 'BG-08', name: '말오닷 헬스장', price: 608 });
});

test('Paprika Girl cheerleader precedes older featured skins and uses the parent inventory', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const item = catalog.getStoreItemById('skin-paprikagirl-01');
  const skin = catalog.getSkinCatalogItemBySkinCode('char-paprika-girl-cheerleader');

  const featuredAtRelease = catalog.getFeaturedStoreItems().filter((entry) => entry.releaseDate <= item.releaseDate);
  assert.equal(featuredAtRelease.find(({ category }) => category === 'skin'), item);
  assert.equal(item.price, 544);
  assert.equal(item.category, 'skin');
  assert.equal(item.isPurchasable, true);
  assert.equal(item.description, '퇴근 후 취미로 치어리딩을 하는 파프리카걸이야.');
  assert.equal(item.detailDescription, '구매하면 내프로필의 스킨 인벤토리에 추가되고, 클릭해서 바로 착용할 수 있어.');
  assert.deepEqual(catalog.getSkinParentRequirementByStoreItemId(item.id), {
    character_code: 'char-paprika-girl',
    character_name: '파프리카걸',
    parent_store_item_id: 'character-paprikagirl-01',
  });
  assert.equal(skin.store_item_id, item.id);
  assert.equal(skin.image_path, item.thumbImagePath);
  assert.equal(item.previewImages[0].imagePath, item.thumbImagePath);
  assert.deepEqual(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.find(({ id }) => id === item.id),
    { id: item.id, name: '치어리더 파프리카걸', price: 544 });
});

test('the remaining December 2 featured BGM leads earlier BGM and shares media in the shop and inventory', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const specs = [
    { id: 'bgm-paprikegirl-01', name: "Shop's Closed", price: 578, description: '파프리카걸의 취미생활은 치어리딩이야.' },
  ];
  const featuredBgm = catalog.getFeaturedStoreItems().filter(
    ({ category, releaseDate }) => category === 'bgm' && releaseDate <= '2026-12-02',
  );
  assert.deepEqual(featuredBgm.slice(0, specs.length).map(({ id }) => id), specs.map(({ id }) => id));
  const released = buildStoreReleaseCatalog(catalog.STORE_ITEMS).items;
  for (const { id, name, price, description } of specs) {
    const item = catalog.getStoreItemById(id);
    assert.deepEqual(released.find((entry) => entry.id === id), { id, name, price });
    assert.equal(item.description, description);
    assert.equal(item.detailDescription, '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.');
    assert.equal(item.category, 'bgm');
    assert.equal(item.previewImages[0].imagePath, item.thumbImagePath);
    const [track] = catalog.BGM_CATALOG.filter((entry) => entry.storeItemId === id);
    assert.equal(track.title, name);
    assert.equal(track.audioPath, item.previewAudioPath);
    assert.equal(track.coverPath, item.thumbImagePath);
    for (const [asset, expected] of [
      [track.audioPath, `/assets/mp3/${name}.mp3`],
      [track.coverPath, `/images/BGM/${name}.png`],
    ]) {
      const actual = decodeURIComponent(new URL(asset, 'https://mallin-oi.com/').pathname);
      assert.equal(actual, expected);
      assert.ok((await readFile('.' + actual)).length > 0);
    }
  }
});

test('the retired Eggplant Boy BGM is absent from the shop, detail, featured, inventory and playback catalogs', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const retiredItemId = 'bgm-eggplant-01';
  const retiredTrackId = 'mallin-oi-eggplant-01';
  assert.equal(catalog.getStoreItemById(retiredItemId), null);
  assert.equal(catalog.STORE_ITEMS.some(item => item.id === retiredItemId), false);
  assert.equal(catalog.getFeaturedStoreItems(catalog.STORE_ITEMS.length).some(item => item.id === retiredItemId), false);
  assert.equal(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.some(item => item.id === retiredItemId), false);
  assert.equal(catalog.BGM_CATALOG.some(track => track.storeItemId === retiredItemId || track.id === retiredTrackId), false);
  assert.equal(catalog.getStoreItemById('bgm-eggplant-02').name, 'Stay a Little');
  assert.equal(catalog.BGM_CATALOG.find(track => track.storeItemId === 'bgm-paprikegirl-01').title, "Shop's Closed");
});

test('Stay a Little uses a new product and track ID with the requested price, description, cover and audio', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const id = 'bgm-eggplant-02';
  const item = catalog.getStoreItemById(id);
  const tracks = catalog.BGM_CATALOG.filter(track => track.storeItemId === id);
  assert.equal(tracks.length, 1);
  const [track] = tracks;
  const releasedBy = (entry) => entry.releaseDate <= item.releaseDate;
  assert.equal(catalog.getFeaturedStoreItems().find(releasedBy), item);
  assert.equal(catalog.STORE_ITEMS.toSorted((a, b) => b.releaseDate.localeCompare(a.releaseDate)).find(releasedBy), item);
  assert.deepEqual(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.find(entry => entry.id === id), {
    id, name: 'Stay a Little', price: 527,
  });
  assert.equal(item.category, 'bgm');
  assert.equal(item.badge, 'BGM');
  assert.equal(item.icon, '🍆🎵');
  assert.equal(item.state, '판매 중');
  assert.equal(item.description, '가지소년의 첫번째 곡이야');
  assert.equal(item.detailDescription, '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.');
  assert.equal(item.releaseDate, '2026-12-21');
  assert.equal(item.isPurchasable, true);
  assert.equal(item.previewImages.length, 1);
  assert.equal(item.previewImages[0].code, 'bgm-eggplant-02-lp');
  assert.equal(item.previewImages[0].label, 'Stay a Little LP');
  assert.equal(track.id, 'mallin-oi-eggplant-02');
  assert.equal(track.title, item.name);
  assert.equal(track.coverPath, item.thumbImagePath);
  assert.equal(track.coverPath, item.previewImages[0].imagePath);
  assert.equal(track.audioPath, item.previewAudioPath);
  assert.equal(track.isDefault, false);
  assert.equal(track.displayOrder, 22);
  assert.equal(catalog.getStoreItemDetailHref(id), './store-item.html?id=bgm-eggplant-02');
  for (const [asset, expected] of [
    [track.audioPath, '/assets/mp3/Stay a Little.mp3'],
    [track.coverPath, '/images/BGM/Stay a Little.png'],
  ]) {
    const url = new URL(asset, 'https://mallin-oi.com/');
    assert.equal(url.searchParams.get('v'), 'test');
    const actual = decodeURIComponent(url.pathname);
    assert.equal(actual, expected);
    assert.ok((await readFile('.' + actual)).length > 0);
  }
  assert.equal(
    await readFile('assets/js/modules/store-data.js', 'utf8'),
    await readFile('www/assets/js/modules/store-data.js', 'utf8'),
  );
});

test('Slow Brew has a queue cover and shares its full LP and audio with the purchasable track', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const id = 'bgm-avocado-02';
  const item = catalog.getStoreItemById(id);
  const tracks = catalog.BGM_CATALOG.filter(track => track.storeItemId === id);
  assert.equal(tracks.length, 1);
  const [track] = tracks;

  assert.deepEqual(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.find(entry => entry.id === id), {
    id, name: 'Slow Brew', price: 641,
  });
  assert.equal(item.category, 'bgm');
  assert.equal(item.badge, 'BGM');
  assert.equal(item.icon, '🥑🎵');
  assert.equal(item.state, '판매 중');
  assert.equal(item.description, '아보카도 사장님도 26년 마지막 장사를 했어');
  assert.equal(item.detailDescription, '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.');
  assert.equal(item.isPurchasable, true);
  assert.deepEqual(item.previewImages, [{
    code: 'bgm-avocado-02-lp',
    label: 'Slow Brew LP',
    imagePath: '/images/BGM/Slow%20Brew.png?v=test',
    displayOrder: 1,
  }]);
  assert.equal(catalog.getStoreItemDetailHref(id), './store-item.html?id=bgm-avocado-02');
  assert.equal(track.id, 'mallin-oi-avocado-02');
  assert.equal(track.title, item.name);
  assert.equal(track.coverPath, item.thumbImagePath);
  assert.equal(track.coverPath, item.previewImages[0].imagePath);
  assert.equal(track.audioPath, item.previewAudioPath);
  assert.equal(track.audioPath, '/assets/mp3/Slow%20Brew.mp3?v=test');
  assert.equal(track.isDefault, false);
  for (const file of [
    'assets/mp3/Slow Brew.mp3',
    'images/BGM/Slow Brew.png',
    `images/BGM/queue/${track.id}.webp`,
  ]) {
    assert.ok((await readFile(file)).length > 0);
  }
});

test('Christmas BGM preserves the requested product data and uses identical audio and cover in the shop and inventory', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const id = 'bgm-cristmas-01';
  const item = catalog.getStoreItemById(id);
  const track = catalog.BGM_CATALOG.find(entry => entry.storeItemId === id);
  assert.equal(catalog.getFeaturedStoreItems().filter(entry => entry.category === 'bgm')[2].id, id);
  assert.deepEqual(buildStoreReleaseCatalog(catalog.STORE_ITEMS).items.find(entry => entry.id === id), {
    id, name: '크리스마스가 왔오이', price: 629,
  });
  assert.equal(item.category, 'bgm');
  assert.equal(item.badge, 'BGM');
  assert.equal(item.icon, '🎄🎵');
  assert.equal(item.state, '판매 중');
  assert.equal(item.description, '크리스마스가 왔오이~');
  assert.equal(item.detailDescription, '구매하면 내프로필의 인벤토리에 추가되고, 장착 후 상단 BGM 버튼 팝업에서 재생할 수 있어.');
  assert.equal(item.isPurchasable, true);
  assert.equal(item.previewImages.length, 1);
  assert.equal(track.id, 'mallin-oi-cristmas-01');
  assert.equal(track.title, item.name);
  assert.equal(track.coverPath, item.thumbImagePath);
  assert.equal(track.coverPath, item.previewImages[0].imagePath);
  assert.equal(track.audioPath, item.previewAudioPath);
  assert.equal(track.isDefault, false);
  const files = [
    [track.audioPath, '/assets/mp3/크리스마스가왔오이.mp3'],
    [track.coverPath, '/images/BGM/크리스마스가왔오이.png'],
  ];
  for (const [asset, expected] of files) {
    const actual = decodeURIComponent(new URL(asset, 'https://mallin-oi.com/').pathname);
    assert.equal(actual, expected);
    assert.ok((await readFile('.' + actual)).length > 0);
  }
  assert.equal(
    await readFile('assets/js/modules/store-data.js', 'utf8'),
    await readFile('www/assets/js/modules/store-data.js', 'utf8'),
  );
});

test('the festival BGM leads previously released tracks and shares its preview media with the inventory track', async () => {
  globalThis.window = { __SITE_VERSION__: 'test', location: new URL('https://mallin-oi.com/') };
  const catalog = await import('../assets/js/modules/store-data.js');
  const id = 'bgm-cucumbergirl&grilledegg-01';
  const title = 'シャキッ！ムキッ！マッスル祭！';
  const item = catalog.getStoreItemById(id);
  const track = catalog.BGM_CATALOG.find((entry) => entry.storeItemId === id);
  const newest = catalog.STORE_ITEMS.toSorted((left, right) => right.releaseDate.localeCompare(left.releaseDate));

  const previouslyReleasedBgm = (entry) => entry.category === 'bgm' && entry.releaseDate <= item.releaseDate;
  assert.equal(catalog.getFeaturedStoreItems().find(previouslyReleasedBgm), item);
  assert.equal(newest.find(previouslyReleasedBgm), item);
  assert.equal(item.category, 'bgm');
  assert.equal(item.isPurchasable, true);
  assert.equal(item.previewAudioPath, `/assets/mp3/${encodeURIComponent(title)}.mp3?v=test`);
  assert.equal(item.thumbImagePath, `/images/BGM/${encodeURIComponent(title)}.png?v=test`);
  assert.equal(item.previewImages.length, 1);
  assert.equal(item.previewImages[0].imagePath, item.thumbImagePath);
  assert.equal(track.id, 'mallin-oi-cucumbergirl-grilledegg-01');
  assert.equal(track.title, title);
  assert.equal(track.coverPath, item.thumbImagePath);
  assert.equal(track.audioPath, item.previewAudioPath);
  assert.equal(new URL(catalog.getStoreItemDetailHref(id), 'https://mallin-oi.com/').searchParams.get('id'), id);
});

test('the representative BGM request accepts the festival, Eggplant Boy and Avocado IDs and rejects invalid or retired IDs', async () => {
  const moduleUrl = new URL('../assets/js/modules/bgm-preferences.js', import.meta.url);
  const source = await readFile(moduleUrl, 'utf8');
  const stubbedSource = source.replace(
    "import { supabase } from './supabase-client.js';",
    `export const calls = [];
    const supabase = {
      rpc: async (name, args) => {
        calls.push({ name, args });
        return { data: [{ success: true, profile_featured_bgm_item_id: args.p_item_id }] };
      },
    };`,
  );
  const { calls, saveMyProfileFeaturedBgm } = await import(
    `data:text/javascript,${encodeURIComponent(stubbedSource)}`
  );
  const id = 'bgm-cucumbergirl&grilledegg-01';

  assert.equal((await saveMyProfileFeaturedBgm(id)).itemId, id);
  assert.equal((await saveMyProfileFeaturedBgm('bgm-eggplant-02')).itemId, 'bgm-eggplant-02');
  assert.equal((await saveMyProfileFeaturedBgm('bgm-avocado-02')).itemId, 'bgm-avocado-02');
  await assert.rejects(saveMyProfileFeaturedBgm('other&bgm'), /상품 정보가 올바르지 않아/);
  await assert.rejects(saveMyProfileFeaturedBgm('bgm-eggplant-01'), /판매 종료된 BGM/);
  assert.deepEqual(calls, [
    { name: 'set_my_profile_featured_bgm', args: { p_item_id: id } },
    { name: 'set_my_profile_featured_bgm', args: { p_item_id: 'bgm-eggplant-02' } },
    { name: 'set_my_profile_featured_bgm', args: { p_item_id: 'bgm-avocado-02' } },
  ]);
});

test('stale BGM preferences never reselect a retired track or discard the remaining songs', async () => {
  const source = await readFile(new URL('../assets/js/modules/bgm-preferences.js', import.meta.url), 'utf8');
  const stubbedSource = source.replace(
    "import { supabase } from './supabase-client.js';",
    `export const stored = new Map();
    const localStorage = {
      getItem: key => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key),
    };
    const supabase = { from: () => ({ update: () => ({ eq: async () => ({}) }) }) };`,
  );
  const {
    stored,
    getLocalCurrentBgmTrackId,
    getLocalSelectedBgmTrackIds,
    applyBgmPreferencesToLocal,
    getBgmPreferencesFromProfileRow,
    saveRemoteBgmPreferences,
  } = await import(`data:text/javascript,${encodeURIComponent(stubbedSource)}`);

  const retired = 'mallin-oi-eggplant-01';
  const other = 'mallin-oi-paprikegirl-01';
  const selectedKey = 'mallin_bgm_selected_track_ids_v1';
  const currentKey = 'mallin_bgm_selected_track_id_v1';
  stored.set(selectedKey, JSON.stringify([retired, other]));
  stored.set(currentKey, retired);
  assert.deepEqual([...getLocalSelectedBgmTrackIds()], [other]);
  assert.equal(getLocalCurrentBgmTrackId(), other);
  assert.deepEqual(getBgmPreferencesFromProfileRow({
    bgm_selected_track_ids: [retired, other],
    bgm_current_track_id: retired,
  }), { selectedTrackIds: [other], currentTrackId: other });
  assert.deepEqual(getBgmPreferencesFromProfileRow({
    bgm_selected_track_ids: JSON.stringify([retired]),
    bgm_current_track_id: retired,
  }), { selectedTrackIds: [], currentTrackId: '' });
  assert.deepEqual(applyBgmPreferencesToLocal({ selectedTrackIds: [retired, other], currentTrackId: retired }),
    { selectedTrackIds: [other], currentTrackId: other });
  const saved = await saveRemoteBgmPreferences('user', { selectedTrackIds: [other, retired], currentTrackId: retired });
  assert.deepEqual(saved.bgm_selected_track_ids, [other]);
  assert.equal(saved.bgm_current_track_id, other);
  stored.delete(selectedKey);
  stored.set(currentKey, retired);
  assert.deepEqual([...getLocalSelectedBgmTrackIds()], []);
});
