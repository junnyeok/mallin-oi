import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('상점 목록은 description, 상품 상세는 detailDescription만 표시한다', async () => {
  const [rootStoreSource, mobileStoreSource] = await Promise.all([
    readFile('assets/js/modules/store.js', 'utf8'),
    readFile('www/assets/js/modules/store.js', 'utf8'),
  ]);

  assert.equal(mobileStoreSource, rootStoreSource);
  assert.equal(
    rootStoreSource.match(/\$\{item\.description\}/g)?.length,
    1,
    'description은 상점 목록 카드에서만 렌더링해야 한다.',
  );
  assert.equal(
    rootStoreSource.match(/\$\{item\.detailDescription\}/g)?.length,
    1,
    'detailDescription은 상품 상세에서만 렌더링해야 한다.',
  );
  assert.match(
    rootStoreSource,
    /class="store-card__desc">\$\{item\.description\}<\/p>/,
  );
  assert.match(
    rootStoreSource,
    /class="store-item-detail__desc">\$\{item\.detailDescription\}<\/p>/,
  );
  assert.doesNotMatch(
    rootStoreSource,
    /class="store-item-detail__desc">\$\{item\.description\}<\/p>/,
  );
});

test('직접 들어온 상품 상세는 품목을 그린 뒤 그 상품의 방문을 처리한다', async () => {
  const source = await readFile('assets/js/modules/store.js', 'utf8');
  const code = source.slice(source.indexOf('async function initStoreItemPage('), source.indexOf('export async function initStore('));
  const target = 'bgm-avocado-02';
  const visits = [];
  const root = { innerHTML: '', querySelector: () => ({ addEventListener() {} }) };
  const window = { location: new URL(`https://mallin-oi.com/store-item.html?id=${target}&from=search`) };
  const init = runInNewContext(code + '\ninitStoreItemPage', {
    window, URLSearchParams, $: () => root,
    getStoreItemById: id => id === target ? { id, name: 'Slow Brew', category: 'bgm' } : null,
    storeListStateHref: () => '/store.html',
    readStoreListState() {},
    destroyStoreItemBgmPreview() {},
    renderStoreItemPreview() {},
    formatPrice() {},
    prepareCharacterEffects() {},
    bindStoreItemBgmPreview() {},
    bindStoreAccount: () => ({ ready: Promise.resolve() }),
    acknowledgeRelatedPage(visit, node) {
      assert.match(node.innerHTML, /Slow Brew/);
      visits.push(visit.id);
    },
  });
  await init();
  assert.deepEqual(visits, [target]);
  window.location.search = '?id=missing';
  await init();
  assert.deepEqual(visits, [target]);
});
