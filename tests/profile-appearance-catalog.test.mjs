import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildProfileAppearanceCatalog } from '../scripts/build-profile-appearance-catalog.mjs';
import { parseCatalog } from '../assets/js/modules/profile-appearance.js';

const site = new URL('https://mallin-oi.com/');
const root = new URL('../', import.meta.url);
const { siteVersion } = JSON.parse(readFileSync(new URL('assets/version.json', root)));
globalThis.window = { location: site, __SITE_VERSION__: siteVersion };
const store = await import('../assets/js/modules/store-data.js');

test('Pages publishes every profile appearance with file-based cache keys', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mallinoi-appearance-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'profile-appearance-catalog.json');
  const script = fileURLToPath(new URL('scripts/build-profile-appearance-catalog.mjs', root));
  execFileSync(process.execPath, [script, filename]);
  const raw = readFileSync(filename, 'utf8');
  const data = JSON.parse(raw);
  const client = parseCatalog(raw);
  assert.equal(data.version, 1);
  assert.equal(data.revision, siteVersion);
  assert.deepEqual(data.frames.map(f => f.itemId), store.PROFILE_FRAME_CATALOG.map(f => f.itemId));
  assert.deepEqual(data.backgrounds.map(b => b.itemId), store.PROFILE_BACKGROUND_CATALOG.map(b => b.itemId));
  assert.deepEqual(data.effects.map(e => e.itemId), store.CHARACTER_EFFECT_CATALOG.map(e => e.itemId));
  assert.deepEqual(data.characters.map(c => c.itemId), store.CHARACTER_CATALOG.map(c => c.character_code));
  assert.deepEqual(data.skins.map(s => s.itemId), store.CHARACTER_SKIN_CATALOG.map(s => s.skin_code));

  const christmas = client.frames.find(f => f.itemId === 'BF-04');
  assert.match(christmas.cardImagePath, /\/christmas-card\.png\?/);
  assert.equal(christmas.cardInsets, '-9% -7% -6%');
  assert.match(data.frames.find(f => f.itemId === 'BF-02').pcImagePath, /\?design=jelly1&v=/);
  for (const group of ['frames', 'backgrounds', 'effects', 'characters', 'skins']) {
    assert.deepEqual(client[group].map(item => item.itemId), data[group].map(item => item.itemId));
    for (const item of data[group]) {
      const parsed = client[group].find(entry => entry.itemId === item.itemId);
      for (const [key, path] of Object.entries(item)) {
        if (!key.endsWith('Path')) continue;
        const url = new URL(path, site);
        assert.equal(url.origin, site.origin);
        assert.equal(parsed[key], url.href);
        const bytes = readFileSync(new URL('.' + url.pathname, root));
        assert.ok(bytes.length > 0);
        assert.equal(url.searchParams.get('v'), createHash('sha256').update(bytes).digest('hex').slice(0, 16));
      }
    }
  }
  for (const effect of data.effects) {
    const profile = store.getCharacterEffectRenderMeta(effect.itemId, 'profile');
    const parsed = client.effects.find(entry => entry.itemId === effect.itemId);
    assert.deepEqual(parsed.cssVars, profile.cssVars);
    for (const key of ['placement', 'context', 'animation', 'renderMode', 'className', 'sprite', 'cssVars']) {
      assert.deepEqual(effect[key], profile[key]);
    }
    assert.equal(effect.contexts, undefined);
    assert.equal(effect.layout, undefined);
  }
});

const artwork = '/images/characters/cucumber.png';
const fixture = {
  PROFILE_FRAME_CATALOG: [{ itemId: 'future-frame', pcImagePath: artwork, cardImagePath: artwork, cardInsets: '-5%' }],
  PROFILE_BACKGROUND_CATALOG: [],
  CHARACTER_CATALOG: [],
  CHARACTER_SKIN_CATALOG: [{ skin_code: 'future-skin', image_path: artwork, internal: 'unpublished' }],
  CHARACTER_EFFECT_CATALOG: [{ itemId: 'future-effect' }],
  getCharacterEffectRenderMeta: (itemId, context) => ({
    itemId, context, imagePath: artwork, placement: 'front', animation: 'none', className: '',
    cssVars: {}, sprite: { columnCount: 2, rowCount: 1, internal: 'unpublished' }, internal: 'unpublished',
  }),
};

test('new products need no export list and unrelated releases keep cached images', () => {
  const data = buildProfileAppearanceCatalog(fixture, 'first');
  const changed = buildProfileAppearanceCatalog({
    ...fixture,
    CHARACTER_SKIN_CATALOG: [{ skin_code: 'future-skin', image_path: artwork + '?v=second' }],
  }, 'second');
  assert.deepEqual(data.skins, changed.skins);
  assert.equal(data.frames[0].cardInsets, '-5%');
  assert.equal(data.frames[0].mobileImagePath, data.frames[0].pcImagePath);
  assert.equal(data.effects[0].itemId, 'future-effect');
  assert.deepEqual(data.effects[0].sprite, { columnCount: 2, rowCount: 1 });
  assert.doesNotMatch(JSON.stringify(data), /unpublished/);
});

test('missing images, external assets, duplicate IDs and unsafe styles fail the build', () => {
  for (const pcImagePath of ['/images/nonexistent-frame.png', 'https://example.com/images/a.png', 'javascript:test()']) {
    assert.throws(() => buildProfileAppearanceCatalog({
      ...fixture, PROFILE_FRAME_CATALOG: [{ itemId: 'sample', pcImagePath }],
    }, 'test'), /ENOENT|Invalid profile artwork/);
  }
  assert.throws(() => buildProfileAppearanceCatalog({
    ...fixture, PROFILE_FRAME_CATALOG: [...fixture.PROFILE_FRAME_CATALOG, ...fixture.PROFILE_FRAME_CATALOG],
  }, 'test'), /duplicate/);
  assert.throws(() => buildProfileAppearanceCatalog({
    ...fixture, getCharacterEffectRenderMeta: (...args) => ({
      ...fixture.getCharacterEffectRenderMeta(...args),
      cssVars: { '--character-effect-default-x': '0; background: url(//example.com)' },
    }),
  }, 'test'), /Invalid profile effect/);
});
