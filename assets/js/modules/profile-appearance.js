// Shared by the Calendar and Ledger bundles. Only public artwork metadata is cached.
const SITE = 'https://mallin-oi.com';
const CATALOG = SITE + '/assets/profile-appearance-catalog.json';
const CACHE_KEY = 'mallin:profile-appearance:v1';
const MAX_BYTES = 512 * 1024;
const CHARACTER_DIRS = ['characters', 'skins'];
const PLACEMENTS = ['overhead', 'behind', 'side-left', 'side-right', 'aura-back', 'front', 'front-small'];
let cached;
let pending;

function imageUrl(path, directories) {
  if (typeof path !== 'string' || !path.trim() || path.length > 2048) return '';
  try {
    const url = new URL(path.trim(), SITE + '/');
    if (url.origin !== SITE || url.username || url.password) return '';
    const [, root, directory, ...parts] = url.pathname.split('/');
    if (root !== 'images' || !directories.includes(directory) || !parts.length) return '';
    if (!/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(url.pathname)) return '';
    if (parts.some(part => !part || /[\\/%?#\u0000-\u001f]/.test(decodeURIComponent(part)))) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

// Profiles save the actual character/skin path, sometimes with an older version query.
export function profileCharacterUrl(path, catalog) {
  const url = imageUrl(path, CHARACTER_DIRS);
  if (!url || !catalog) return url;
  const file = url.split('?')[0];
  const match = entry => entry.imagePath.split('?')[0] === file;
  return catalog.skins.find(match)?.imagePath || catalog.characters.find(match)?.imagePath || url;
}

function artwork(item, dir) {
  const pc = imageUrl(item.pcImagePath, [dir]);
  const mobile = imageUrl(item.mobileImagePath, [dir]);
  const card = imageUrl(item.cardImagePath, [dir]);
  if (!pc && !mobile && !card) return null;
  const result = { itemId: item.itemId, pcImagePath: pc || mobile || card, mobileImagePath: mobile || pc || card };
  if (card) result.cardImagePath = card;
  if (typeof item.cardInsets === 'string' && /^-?\d{1,2}(?:\.\d+)?%(?: -?\d{1,2}(?:\.\d+)?%){0,3}$/.test(item.cardInsets)) {
    result.cardInsets = item.cardInsets;
  }
  return result;
}

function spriteMeta(sprite) {
  if (!sprite) return;
  const { columnCount, rowCount, frameWidth, frameHeight, frameCount, frameDurationMs } = sprite;
  if (![columnCount, rowCount, frameWidth, frameHeight, frameCount].every(
    n => Number.isInteger(n) && n > 0 && n <= 4096,
  ) || columnCount * rowCount > 1024 || frameCount > columnCount * rowCount) return;
  return {
    columnCount, rowCount, frameWidth, frameHeight, frameCount,
    frameDurationMs: Number.isFinite(frameDurationMs) ? Math.max(16, frameDurationMs) : 100,
    loop: sprite.loop !== false,
    reducedMotionFrame: Number.isInteger(sprite.reducedMotionFrame) ? sprite.reducedMotionFrame : 0,
    frameBottomOffsets: Array.isArray(sprite.frameBottomOffsets)
      ? sprite.frameBottomOffsets.slice(0, frameCount).map(n => Number.isFinite(n) ? n : 0) : [],
  };
}

// Never forward arbitrary markup, styles, or animation code from the network.
function effectMeta(item) {
  const imagePath = imageUrl(item.imagePath, ['character-effects']);
  if (!imagePath) return null;
  const cssVars = {};
  for (const [key, value] of Object.entries(item.cssVars || {})) {
    if (!/^--character-effect-[a-z-]{1,64}$/.test(key) || typeof value !== 'string' || value.length > 64) continue;
    if (/^(?:-?\d+(?:\.\d+)?(?:%|px|deg|ms|s)?)(?: (?:\/ )?-?\d+(?:\.\d+)?(?:%|px)?)?$/.test(value)
        || /^(linear|ease|ease-in|ease-out|ease-in-out)$/.test(value)) cssVars[key] = value;
  }
  return {
    itemId: item.itemId, context: 'profile', imagePath, cssVars,
    className: typeof item.className === 'string' && /^character-effect-[\w-]+$/.test(item.className) ? item.className : '',
    placement: PLACEMENTS.includes(item.placement) ? item.placement : 'overhead',
    animation: item.animation === 'float' ? 'float' : 'none',
    renderMode: item.renderMode === 'spider-web-svg' ? item.renderMode : '',
    sprite: spriteMeta(item.sprite),
  };
}

export function parseCatalog(text) {
  if (!text || text.length > MAX_BYTES) return null;
  const data = JSON.parse(text);
  if (data?.version !== 1 || typeof data.revision !== 'string' || !data.revision) return null;
  const result = { version: 1, revision: data.revision };
  const character = item => ({ itemId: item.itemId, imagePath: imageUrl(item.imagePath, CHARACTER_DIRS) });
  for (const [key, sanitize] of Object.entries({
    frames: item => artwork(item, 'profile-frame'),
    backgrounds: item => artwork(item, 'profile-background'),
    effects: effectMeta, characters: character, skins: character,
  })) {
    if (!Array.isArray(data[key]) || !data[key].length) return null;
    result[key] = data[key].filter(item => typeof item?.itemId === 'string' && /^[\w-]{1,128}$/.test(item.itemId))
      .map(sanitize).filter(item => item && (item.pcImagePath || item.imagePath));
    if (!result[key].length) return null;
  }
  return result;
}

export function getCachedProfileCatalog() {
  if (cached !== undefined) return cached;
  try {
    cached = parseCatalog(localStorage.getItem(CACHE_KEY));
  } catch {
    cached = null;
  }
  return cached;
}

async function refreshCatalog() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    // Bypass the Pages edge cache on return from the store. Never send account information.
    const response = await fetch(CATALOG + '?check=' + Date.now(), {
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) return getCachedProfileCatalog();
    const next = parseCatalog(await response.text());
    if (next) {
      cached = next;
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(next)); } catch { /* In-memory cache still works. */ }
    }
  } catch {
    // Keep the last working catalog during connection failures or incompatible upgrades.
  } finally {
    clearTimeout(timer);
  }
  return getCachedProfileCatalog();
}

export function loadProfileCatalog() {
  if (!pending) pending = refreshCatalog().finally(() => { pending = null; });
  return pending;
}
