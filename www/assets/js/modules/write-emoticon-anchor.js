// Picker controls are siblings of the editable content, never part of saved HTML.
const EDITOR_INSET = 8;
const PICKER_GAP = 6;
const MAX_PANEL_HEIGHT = 320;

export function getPickerGeometry({
  editorTop, editorBottom, caretTop, buttonHeight = 44,
}) {
  const caretVisible = caretTop >= editorTop && caretTop < editorBottom;
  const buttonTop = caretVisible
    ? Math.min(caretTop, Math.max(editorTop, editorBottom - buttonHeight - EDITOR_INSET))
    : caretTop;
  // Keep the picker attached to its button even if the keyboard or page scroll
  // hides part of the editor. Only the editor's edges limit the panel.
  const panelTop = buttonTop + buttonHeight + PICKER_GAP;
  const panelHeight = Math.max(0, Math.min(MAX_PANEL_HEIGHT, editorBottom - EDITOR_INSET - panelTop));
  const panelClipTop = Math.max(0, editorTop + EDITOR_INSET - panelTop);
  return {
    buttonTop,
    caretVisible,
    panelTop,
    panelHeight,
    panelClipTop,
    panelVisible: panelHeight >= 24 && panelClipTop < panelHeight,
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
  let extraEditorHeight = 0;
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
  function update() {
    frame = 0;
    if (!editor.isConnected) { dispose(); return; }
    let box = editor.getBoundingClientRect();
    let caret = readCaretRect();
    const buttonHeight = toggle.offsetHeight;
    // Make room below the cursor without scrolling the editor or moving the
    // picker above its button. Keep the extra height until the picker closes.
    if (!panel.hidden && caret.top >= box.top && caret.top < box.bottom) {
      const neededHeight = Math.ceil(caret.top - box.top + buttonHeight +
        PICKER_GAP + MAX_PANEL_HEIGHT + EDITOR_INSET);
      if (neededHeight > box.height) {
        const scrollTop = editor.scrollTop;
        // Preserve the editor's scroll range so increasing its height does
        // not cause the browser to move a previously scrolled caret.
        extraEditorHeight += neededHeight - box.height;
        editor.style.setProperty('--write-emoticon-editor-extra-height', `${extraEditorHeight}px`);
        editor.style.setProperty('--write-emoticon-editor-min-height', `${neededHeight}px`);
        editor.classList.add('has-open-emoticon-picker');
        box = editor.getBoundingClientRect();
        if (editor.scrollTop !== scrollTop) editor.scrollTop = scrollTop;
        caret = readCaretRect();
      }
    }
    const wrapBox = wrap.getBoundingClientRect();
    const originTop = wrapBox.top + wrap.clientTop;
    const originLeft = wrapBox.left + wrap.clientLeft;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const layout = getPickerGeometry({
      editorTop: box.top,
      editorBottom: box.bottom,
      caretTop: caret.top,
      buttonHeight,
    });
    toggle.style.visibility = layout.caretVisible ? '' : 'hidden';
    wrap.style.setProperty('--write-emoticon-top', `${layout.buttonTop - originTop}px`);
    if (!panel.hidden) {
      const panelLeft = box.left + 10;
      const panelWidth = Math.max(0, box.width - 20);
      panel.style.setProperty('--write-emoticon-panel-top', `${layout.panelTop - originTop}px`);
      panel.style.setProperty('--write-emoticon-panel-left', `${panelLeft - originLeft}px`);
      panel.style.setProperty('--write-emoticon-panel-width', `${panelWidth}px`);
      panel.style.setProperty('--write-emoticon-panel-height', `${layout.panelHeight}px`);
      panel.style.setProperty('--write-emoticon-panel-clip-top', `${layout.panelClipTop}px`);
      panel.style.visibility = layout.panelVisible && panelWidth >= 140 ? '' : 'hidden';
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
  function clearEditorExpansion() {
    extraEditorHeight = 0;
    editor.classList.remove('has-open-emoticon-picker');
    editor.style.removeProperty('--write-emoticon-editor-extra-height');
    editor.style.removeProperty('--write-emoticon-editor-min-height');
  }
  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '이모티콘 닫기' : '이모티콘 열기');
    if (open) {
      cancelAnimationFrame(frame);
      update();
    } else {
      clearEditorExpansion();
      schedule();
    }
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
    clearEditorExpansion();
  }
  schedule();
  return { setOpen, schedule, dispose };
}
