const COMMENTS_HASH = '#comments';
const COMMENT_HASH_PATTERN = /^#comment-(\d+)$/;

function isCommentsHash(hash) {
  return ['#comments', '#postCommentsSection', '#postCommentsTitle', '#commentList'].includes(hash)
    || COMMENT_HASH_PATTERN.test(hash);
}

export function getPostCommentTargetId(url = new URL(window.location.href)) {
  const value = url.searchParams.get('comment') || url.hash.match(COMMENT_HASH_PATTERN)?.[1];
  const commentId = Number(value);
  return Number.isSafeInteger(commentId) && commentId > 0 ? commentId : null;
}

function hasCommentDestination(url = new URL(window.location.href)) {
  return getPostCommentTargetId(url) !== null || isCommentsHash(url.hash);
}

function replaceLocation(url) {
  window.history.replaceState(window.history.state, '', url);
}

export function syncPostCommentCounts(count, isLocked = false) {
  const value = isLocked ? '비공개' : String(Number(count || 0));
  for (const id of ['postCommentMeta', 'postCommentActionCount']) {
    const badge = document.getElementById(id);
    if (badge) badge.textContent = value;
  }
}

export function updatePostCommentViewport(dialog) {
  const viewport = window.visualViewport;
  if (!viewport || !dialog?.open) return;

  const bottomOffset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
  dialog.style.setProperty('--post-comments-viewport-height', `${viewport.height}px`);
  dialog.style.setProperty('--post-comments-bottom-offset', `${bottomOffset}px`);
}

