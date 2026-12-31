import { supabase } from './supabase-client.js';
import {
  getEmoticonPackByItemId,
  prepareEmoticonPicker,
  selectLazyEmoticonPickerPack,
} from './emoticons.js?v=20261231-09';
import { CHAT_EMOTICON_PREVIEWS } from './chat-emoticon-previews.js?v=20261230-12';
import { loadItemOrder, sortByItemOrder } from './inventory-order.js';
import { withAssetVersion } from './site-version.js';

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

export function selectChatEmoticonPack(panel, packKey) {
  selectLazyEmoticonPickerPack(panel, packKey, 'ct-emoticon-pack-status');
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
      await prepareEmoticonPicker(content, rows, {
        packIconPath(pack) {
          const icon = getEmoticonPackByItemId(pack.itemId)[0];
          return icon ? chatPreviewPath(icon) : pack.iconPath;
        },
      });
      if (!isOpen()) return;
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
