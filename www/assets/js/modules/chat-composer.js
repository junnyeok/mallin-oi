import { createInlineEmoticonByCode } from './emoticons.js';
import {
  bindInlineEmoticonDeletion,
  placeCaretAfterEmoticon,
  stripEmoticonCaretMarkers,
} from './editor-emoticon.js?v=20261227-05';

export const CHAT_MESSAGE_LIMIT = 2000;
const messageToken = (code) => `[emo:${code}]`;

// Browsers put line breaks in divs or BRs. A final BR holds the caret on its
// line and doesn't add a newline of its own.
function readContent(root) {
  let last = root.lastChild;
  while (last?.nodeType === Node.TEXT_NODE && !stripEmoticonCaretMarkers(last.data)) {
    last = last.previousSibling;
  }
  let text = '';
  let afterBlock = false;
  for (const node of root.childNodes) {
    const block = node.nodeName === 'DIV' || node.nodeName === 'P';
    let part;
    if (node.nodeType === Node.TEXT_NODE) part = stripEmoticonCaretMarkers(node.data);
    else if (node.nodeName === 'BR') part = node === last ? '' : '\n';
    else if (node.nodeName === 'IMG') {
      const code = node.dataset.emoticonCode;
      part = /^[a-z0-9-]+$/.test(code || '') ? messageToken(code) : '';
    } else part = readContent(node);

    if (!part && !block) continue;
    if (afterBlock || (block && text && !text.endsWith('\n'))) text += '\n';
    text += part;
    afterBlock = block;
  }
  return text;
}

export function bindChatComposer(editor, { signal, onChange, onSend, onLimit }) {
  const doc = editor.ownerDocument;
  let savedRange;
  let restoreEmoticonCaret = false;
  let composing = false;
  const getText = () => readContent(editor);
  function selectedRange() {
    const selection = doc.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return editor.contains(range.commonAncestorContainer) ? range : null;
  }

  function setText(text) {
    savedRange = null;
    restoreEmoticonCaret = false;
    const draft = doc.createDocumentFragment();
    let offset = 0;
    for (const match of text.matchAll(/\[emo:([a-z0-9-]+)\]/gi)) {
      const image = createInlineEmoticonByCode(match[1]);
      if (!image) continue;
      draft.append(text.slice(offset, match.index), image, '\uFEFF');
      offset = match.index + match[0].length;
    }
    draft.append(text.slice(offset));
    editor.replaceChildren(draft);
    editor.toggleAttribute('data-empty', !text);
  }

  function update() {
    const text = getText();
    editor.toggleAttribute('data-empty', !text);
    onChange(text);
  }

  function fits(range, inserted) {
    const removed = range ? readContent(range.cloneContents()).length : 0;
    if (getText().length - removed + inserted.length <= CHAT_MESSAGE_LIMIT) return true;
    onLimit();
    return false;
  }

  function insertEmoticon(code) {
    const image = createInlineEmoticonByCode(code);
    if (!image) return false;
    const editing = doc.activeElement === editor;
    const range = ((editing && selectedRange()) || savedRange)?.cloneRange() ?? doc.createRange();
    if (!editor.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    if (!fits(range, messageToken(code))) return false;
    range.deleteContents();
    range.insertNode(image);
    // Setting the live selection can focus the editor in WebKit.
    savedRange = placeCaretAfterEmoticon(image, { select: editing }).cloneRange();
    restoreEmoticonCaret = !editing;
    update();
    return true;
  }

  editor.addEventListener('focus', () => {
    if (!restoreEmoticonCaret) return;
    restoreEmoticonCaret = false;
    const selection = doc.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(savedRange);
  }, { signal });
  doc.addEventListener(
    'selectionchange',
    () => {
      if (doc.activeElement !== editor) return;
      const range = selectedRange();
      if (range) savedRange = range.cloneRange();
    },
    { signal },
  );
  editor.addEventListener(
    'compositionstart',
    () => {
      composing = true;
    },
    { signal },
  );
  editor.addEventListener(
    'compositionend',
    () => {
      composing = false;
    },
    { signal },
  );
  editor.addEventListener('input', update, { signal });
  editor.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.shiftKey) return onSend();
      if (fits(selectedRange(), '\n')) doc.execCommand('insertText', false, '\n');
    },
    { signal },
  );
  editor.addEventListener(
    'beforeinput',
    (event) => {
      if (!event.cancelable || composing || event.isComposing) return;
      if (event.inputType === 'insertParagraph') {
        event.preventDefault();
        onSend();
        return;
      }
      if (event.inputType !== 'insertText' || !event.data) return;
      if (!fits(selectedRange(), event.data)) event.preventDefault();
    },
    { signal },
  );
  editor.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData('text/plain') || '';
      if (text && fits(selectedRange(), text)) doc.execCommand('insertText', false, text);
    },
    { signal },
  );
  editor.addEventListener('drop', (event) => event.preventDefault(), { signal });
  bindInlineEmoticonDeletion(editor);
  return { getText, setText, insertEmoticon };
}