export function initPostCommentSheet({ onTarget, composerDialog, onBeforeClose } = {}) {
  const sheet = document.getElementById('postCommentsSection');
  const triggers = ['postCommentsLink', 'postCommentsActionBtn']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const closeBtn = document.getElementById('postCommentsCloseBtn');
  const title = document.getElementById('postCommentsTitle');
  const header = sheet?.querySelector('.post-comments__head');
  if (!sheet || !triggers.length || !closeBtn || !title || !header) return;

  const listeners = new AbortController();
  const { signal } = listeners;
  const viewport = window.visualViewport;
  const root = document.documentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let previousHash = '';
  let openingTrigger = null;
  let closing = false;
  let closeTimer = null;
  let returnTimer = null;
  let openingTimer = null;
  let backdropPointerDown = false;
  let drag = null;

  function syncViewport() {
    updatePostCommentViewport(sheet);
    updatePostCommentViewport(composerDialog);
  }

  function markOpenAddress() {
    const url = new URL(window.location.href);
    previousHash = isCommentsHash(url.hash) ? '' : url.hash;
    if (hasCommentDestination(url)) return;

    url.hash = COMMENTS_HASH;
    replaceLocation(url);
  }

  function clearOpenAddress() {
    const url = new URL(window.location.href);
    if (!hasCommentDestination(url)) return;

    if (isCommentsHash(url.hash)) url.hash = previousHash;
    url.searchParams.delete('comment');
    replaceLocation(url);
  }

  function setExpanded(expanded) {
    for (const trigger of triggers) {
      trigger.setAttribute('aria-expanded', String(expanded));
    }
  }

  function open(trigger = triggers[0]) {
    if (sheet.open) return;

    openingTrigger = trigger;
    markOpenAddress();
    root.classList.add('post-comments-modal-open');
    if (!reducedMotion.matches) {
      sheet.classList.add('is-opening');
      openingTimer = window.setTimeout(finishOpening, 280);
    }
    sheet.showModal();
    syncViewport();
    setExpanded(true);
    title.focus({ preventScroll: true });
  }

  function finishOpening() {
    window.clearTimeout(openingTimer);
    openingTimer = null;
    sheet.classList.remove('is-opening');
  }

  function clearDragPosition() {
    sheet.style.removeProperty('--post-comments-drag-transform');
    sheet.style.removeProperty('--post-comments-backdrop-opacity');
  }

  function releaseDrag() {
    const pointerId = drag?.pointerId;
    drag = null;
    if (pointerId !== undefined && header.hasPointerCapture(pointerId)) {
      header.releasePointerCapture(pointerId);
    }
  }

  function finishReturn() {
    window.clearTimeout(returnTimer);
    returnTimer = null;
    sheet.classList.remove('is-returning');
    clearDragPosition();
  }

  function finishClose({ restoreFocus = true, clearAddress = true } = {}) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
    closing = false;
    releaseDrag();
    finishOpening();
    finishReturn();
    sheet.classList.remove('is-closing');
    onBeforeClose?.();
    if (sheet.open) sheet.close();
    root.classList.remove('post-comments-modal-open');
    sheet.style.removeProperty('--post-comments-viewport-height');
    sheet.style.removeProperty('--post-comments-bottom-offset');
    setExpanded(false);

    if (clearAddress) clearOpenAddress();
    if (restoreFocus && openingTrigger?.isConnected) openingTrigger.focus({ preventScroll: true });
    openingTrigger = null;
  }

  function close() {
    if (!sheet.open || closing) return;

    releaseDrag();
    if (reducedMotion.matches) {
      finishClose();
      return;
    }

    closing = true;
    finishOpening();
    window.clearTimeout(returnTimer);
    returnTimer = null;
    sheet.classList.remove('is-returning');
    sheet.classList.add('is-closing');
    closeTimer = window.setTimeout(finishClose, 280);
  }

  function startDrag(event) {
    if (!sheet.open || closing || drag
      || sheet.classList.contains('is-opening') || sheet.classList.contains('is-returning')
      || !event.isPrimary || event.button !== 0
      || event.target.closest('button, a, input, textarea, select, [contenteditable]')) {
      return;
    }

    event.preventDefault();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: event.timeStamp,
      height: sheet.offsetHeight,
      offset: 0,
      active: false,
      rejected: false,
    };
    header.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (!drag || drag.pointerId !== event.pointerId || drag.rejected) return;

    const horizontal = event.clientX - drag.startX;
    const vertical = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.max(Math.abs(horizontal), Math.abs(vertical)) < 8) return;
      if (vertical <= 0 || vertical < Math.abs(horizontal)) {
        drag.rejected = true;
        return;
      }
      drag.active = true;
    }

    drag.offset = Math.max(0, Math.min(vertical, drag.height));
    sheet.style.setProperty('--post-comments-drag-transform', `translateY(${drag.offset}px)`);
    sheet.style.setProperty('--post-comments-backdrop-opacity', String(1 - drag.offset / drag.height));
  }

  function endDrag(event, cancelled = false) {
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (!cancelled) moveDrag(event);
    const { active, offset, height, startTime } = drag;
    releaseDrag();
    if (!active) return;

    const distanceThreshold = Math.min(140, Math.max(70, height * 0.2));
    const speed = offset / Math.max(1, event.timeStamp - startTime);
    const deliberateSwipe = offset >= distanceThreshold || (offset >= 54 && speed >= 0.65);
    if (!cancelled && deliberateSwipe) {
      close();
      return;
    }

    if (reducedMotion.matches || offset <= 0) {
      clearDragPosition();
      return;
    }

    sheet.classList.add('is-returning');
    clearDragPosition();
    returnTimer = window.setTimeout(finishReturn, 220);
  }

  function isBackdropEvent(event) {
    if (event.target !== sheet) return false;
    const rect = sheet.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  }

  for (const trigger of triggers) {
    trigger.addEventListener('click', () => open(trigger), { signal });
  }
  closeBtn.addEventListener('click', close, { signal });
  sheet.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  }, { signal });
  sheet.addEventListener('pointerdown', (event) => {
    backdropPointerDown = isBackdropEvent(event);
  }, { signal });
  sheet.addEventListener('click', (event) => {
    if (backdropPointerDown && isBackdropEvent(event)) close();
    backdropPointerDown = false;
  }, { signal });
  header.addEventListener('pointerdown', startDrag, { signal });
  header.addEventListener('pointermove', moveDrag, { signal });
  header.addEventListener('pointerup', endDrag, { signal });
  header.addEventListener('pointercancel', (event) => endDrag(event, true), { signal });
  header.addEventListener('lostpointercapture', (event) => endDrag(event, true), { signal });
  sheet.addEventListener('animationend', (event) => {
    if (event.target === sheet && event.animationName === 'post-comments-slide-in') finishOpening();
  }, { signal });
  sheet.addEventListener('transitionend', (event) => {
    if (event.target !== sheet || event.propertyName !== 'transform') return;
    if (closing) finishClose();
    else if (sheet.classList.contains('is-returning')) finishReturn();
  }, { signal });

  viewport?.addEventListener('resize', syncViewport, { signal });
  viewport?.addEventListener('scroll', syncViewport, { signal });

  function openFromAddress() {
    if (!hasCommentDestination()) return;
    open();
    onTarget?.();
  }

  window.addEventListener('hashchange', openFromAddress, { signal });
  window.addEventListener('mallin:before-pjax-swap', () => {
    listeners.abort();
    finishClose({ restoreFocus: false, clearAddress: false });
  }, { once: true, signal });

  openFromAddress();
}
