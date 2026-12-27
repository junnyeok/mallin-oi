import { supabase } from './supabase-client.js';
import { getEmoticonPackByItemId, renderOwnedEmoticonPicker } from './emoticons.js';
import { loadItemOrder, sortByItemOrder } from './inventory-order.js';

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
      image_path: item.imagePath,
      display_order: item.displayOrder,
    });
  }
  rows.sort((a, b) => a.display_order - b.display_order);
  return sortByItemOrder(rows, order, (row) => row.item_id);
}

export async function showChatEmoticons(panel, userId) {
  const status = document.createElement('div');
  status.className = 'ct-emoticon-status';
  status.setAttribute('role', 'status');
  status.textContent = '이모티콘을 불러오고 있어.';
  panel.replaceChildren(status);
  try {
    const [{ data, error }, order] = await Promise.all([
      supabase.rpc('chat_emoticons'),
      loadItemOrder(userId, 'emoticon'),
    ]);
    if (error) throw error;
    if (!status.isConnected || panel.hidden) return;
    const rows = pickerRows(data || [], order);
    if (rows.length) {
      panel.innerHTML = renderOwnedEmoticonPicker(rows);
      panel.scrollTop = 0;
      return;
    }
    status.textContent = '아직 구매한 이모티콘이 없어. ';
    const shop = document.createElement('a');
    shop.href = './store.html?category=emoticon';
    shop.textContent = '상점에서 보기';
    status.append(shop);
  } catch {
    status.textContent = '이모티콘을 불러오지 못했어. 다시 열어줘.';
  }
}
