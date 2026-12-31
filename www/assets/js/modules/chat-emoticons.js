import { supabase } from './supabase-client.js';
import {
  getEmoticonPackByItemId,
  renderOwnedEmoticonPicker,
  switchEmoticonPickerPack,
} from './emoticons.js?v=20261231-08';
import { CHAT_EMOTICON_PREVIEWS } from './chat-emoticon-previews.js?v=20261230-12';
import { loadItemOrder, sortByItemOrder } from './inventory-order.js';
import { withAssetVersion } from './site-version.js';

const IMAGE_WAIT_MS = 15_000;
const LOADING_TEXT = '이모티콘을 불러오고 있어';
const ACTIVE_PANE = '[data-role="emoticon-pack-pane"]:not([hidden])';

function chatPreviewPath(item) {
  return CHAT_EMOTICON_PREVIEWS.has(item.code)
    ? withAssetVersion(`./images/emoticons/chat-preview/${item.code}.webp`)
    : item.imagePath;
}

// Use only artwork and labels in the local catalog. The chat RPC supplies
// the purchased item/code pairs and intentionally includes unequipped packs.
function pickerRows(owned, order) {
  const rows = [];
  for (const { item_id, emoticon_code } of owned) {
    if (item_id === 'emo-basic-01') continue;
    const item = getEmoticonPackByItemId(item_id).find((entry) => entry.code === emoticon_code);
    if (!item) continue;
    rows.push({
      item_id,
      emoticon_code,
      emoticon_label: item.label,
      image_path: chatPreviewPath(item),
      display_order: item.displayOrder,
    });
  }
  rows.sort((a, b) => a.display_order - b.display_order);
  return sortByItemOrder(rows, order, (row) => row.item_id);
}

async function loadPickerImages(images) {
  if (!images.length) return;
  let timeout;
  try {
    await Promise.race([
      Promise.all(images.map((image) => {
        image.loading = 'eager';
        if (image.dataset.src && !(image.complete && image.naturalWidth > 0)) {
          image.removeAttribute('src');
          image.src = image.dataset.src;
        }
        return image.decode();
      })),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Sticker previews timed out')), IMAGE_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function loadPack(pane) {
  const grid = pane.querySelector('.emoticon-picker__grid');
  const status = document.createElement('div');
  status.className = 'ct-emoticon-pack-status';
  status.setAttribute('role', 'status');
  status.textContent = LOADING_TEXT;
  pane.dataset.loadState = 'loading';
  grid.setAttribute('aria-busy', 'true');
  pane.append(status);

  try {
    await loadPickerImages([...grid.querySelectorAll('img[data-src]')]);
    status.remove();
    pane.dataset.loadState = 'ready';
  } catch {
    pane.dataset.loadState = 'error';
    status.textContent = '이모티콘을 불러오지 못했어';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '다시 불러오기';
    retry.addEventListener('click', () => {
      status.remove();
      void loadPack(pane);
    });
    status.append(retry);
  } finally {
    grid.removeAttribute('aria-busy');
  }
}

export function selectChatEmoticonPack(panel, packKey) {
  switchEmoticonPickerPack(panel, packKey);
  const body = panel.querySelector('.emoticon-picker__body');
  const pane = body?.querySelector(ACTIVE_PANE);
  if (!pane) return;
  body.scrollTop = 0;
  // Each request updates its own pane, so finishing a previous selection cannot reveal it.
  if (!pane.dataset.loadState) void loadPack(pane);
}

export async function showChatEmoticons(panel, userId) {
  const status = document.createElement('div');
  status.className = 'ct-emoticon-status ct-emoticon-status--loading';
  status.setAttribute('role', 'status');
  status.textContent = '이모티콘을 불러오는 중이야';
  panel.replaceChildren(status);
  const isOpen = () => status.isConnected && !panel.hidden;
  try {
    const [{ data, error }, order] = await Promise.all([
      supabase.rpc('chat_emoticons'),
      loadItemOrder(userId, 'emoticon'),
    ]);
    if (error) throw error;
    if (!isOpen()) return;
    const rows = pickerRows(data || [], order);
    if (rows.length) {
      // Keep the whole picker covered until the tabs and active grid can paint together.
      const content = document.createElement('div');
      content.innerHTML = renderOwnedEmoticonPicker(rows, {
        deferDetailImages: true,
        packIconPath(pack) {
          const icon = getEmoticonPackByItemId(pack.itemId)[0];
          return icon ? chatPreviewPath(icon) : pack.iconPath;
        },
      });
      const pane = content.querySelector(ACTIVE_PANE);
      await loadPickerImages([
        ...content.querySelectorAll('.emoticon-picker__pack-icon[src]'),
        ...(pane?.querySelectorAll('img[data-src]') ?? []),
      ]);
      if (!isOpen()) return;
      if (pane) pane.dataset.loadState = 'ready';
      panel.replaceChildren(...content.childNodes);
      return;
    }
    status.classList.remove('ct-emoticon-status--loading');
    status.textContent = '아직 구매한 이모티콘이 없어. ';
    const shop = document.createElement('a');
    shop.href = './store.html?category=emoticon';
    shop.textContent = '상점에서 보기';
    status.append(shop);
  } catch {
    if (!isOpen()) return;
    status.classList.remove('ct-emoticon-status--loading');
    status.textContent = '이모티콘을 불러오지 못했어. 다시 열어줘.';
  }
}
