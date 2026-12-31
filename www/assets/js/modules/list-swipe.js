const swipeLists = new WeakMap();
const excludedTargets = 'input, textarea, select, [contenteditable], video, audio, [data-list-swipe-ignore]';
const transformFor = (x) => `translate3d(${x}px, 0, 0)`;

function createListSwipe(list) {
  const doc = list.ownerDocument;
  const win = doc.defaultView;
  const viewport = doc.createElement('div');
  const track = doc.createElement('div');
  viewport.className = 'list-swipe';
  track.className = 'list-swipe__track';
  list.before(viewport);
  viewport.append(track);
  track.append(list);

  function createPreview(direction) {
    const preview = list.cloneNode(false);
    for (const attribute of ['id', 'aria-live', 'aria-labelledby', 'aria-busy']) {
      preview.removeAttribute(attribute);
    }
    preview.classList.add('list-swipe__preview', `list-swipe__preview--${direction}`);
    preview.setAttribute('aria-hidden', 'true');
    preview.inert = true;
    preview.hidden = true;
    track.append(preview);
    return preview;
  }

  const previews = { '-1': createPreview('prev'), 1: createPreview('next') };
  const controller = new AbortController();
  const { signal } = controller;
  let options;
  let gesture;
  let offset = 0;
  let animation;
  let navigation;
  let suppressClickUntil = 0;

  function reset() {
    gesture = null;
    navigation = null;
    animation?.cancel();
    animation = null;
    offset = 0;
    track.style.removeProperty('transform');
    viewport.classList.remove('is-swiping');
    for (const preview of Object.values(previews)) {
      preview.hidden = true;
      preview.replaceChildren();
    }
  }

  function pageInDirection(direction) {
    const target = options.page + direction;
    return target >= 1 && target <= options.totalPages ? target : null;
  }

  function showPreview(direction, page) {
    const preview = previews[direction];
    if (!preview.hidden) return;
    options.renderPreview?.(page, preview);
    if (!preview.hasChildNodes()) {
      const placeholder = doc.createElement(preview.matches('ul, ol') ? 'li' : 'div');
      placeholder.className = 'list-swipe__placeholder';
      placeholder.textContent = '불러오는 중이야';
      preview.append(placeholder);
    }
    for (const element of preview.querySelectorAll('[id]')) {
      element.removeAttribute('id');
    }
    for (const img of preview.querySelectorAll('img[loading="lazy"]')) {
      img.loading = 'eager';
    }
    preview.hidden = false;
  }

  function settle(direction) {
    const page = direction ? pageInDirection(direction) : null;
    const destination = page ? -direction * viewport.clientWidth : 0;
    const finish = () => {
      if (!page || options.disabled || !list.isConnected) {
        reset();
        return;
      }

      track.style.transform = transformFor(destination);
      animation?.cancel();
      animation = null;
      const currentNavigation = {};
      navigation = currentNavigation;
      const complete = () => {
        if (navigation === currentNavigation) reset();
      };
      try {
        const result = options.onPageChange(page);
        if (result?.then) Promise.resolve(result).then(complete, complete);
        else complete();
      } catch (error) {
        complete();
        console.error('[list-swipe] page change failed:', error);
      }
    };

    if (offset === destination || typeof track.animate !== 'function' ||
      win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }

    const transition = track.animate(
      [{ transform: transformFor(offset) }, { transform: transformFor(destination) }],
      { duration: 230, easing: 'cubic-bezier(.22, .7, .26, 1)', fill: 'forwards' },
    );
    animation = transition;
    transition.finished.then(() => {
      if (animation === transition) finish();
    }, () => {});
  }

  function cancelGesture() {
    if (gesture?.axis === 'x') {
      suppressClickUntil = win.performance.now() + 500;
      settle(0);
    }
    gesture = null;
  }

  viewport.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) {
      cancelGesture();
      return;
    }
    if (options.disabled || options.totalPages <= 1 || animation || navigation ||
      event.target?.closest?.(excludedTargets)) return;

    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null };
    suppressClickUntil = 0;
  }, { passive: true, signal });

  viewport.addEventListener('touchmove', (event) => {
    if (event.touches.length !== 1) {
      cancelGesture();
      return;
    }
    const touch = event.touches[0];
    if (!gesture || touch.identifier !== gesture.id) return;

    const deltaX = touch.clientX - gesture.x;
    const absX = Math.abs(deltaX);
    if (!gesture.axis) {
      const absY = Math.abs(touch.clientY - gesture.y);
      if (Math.max(absX, absY) < 5 && event.cancelable) return;
      gesture.axis = event.cancelable && absX > absY ? 'x' : 'y';
    }
    if (gesture.axis !== 'x') return;

    viewport.classList.add('is-swiping');
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    const direction = deltaX < 0 ? 1 : -1;
    const page = pageInDirection(direction);
    if (page && absX) showPreview(direction, page);
    const distance = page ? Math.min(absX, viewport.clientWidth) : Math.min(absX * 0.25, 44);
    offset = Math.sign(deltaX) * distance;
    track.style.transform = transformFor(offset);
  }, { passive: false, signal });

  viewport.addEventListener('touchend', (event) => {
    const touch = Array.from(event.changedTouches).find(({ identifier }) => identifier === gesture?.id);
    if (!touch) return;
    const { axis, x } = gesture;
    gesture = null;
    if (axis !== 'x') return;

    suppressClickUntil = win.performance.now() + 500;
    const deltaX = touch.clientX - x;
    const threshold = Math.max(40, Math.min(72, viewport.clientWidth * 0.12));
    settle(Math.abs(deltaX) >= threshold ? (deltaX < 0 ? 1 : -1) : 0);
  }, { passive: true, signal });

  viewport.addEventListener('touchcancel', cancelGesture, { passive: true, signal });
  viewport.addEventListener('click', (event) => {
    if (event.detail === 0 || (!animation && !navigation && win.performance.now() >= suppressClickUntil)) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });

  win.addEventListener('mallin:before-pjax-swap', () => {
    reset();
    controller.abort();
    viewport.before(list);
    viewport.remove();
    swipeLists.delete(list);
  }, { once: true, signal });

  return (updated) => {
    if (options && (options.page !== updated.page ||
      updated.totalPages <= 1 || (updated.disabled && !navigation))) reset();
    options = updated;
  };
}

export function syncListSwipe(list, { disabled = false, ...options }) {
  const existing = swipeLists.get(list);
  if (existing) {
    existing({ disabled, ...options });
  } else if (options.totalPages > 1) {
    const update = createListSwipe(list);
    swipeLists.set(list, update);
    update({ disabled, ...options });
  }
}
