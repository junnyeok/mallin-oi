// Picker controls are siblings of the editable content, never part of saved HTML.
export function getPickerGeometry({
  editorTop, editorBottom, caretTop, caretBottom, viewportTop = 0, viewportBottom,
}) {
  const top = viewportTop + 8;
  const bottom = viewportBottom - 8;
  const panelHeight = Math.max(0, Math.min(320, bottom - top));
  const anchor = Math.min(editorBottom, Math.max(editorTop, caretTop));
  const preferredTop = Math.max(anchor + 50, Math.min(editorBottom, caretBottom) + 8);
  // The open panel follows the caret until it reaches an edge of the visible viewport.
  const panelTop = Math.max(top, Math.min(preferredTop, bottom - panelHeight));
  return {
    buttonTop: caretTop,
    caretVisible: caretTop >= editorTop && caretTop < editorBottom,
    panelTop,
    panelHeight,
  };
}

export function rectsOverlap(a, b) {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left &&
    a.top < b.bottom && a.bottom > b.top;
}

export function attachWriteEmoticonAnchor({ editor, toggle, panel, getRange }) {
  const wrap = editor.parentElement;
  const events = new AbortController();
  let frame = 0;
  let disposed = false;
  const readCaretRect = () => {
    const range = getRange();
    if (range && editor.contains(range.endContainer)) {
      const caret = range.cloneRange();
      caret.collapse(false);
      const rect = caret.getClientRects()[0];
      if (rect?.height) return rect;
      // Empty paragraphs and the boundary immediately after an image have no caret rect.
      const node = caret.endContainer;
      if (node.nodeType === Node.TEXT_NODE && node.length) {
        const end = Math.min(node.length, Math.max(1, caret.endOffset));
        caret.setStart(node, end - 1);
        caret.setEnd(node, end);
        const rects = caret.getClientRects();
        if (rects.length) return rects[rects.length - 1];
      }
      if (node.nodeType === Node.ELEMENT_NODE && caret.endOffset > 0) {
        const previous = node.childNodes[caret.endOffset - 1];
        const probe = document.createRange();
        probe.selectNodeContents(previous);
        const rects = probe.getClientRects();
        if (rects.length) return rects[rects.length - 1];
        if (previous.nodeType === Node.ELEMENT_NODE) {
          const box = previous.getBoundingClientRect();
          return { top: box.bottom - 24, bottom: box.bottom };
        }
      }
      const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (element && element !== editor) {
        const box = element.getBoundingClientRect();
        const height = parseFloat(getComputedStyle(element).lineHeight) || 24;
        return { top: box.top, bottom: box.top + height };
      }
    }
    const box = editor.getBoundingClientRect();
    const top = box.top + parseFloat(getComputedStyle(editor).paddingTop) - editor.scrollTop;
    return { top, bottom: top + 24 };
  };
  const caretRect = () => {
    const caret = readCaretRect();
    let bottom = caret.bottom;
    // Inline images can be taller than the text caret on the same line.
    for (const media of editor.querySelectorAll('img, video, iframe')) {
      const box = media.getBoundingClientRect();
      if (box.top < caret.bottom && box.bottom > caret.top) bottom = Math.max(bottom, box.bottom);
    }
    return { top: caret.top, bottom };
  };
  function update() {
    frame = 0;
    if (!editor.isConnected) { dispose(); return; }
    const box = editor.getBoundingClientRect();
    const origin = wrap.getBoundingClientRect().top;
    const caret = caretRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const layout = getPickerGeometry({
      editorTop: box.top,
      editorBottom: box.bottom,
      caretTop: caret.top,
      caretBottom: caret.bottom,
      viewportTop,
      viewportBottom,
    });
    toggle.style.visibility = layout.caretVisible ? '' : 'hidden';
    wrap.style.setProperty('--write-emoticon-top', `${layout.buttonTop - origin}px`);
    if (!panel.hidden) {
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const panelWidth = Math.max(0, Math.min(box.width - 20, viewportWidth - 16));
      const panelLeft = Math.max(viewportLeft + 8,
        Math.min(box.left + 10, viewportLeft + viewportWidth - 8 - panelWidth));
      panel.style.setProperty('--write-emoticon-panel-top', `${layout.panelTop}px`);
      panel.style.setProperty('--write-emoticon-panel-left', `${panelLeft}px`);
      panel.style.setProperty('--write-emoticon-panel-width', `${panelWidth}px`);
      panel.style.setProperty('--write-emoticon-panel-height', `${layout.panelHeight}px`);
    }
    const buttonRect = toggle.getBoundingClientRect();
    if (!layout.caretVisible || buttonRect.bottom <= viewportTop || buttonRect.top >= viewportBottom) {
      toggle.classList.remove('is-overlapping-text');
      return;
    }
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const textRange = document.createRange();
    let overlapping = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      textRange.selectNodeContents(node);
      if (Array.from(textRange.getClientRects()).some(rect => rectsOverlap(rect, buttonRect))) {
        overlapping = true;
        break;
      }
    }
    toggle.classList.toggle('is-overlapping-text', overlapping);
  }
  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(update);
  }
  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '이모티콘 닫기' : '이모티콘 열기');
    schedule();
  }
  function selectionChanged() {
    const selection = window.getSelection();
    if (selection?.rangeCount && editor.contains(selection.focusNode)) schedule();
  }
  document.addEventListener('selectionchange', selectionChanged, { signal: events.signal });
  for (const type of ['input', 'keyup', 'pointerup', 'focus', 'scroll']) {
    editor.addEventListener(type, schedule, { signal: events.signal });
  }
  editor.addEventListener('load', schedule, { signal: events.signal, capture: true });
  window.addEventListener('scroll', schedule, { signal: events.signal, passive: true });
  window.addEventListener('resize', schedule, { signal: events.signal });
  window.visualViewport?.addEventListener('resize', schedule, { signal: events.signal });
  window.visualViewport?.addEventListener('scroll', schedule, { signal: events.signal });
  const observer = new ResizeObserver(schedule);
  observer.observe(editor);
  function dispose() {
    disposed = true;
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
  }
  schedule();
  return { setOpen, schedule, dispose };
}
