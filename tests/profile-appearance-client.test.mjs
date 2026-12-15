import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCatalog, profileCharacterUrl } from '../assets/js/modules/profile-appearance.js';

const site = 'https://mallin-oi.com';
const data = {
  version: 1, revision: 'future',
  frames: [{
    itemId: 'BF-future', pcImagePath: '/images/profile-frame/new/pc.png',
    cardImagePath: '/images/profile-frame/new/card.png', cardInsets: '-9% -7% -6%',
  }],
  backgrounds: [{ itemId: 'BG-future', pcImagePath: './images/profile-background/night.webp' }],
  effects: [{
    itemId: 'future-effect', imagePath: '/images/character-effects/motion.png',
    cssVars: { '--character-effect-default-width': '110%' }, animation: 'float',
    sprite: { columnCount: 2, rowCount: 1, frameWidth: 50, frameHeight: 50, frameCount: 2 },
  }],
  characters: [{ itemId: 'char-new', imagePath: '/images/characters/새 캐릭터.png?v=current' }],
  skins: [{ itemId: 'skin-new', imagePath: '/images/skins/새 캐릭터/skin.webp?v=current' }],
};
const encode = (overrides = {}) => JSON.stringify({ ...data, ...overrides });

test('bundled JS and CSS match the calendar launcher sources', () => {
  for (const path of ['js/modules/profile-appearance.js', 'js/modules/app-calendar.js', 'css/main/app-calendar-main.css']) {
    assert.deepEqual(readFileSync('assets/' + path), readFileSync('www/assets/' + path));
  }
});

test('new and legacy equipment paths resolve with current artwork without an app-specific ID list', () => {
  const catalog = parseCatalog(encode());
  assert.equal(catalog.frames[0].cardImagePath, site + '/images/profile-frame/new/card.png');
  assert.equal(catalog.frames[0].cardInsets, '-9% -7% -6%');
  assert.equal(catalog.backgrounds[0].mobileImagePath, site + '/images/profile-background/night.webp');
  assert.equal(catalog.effects[0].sprite.frameCount, 2);
  assert.equal(catalog.effects[0].animation, 'float');
  for (const entry of [...data.characters, ...data.skins]) {
    assert.equal(profileCharacterUrl('.' + entry.imagePath.replace('current', 'old'), catalog),
      new URL(entry.imagePath, site).href);
  }
  assert.equal(profileCharacterUrl('./images/skins/cucumber-owner.png', catalog), site + '/images/skins/cucumber-owner.png');
  assert.deepEqual(parseCatalog(JSON.stringify(catalog)), catalog);
});

test('external assets, CSS injection, unbounded sprites and incompatible layouts are discarded', () => {
  for (const path of ['//elsewhere.test/images/skins/skin.png', 'https://name@mallin-oi.com/images/skins/skin.png',
    'javascript:alert(1)', 'data:image/svg+xml,test', '/images/skins/../private.png',
    '/images/skins/x%2Fxx.png', '/images/skins/x%5cy.png', '/images/skins/file.txt']) {
    assert.equal(profileCharacterUrl(path), '');
  }
  assert.equal(parseCatalog(encode({ version: 2 })), null);
  assert.equal(parseCatalog(encode({ effects: [] })), null);
  const next = parseCatalog(encode({
    frames: [{ ...data.frames[0], cardImagePath: '//elsewhere.test/images/profile-frame/evil.png', cardInsets: '0;opacity:0;' }],
    effects: [{ ...data.effects[0], sprite: { ...data.effects[0].sprite, columnCount: 50000 },
      className: 'other', cssVars: { '--character-effect-default-width': 'url(evil)', '--app-bg': '0' } }],
  }));
  assert.equal(next.frames[0].cardImagePath, undefined);
  assert.equal(next.frames[0].cardInsets, undefined);
  assert.equal(next.effects[0].className, '');
  assert.equal(next.effects[0].sprite, undefined);
  assert.deepEqual(next.effects[0].cssVars, {});
});

test('app refresh shares in-flight work, survives invalid or offline replies and reads the last public catalog on restart', async t => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  let saved = 'corrupt';
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => saved,
    setItem(key, value) { saved = value; },
  } });
  let next = encode();
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).origin, site);
    assert.equal(new URL(url).pathname, '/assets/profile-appearance-catalog.json');
    assert.equal(options.credentials, 'omit');
    if (!next) throw Error('offline');
    return new Response(next);
  });
  const first = await import('../assets/js/modules/profile-appearance.js?initial');
  assert.equal(first.getCachedProfileCatalog(), null);
  const [a, b] = await Promise.all([first.loadProfileCatalog(), first.loadProfileCatalog()]);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(a.revision, 'future');
  assert.equal(a, b);
  next = encode({ revision: 'new-artwork' });
  assert.equal((await first.loadProfileCatalog()).revision, 'new-artwork');
  const restart = await import('../assets/js/modules/profile-appearance.js?restart');
  for (next of ['invalid', encode({ frames: [] }), encode({ version: 2 }), null]) {
    const latest = await restart.loadProfileCatalog();
    assert.equal(latest.revision, 'new-artwork');
    assert.equal(latest.frames[0].itemId, 'BF-future');
  }
});
