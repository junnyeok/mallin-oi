import { supabase } from './supabase-client.js';

const cache = new Map();
const metadataKey = type => `mallin_${type}_order_v1`;
const cacheKey = (userId, type) => `${userId}:${type}`;
export function normalizeOrder(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter(id =>
    typeof id === 'string' && /^[\w-]{1,100}$/.test(id)))];
}
function normalizeInventoryOrder(ids, type) {
  const order = normalizeOrder(ids);
  return type === 'bgm'
    ? order.filter(id => id !== 'mallin-oi-eggplant-01' && id !== 'bgm-eggplant-01')
    : order;
}
export function sortByItemOrder(items, ids, key = item => item.id) {
  const ranks = new Map(normalizeOrder(ids).map((id, index) => [id, index]));
  return [...items].sort((a, b) =>
    (ranks.get(key(a)) ?? Infinity) - (ranks.get(key(b)) ?? Infinity));
}
// Reordering a selected subset keeps unselected items in their existing slots.
export function mergeVisibleOrder(previous, visible) {
  const next = normalizeOrder(visible);
  const base = normalizeOrder([...normalizeOrder(previous), ...next]);
  const visibleIds = new Set(next);
  let index = 0;
  return base.map(id => visibleIds.has(id) ? next[index++] : id);
}
export function getItemOrder(userId, type) {
  return cache.get(cacheKey(userId, type)) || [];
}
export async function loadItemOrder(userId, type) {
  if (!userId) return [];
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || data?.user?.id !== userId) return getItemOrder(userId, type);
    const ids = normalizeInventoryOrder(data.user.user_metadata?.[metadataKey(type)], type);
    cache.set(cacheKey(userId, type), ids);
    return ids;
  } catch {
    return getItemOrder(userId, type);
  }
}
export async function saveItemOrder(userId, type, visibleIds) {
  if (!['bgm', 'emoticon'].includes(type)) throw new Error('잘못된 순서 종류');
  const { data: current, error: authError } = await supabase.auth.getUser();
  if (authError || !userId || current?.user?.id !== userId) throw new Error('로그인을 확인해줘.');
  const ids = normalizeInventoryOrder(
    mergeVisibleOrder(current.user.user_metadata?.[metadataKey(type)], visibleIds),
    type,
  );
  const { error } = await supabase.auth.updateUser({ data: { [metadataKey(type)]: ids } });
  if (error) throw error;
  cache.set(cacheKey(userId, type), ids);
  window.dispatchEvent(new CustomEvent('mallin:item-order-changed', { detail: { userId, type, ids } }));
  return ids;
}

let orderInteractionBusy = false;
let statusTimer;
const HOLD_DELAY_MS = 300;
const HOLD_TOLERANCE_PX = 10;

function announceOrder(message) {
  let status = document.querySelector('.item-order-status');
  if (!status) {
    status = document.createElement('div');
    status.className = 'item-order-status';
    status.setAttribute('role', 'status');
    document.body.append(status);
  }
  status.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => status.remove(), 4000);
}

// Preview a vertical list without moving the actual cards or changing playlist indices.
// Use the original layout slots, not the animated rows, for hit-testing.
function createVerticalPreview(parent, cards, card) {
  parent.classList.add('item-order-sliding');
  const scrollOffset = () => parent.scrollTop - parent.getBoundingClientRect().top;
  const offset = scrollOffset();
  const slots = cards.map(row => {
    const rect = row.getBoundingClientRect();
    return {
      top: rect.top + offset,
      bottom: rect.bottom + offset,
      middle: rect.top + rect.height / 2 + offset,
      height: rect.height,
    };
  });
  const from = cards.indexOf(card);
  const source = slots[from];
  const gap = slots.length > 1 ? Math.max(0, slots[1].top - slots[0].bottom) : 0;
  const span = source.height + gap;
  let destination = from;

  return {
    update(centerY) {
      const center = centerY + scrollOffset();
      const next = slots.findIndex(slot => center < slot.middle);
      const boundary = next < 0 ? slots.length : next;
      const to = boundary <= from ? boundary : boundary - 1;
      if (to !== destination) {
        cards.forEach((row, index) => {
          let shift = 0;
          if (index === from) {
            shift = to < from ? slots[to].top - source.top : slots[to].bottom - source.bottom;
          } else if (to < from && index >= to && index < from) {
            shift = span;
          } else if (to > from && index > from && index <= to) {
            shift = -span;
          }
          row.style.setProperty('--item-order-shift', `${shift}px`);
        });
        destination = to;
      }
      return destination === from ? null : cards[destination];
    },
    clear() {
      cards.forEach(row => row.style.removeProperty('--item-order-shift'));
      parent.classList.remove('item-order-sliding');
    },
  };
}

