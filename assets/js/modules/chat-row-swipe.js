export function bindChatRowSwipe(list, { signal }) {
  let openRow = null;
  let gesture = null;
  let dragged = false;

  function reveal(row) {
    if (openRow === row) return;
    if (openRow) {
      openRow.classList.remove('is-open');
      openRow.querySelector('.ct-row-leave').inert = true;
    }
    openRow = row;
    if (!row) return;
    row.classList.add('is-open');
    row.querySelector('.ct-row-leave').inert = false;
  }

  list.ownerDocument.addEventListener('pointerdown', (event) => {
    dragged = false;
    if (openRow && !openRow.contains(event.target)) reveal(null);
  }, { capture: true, signal });

  list.addEventListener('pointerdown', (event) => {
    const button = event.target.closest('.ct-row');
    if (!button || gesture || !event.isPrimary || event.button !== 0) return;
    const row = button.closest('.ct-row-entry');
    const width = row.querySelector('.ct-row-leave').offsetWidth;
    gesture = {
      id: event.pointerId,
      button,
      row,
      x: event.clientX,
      y: event.clientY,
      offset: openRow === row ? -width : 0,
      width,
      moving: false,
    };
  }, { signal });

  list.addEventListener('pointermove', (event) => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
      if (Math.abs(dy) >= Math.abs(dx) || (!gesture.offset && dx > 0)) {
        gesture = null;
        return;
      }
      gesture.moving = true;
      gesture.row.classList.add('is-dragging');
      gesture.button.setPointerCapture(event.pointerId);
    }
    const offset = Math.max(-gesture.width, Math.min(0, gesture.offset + dx));
    gesture.button.style.transform = `translateX(${offset}px)`;
  }, { signal });

  function settle(event) {
    if (gesture?.id !== event.pointerId) return;
    if (event.type === 'lostpointercapture' && event.target !== gesture.button) return;
    const { moving, button, row, offset, width, x } = gesture;
    gesture = null;
    if (!moving) return;
    dragged = true;
    row.classList.remove('is-dragging');
    if (event.type === 'pointerup') {
      const dx = event.clientX - x;
      const threshold = width / 3;
      if (dx <= -threshold) reveal(row);
      else if (dx >= threshold) reveal(null);
    }
    button.style.removeProperty('transform');
  }

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    list.ownerDocument.addEventListener(type, settle, { signal });
  }
  list.addEventListener('dragstart', (event) => event.preventDefault(), { signal });
  list.addEventListener('click', (event) => {
    if (dragged && event.detail) {
      dragged = false;
      event.stopPropagation();
    } else if (openRow?.contains(event.target.closest('.ct-row'))) {
      event.stopPropagation();
      reveal(null);
    }
  }, { capture: true, signal });

  list.addEventListener('keydown', (event) => {
    const row = event.target.closest('.ct-row-entry');
    if (!row) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      reveal(row);
      row.querySelector('.ct-row-leave').focus({ preventScroll: true });
    } else if (openRow === row && (event.key === 'ArrowRight' || event.key === 'Escape')) {
      event.preventDefault();
      reveal(null);
      row.querySelector('.ct-row').focus({ preventScroll: true });
    }
  }, { signal });

  return {
    close: () => reveal(null),
    restore() {
      gesture = null;
      if (!openRow) return;
      const id = openRow.querySelector('.ct-row').dataset.room;
      reveal(list.querySelector(`[data-room="${CSS.escape(id)}"]`)?.closest('.ct-row-entry') || null);
    },
  };
}
