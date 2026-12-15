import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const site = new URL('https://mallin-oi.com/');
const root = new URL('../', import.meta.url);
const spriteFields = [
  'columnCount', 'rowCount', 'frameWidth', 'frameHeight', 'frameCount',
  'frameDurationMs', 'loop', 'frameBottomOffsets', 'reducedMotionFrame',
];

function profileEffect(meta, image) {
  const { itemId, placement, animation, className, renderMode, cssVars, sprite } = meta;
  for (const token of [placement, animation, className, renderMode]) {
    if (token !== undefined && (typeof token !== 'string' || !/^[a-z0-9_-]*$/i.test(token))) {
      throw new Error('Invalid profile effect token for ' + itemId);
    }
  }
  for (const [key, value] of Object.entries(cssVars)) {
    if (!/^--character-effect-[a-z0-9-]+$/.test(key) ||
        typeof value !== 'string' || !/^[a-z0-9 .%/-]+$/i.test(value)) {
      throw new Error('Invalid profile effect property for ' + itemId);
    }
  }
  const effect = {
    itemId, context: 'profile', placement, animation, className,
    imagePath: image(meta.imagePath), cssVars,
  };
  if (renderMode) effect.renderMode = renderMode;
  if (sprite) {
    effect.sprite = {};
    for (const field of spriteFields) {
      const value = sprite[field];
      if (value === undefined) continue;
      const valid = field === 'loop' ? typeof value === 'boolean'
        : field === 'frameBottomOffsets' ? Array.isArray(value) && value.every(Number.isFinite)
        : Number.isSafeInteger(value) && value >= 0;
      if (!valid) throw new Error('Invalid profile sprite field for ' + itemId);
      effect.sprite[field] = value;
    }
  }
  return effect;
}

export function buildProfileAppearanceCatalog(store, revision) {
  if (typeof revision !== 'string' || !revision.trim()) throw new Error('Missing siteVersion');
  const hashes = new Map();

  function image(path) {
    const url = new URL(path, site);
    if (url.origin !== site.origin || !/^\/images\/.+\.(png|jpe?g|webp|gif|avif|svg)$/i.test(url.pathname)) {
      throw new Error('Invalid profile artwork path: ' + path);
    }
    // Keep the same cache key through unrelated site releases, including for shared base skins.
    if (!hashes.has(url.pathname)) {
      const bytes = readFileSync(new URL('.' + url.pathname, root));
      if (!bytes.length) throw new Error('Empty profile artwork: ' + path);
      hashes.set(url.pathname, createHash('sha256').update(bytes).digest('hex').slice(0, 16));
    }
    url.searchParams.set('v', hashes.get(url.pathname));
    return url.pathname + url.search;
  }

  function artwork({ itemId, pcImagePath, mobileImagePath, cardImagePath, cardInsets }) {
    const result = {
      itemId,
      pcImagePath: image(pcImagePath),
      mobileImagePath: image(mobileImagePath || pcImagePath),
    };
    if (cardImagePath) result.cardImagePath = image(cardImagePath);
    if (cardInsets) {
      if (typeof cardInsets !== 'string' || !/^-?\d+(?:\.\d+)?%(?: -?\d+(?:\.\d+)?%){0,3}$/.test(cardInsets)) {
        throw new Error('Invalid profile card insets for ' + itemId);
      }
      result.cardInsets = cardInsets;
    }
    return result;
  }

  // Project only rendering data, including defaults and already-owned retired products.
  const groups = {
    frames: store.PROFILE_FRAME_CATALOG.map(artwork),
    backgrounds: store.PROFILE_BACKGROUND_CATALOG.map(artwork),
    effects: store.CHARACTER_EFFECT_CATALOG.map(({ itemId }) =>
      profileEffect(store.getCharacterEffectRenderMeta(itemId, 'profile'), image)),
    characters: store.CHARACTER_CATALOG.map(({ character_code, base_image_path }) =>
      ({ itemId: character_code, imagePath: image(base_image_path) })),
    skins: store.CHARACTER_SKIN_CATALOG.map(({ skin_code, image_path }) =>
      ({ itemId: skin_code, imagePath: image(image_path) })),
  };
  for (const [name, entries] of Object.entries(groups)) {
    const ids = new Set();
    for (const { itemId } of entries) {
      if (typeof itemId !== 'string' || !/^[a-z0-9_-]+$/i.test(itemId) || ids.has(itemId)) {
        throw new Error('Invalid or duplicate ' + name + ' ID: ' + itemId);
      }
      ids.add(itemId);
    }
  }
  return { version: 1, revision, ...groups };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2];
  if (!output) throw new Error('Usage: node scripts/build-profile-appearance-catalog.mjs <output-path>');
  const { siteVersion } = JSON.parse(readFileSync(new URL('assets/version.json', root), 'utf8'));
  globalThis.window = { location: site, __SITE_VERSION__: siteVersion };
  const store = await import('../assets/js/modules/store-data.js');
  const catalog = buildProfileAppearanceCatalog(store, siteVersion);
  writeFileSync(output, JSON.stringify(catalog) + '\n', 'utf8');
}