export function appendItemOrderButton(card, options) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item-order-button';
  button.dataset.listSwipeIgnore = '';
  button.textContent = '↔';
  card.dataset.orderItemId = options.itemId;
  const item = options.items.find(item => item.id === options.itemId);
  button.setAttribute('aria-label', `${item?.label || ''} 순서 변경`);
  button.setAttribute('aria-description', '길게 눌러 카드가 들리면 원하는 자리로 끌어 놓아줘. 키보드는 방향키로 이동할 수 있어.');
  button.title = '길게 눌러 끌어서 순서 변경';
  button.onclick = event => { event.preventDefault(); event.stopPropagation(); };
  button.oncontextmenu = event => event.preventDefault();
  const getCards = () => Array.from(card.parentElement?.children || []).filter(el => el.dataset.orderItemId);

  async function commit(targetId) {
    const cards = getCards();
    const ids = cards.map(el => el.dataset.orderItemId);
    const from = ids.indexOf(options.itemId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    orderInteractionBusy = true;
    const parent = card.parentElement;
    parent.setAttribute('aria-busy', 'true');
    announceOrder('순서를 저장하고 있어.');
    try {
      await saveItemOrder(options.userId, options.type, ids);
      await options.onSaved?.();
      announceOrder(`${item?.label || '품목'}을 ${to + 1}번째로 옮겼어.`);
      const replacement = Array.from(parent.children).find(el => el.dataset.orderItemId === options.itemId);
      replacement?.querySelector('.item-order-button')?.focus({ preventScroll: true });
    } catch {
      announceOrder('저장하지 못해서 기존 순서를 유지했어. 다시 시도해줘.');
    } finally {
      parent.removeAttribute('aria-busy');
      orderInteractionBusy = false;
    }
  }

  button.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (orderInteractionBusy) return;
    const cards = getCards();
    const index = cards.indexOf(card);
    const offset = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
    const target = cards[index + offset];
    if (target) void commit(target.dataset.orderItemId);
  };

  button.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || orderInteractionBusy) return;
    event.preventDefault();
    event.stopPropagation();
    orderInteractionBusy = true;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let x = startX;
    let y = startY;
    let hasMoved = false;
    let ghost = null;
    let target = null;
    let verticalPreview = null;
    let ghostCenterY = 0;
    let frame = 0;
    let finished = false;
    const cards = getCards();
    const parent = card.parentElement;
    const hiddenCards = cards.filter(el => el.classList.contains('inventory-item-hidden'));
    const inventorySection = parent.closest('.profile-character-inventory');
    const pager = inventorySection?.querySelector(':scope > .inventory-pagination');
    const pagerWasHidden = pager?.hidden;
    let scroller = parent;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    button.setPointerCapture(pointerId);

    function updateTarget() {
      if (verticalPreview) {
        target = verticalPreview.update(ghostCenterY + y - startY);
        return;
      }
      const hit = document.elementFromPoint(x, y)?.closest('[data-order-item-id]');
      const next = hit && hit !== card && hit.parentElement === parent ? hit : null;
      if (target === next) return;
      target?.classList.remove('item-order-drop-target');
      target = next;
      target?.classList.add('item-order-drop-target');
    }
    function tick() {
      if (finished || !ghost) return;
      if (!button.isConnected || (verticalPreview &&
          (parent.closest('[hidden]') || !parent.getBoundingClientRect().height))) {
        finish(false);
        return;
      }
      const rect = scroller?.getBoundingClientRect();
      const top = Math.max(0, rect?.top || 0);
      const bottom = Math.min(window.innerHeight, rect?.bottom || window.innerHeight);
      const step = y < top + 44 ? -8 : y > bottom - 44 ? 8 : 0;
      if (hasMoved && step) {
        if (scroller) scroller.scrollTop += step;
        else window.scrollBy(0, step);
        updateTarget();
      }
      frame = requestAnimationFrame(tick);
    }
    function begin() {
      if (finished) return;
      if (!button.isConnected || (options.slideRows && parent.closest('[hidden]'))) { finish(false); return; }
      if (options.slideRows) verticalPreview = createVerticalPreview(parent, cards, card);
      const rect = card.getBoundingClientRect();
      ghostCenterY = rect.top + rect.height / 2;
      ghost = card.cloneNode(true);
      ghost.removeAttribute('id');
      ghost.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      ghost.classList.add('item-order-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px`, left: `${rect.left}px`, top: `${rect.top}px` });
      document.body.append(ghost);
      card.classList.add('item-order-dragging');
      hiddenCards.forEach(el => el.classList.remove('inventory-item-hidden'));
      if (pager) pager.hidden = true;
      button.setAttribute('aria-pressed', 'true');
      moveGhost();
      frame = requestAnimationFrame(tick);
    }
    function moveGhost() {
      ghost.style.setProperty('--item-order-x', `${x - startX}px`);
      ghost.style.setProperty('--item-order-y', `${y - startY}px`);
    }
    const hold = setTimeout(begin, HOLD_DELAY_MS);
    function move(e) {
      if (e.pointerId !== pointerId) return;
      e.preventDefault();
      x = e.clientX;
      y = e.clientY;
      hasMoved ||= Math.hypot(x - startX, y - startY) > HOLD_TOLERANCE_PX;
      if (!ghost) {
        if (hasMoved) finish(false);
        return;
      }
      moveGhost();
      if (hasMoved) updateTarget();
    }
    function finish(save) {
      if (finished) return;
      finished = true;
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      const targetId = target?.dataset.orderItemId;
      ghost?.remove();
      target?.classList.remove('item-order-drop-target');
      card.classList.remove('item-order-dragging');
      if (ghost) {
        hiddenCards.forEach(el => el.classList.add('inventory-item-hidden'));
        if (pager) pager.hidden = pagerWasHidden;
      }
      button.removeAttribute('aria-pressed');
      button.removeEventListener('pointermove', move);
      button.removeEventListener('pointerup', up);
      button.removeEventListener('pointercancel', cancel);
      button.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      orderInteractionBusy = false;
      // Keep the destination visible while saving. The BGM order event renders
      // the new real order on success; on failure the preview slides back.
      if (save && targetId) {
        const pendingSave = commit(targetId);
        if (verticalPreview) void pendingSave.finally(() => verticalPreview.clear());
      } else {
        verticalPreview?.clear();
      }
    }
    function up(e) {
      if (e.pointerId !== pointerId) return;
      if (!ghost || !button.isConnected || (verticalPreview && parent.closest('[hidden]'))) { finish(false); return; }
      x = e.clientX;
      y = e.clientY;
      if (!hasMoved && Math.hypot(x - startX, y - startY) <= HOLD_TOLERANCE_PX) {
        finish(false);
        return;
      }
      if (verticalPreview) {
        const bounds = parent.getBoundingClientRect();
        if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) {
          finish(false);
          return;
        }
      }
      updateTarget();
      finish(true);
    }
    function cancel() { finish(false); }
    function escape(e) { if (e.key === 'Escape') { e.preventDefault(); finish(false); } }
    button.addEventListener('pointermove', move);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
  };
  card.append(button);
}
