import { prepareClip, uploadMedia, mediaProgress, readMedia } from './community-media.js';
import { initEmoticonSettingsNavigation } from './emoticon-inventory-return.js';
import { supabase } from './supabase-client.js';
import { loadEditablePostById } from './posts-repo.js';
import {
  loadOwnedEmoticons,
  renderOwnedEmoticonPicker,
  createInlineEmoticonNode,
  showAuthoringEmoticonPicker,
  selectLazyEmoticonPickerPack,
} from './emoticons.js?v=20261231-09';
import { bindInlineEmoticonDeletion, placeCaretAfterEmoticon, stripEmoticonCaretMarkers } from './editor-emoticon.js';
import { playPickleBurst } from './pickle-burst.js';
import { captureVideoPoster, isVideoPosterDataUrl } from './video-upload-poster.js';
import { bindWriteMediaLifecycle, cloneWriteEditorContent, getWriteEditorHtml } from './write-media-lifecycle.js';
import { withCurrentEmoticonVersion } from './site-version.js';

const STORAGE_BUCKET = 'post-assets';
const R2_VIDEO_EXTENSION_TYPES = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
};
const R2_VIDEO_OBJECT = `[a-f0-9-]{36}/[a-f0-9-]{36}\\.(?:${Object.keys(R2_VIDEO_EXTENSION_TYPES).join('|')})`;
const R2_VIDEO_PATH = new RegExp(`^posts/${R2_VIDEO_OBJECT}$`, 'i');
const R2_VIDEO_LINK = new RegExp(`/post-video/${R2_VIDEO_OBJECT}\\b`, 'i');
const R2_PRIVATE_POST_MESSAGE =
  '공개 글에 첨부한 동영상은 비밀글에서 재생할 수 없어. 해당 동영상을 본문에서 지우고 원본 파일을 다시 첨부해줘.';

const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const VIDEO_MAX_BYTES = 1024 ** 3;
const FILE_MAX_BYTES = 50 * 1024 * 1024;

let attachmentState = [];
let removedStoragePaths = new Set();
let savedSelectionRange = null;
let activeEmbedId = '';
let isEditorComposing = false;
let editorCompositionSequence = 0;

const WRITE_LEAVE_MESSAGE = '글이 삭제됩니다. 이동하시겠습니까?';
const WRITE_HISTORY_GUARD_KEY = '__mallinWriteGuard';

function createWriteLeaveGuard(form) {
  window.__mallinDisposeWriteLeaveGuard?.();

  let baseline = '';
  let dirty = false;
  let navigationAllowed = false;
  // A reload/reinitialization may already be on our extra guard entry.
  let historyArmed = !!window.history.state?.[WRITE_HISTORY_GUARD_KEY];
  let baselineReady = false;
  let handlingGuardPop = false;
  let skipNextPop = false;

  const editor = $('#bodyEditor');
  const watchedSelectors = [
    '#title',
    '#tags',
    '#body',
    '#isPrivate',
    '#privatePassword',
    '#pinned',
    '#writeImage',
    '#writeVideo',
    '#writeFile',
    '#writeVideoLink',
  ];

  const getSnapshot = () =>
    JSON.stringify({
      fields: watchedSelectors.map((selector) => {
        const element = $(selector);
        if (!element) return null;
        if (element.type === 'checkbox') return element.checked;
        if (element.type === 'file') {
          return Array.from(element.files || [], (file) => [
            file.name,
            file.size,
            file.lastModified,
          ]);
        }
        return element.value;
      }),
      editor: getWriteEditorHtml(editor),
      attachments: attachmentState.map((item) => [
        item.id,
        item.type,
        item.fileName,
        item.url,
        item.path,
      ]),
      removedStoragePaths: [...removedStoragePaths].sort(),
    });

  const armHistoryGuard = () => {
    if (historyArmed || navigationAllowed) return;
    historyArmed = true;
    window.history.pushState(
      { ...(window.history.state || {}), [WRITE_HISTORY_GUARD_KEY]: true },
      '',
      window.location.href,
    );
  };

  const refreshDirty = () => {
    // Loading an existing post and normalizing an empty editor are not edits.
    if (!baselineReady) return false;
    dirty = getSnapshot() !== baseline;
    if (dirty) armHistoryGuard();
    return dirty;
  };

  const confirmLeave = () =>
    !refreshDirty() || window.confirm(WRITE_LEAVE_MESSAGE);

  const permitNavigation = () => {
    navigationAllowed = true;
    dirty = false;
  };

  const onBeforeUnload = (event) => {
    if (navigationAllowed || !refreshDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  };

  const onDocumentClick = (event) => {
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || navigationAllowed || event.defaultPrevented) return;
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) return;
    if (
      anchor.hasAttribute('download') ||
      anchor.getAttribute('target') === '_blank'
    ) return;

    const href = anchor.getAttribute('href') || '';
    if (
      !href ||
      href.startsWith('#') ||
      /^(?:javascript:|mailto:|tel:)/i.test(href)
    ) return;

    const nextUrl = new URL(href, window.location.href);
    const currentUrl = new URL(window.location.href);
    if (
      nextUrl.pathname === currentUrl.pathname &&
      nextUrl.search === currentUrl.search &&
      nextUrl.hash !== currentUrl.hash
    ) return;

    if (!confirmLeave()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    permitNavigation();
  };

  const onBeforePjaxNavigate = (event) => {
    if (navigationAllowed) return;
    if (!confirmLeave()) {
      event.preventDefault();
      return;
    }
    permitNavigation();
  };

  const onPopState = (event) => {
    if (skipNextPop) {
      skipNextPop = false;
      event.stopImmediatePropagation();
      return;
    }
    if (navigationAllowed || !historyArmed) return;

    event.stopImmediatePropagation();

    if (!refreshDirty()) {
      navigationAllowed = true;
      setTimeout(() => window.history.back(), 0);
      return;
    }

    if (handlingGuardPop) return;
    handlingGuardPop = true;

    if (window.confirm(WRITE_LEAVE_MESSAGE)) {
      permitNavigation();
      // Finish this popstate/confirm cycle before starting another traversal.
      setTimeout(() => window.history.back(), 0);
      return;
    }

    skipNextPop = true;
    setTimeout(() => window.history.forward(), 0);
    handlingGuardPop = false;
  };

  const onInput = () => refreshDirty();
  const observer = editor
    ? new MutationObserver(() => refreshDirty())
    : null;

  form.addEventListener('input', onInput);
  form.addEventListener('change', onInput);
  document.addEventListener('click', onDocumentClick, true);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('mallin:before-pjax-navigate', onBeforePjaxNavigate);
  window.addEventListener('popstate', onPopState, true);
  observer?.observe(editor, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  const resetBaseline = () => {
    baseline = getSnapshot();
    baselineReady = true;
    dirty = false;
    navigationAllowed = false;
  };

  const dispose = () => {
    observer?.disconnect();
    form.removeEventListener('input', onInput);
    form.removeEventListener('change', onInput);
    document.removeEventListener('click', onDocumentClick, true);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('mallin:before-pjax-navigate', onBeforePjaxNavigate);
    window.removeEventListener('popstate', onPopState, true);
    if (window.__mallinDisposeWriteLeaveGuard === dispose) {
      delete window.__mallinDisposeWriteLeaveGuard;
    }
  };

  window.__mallinDisposeWriteLeaveGuard = dispose;

  return { permitNavigation, resetBaseline };
}

function navigateWithPjax(url) {
  const href = String(url || '').trim();
  if (!href) return;

  const pjaxNavigate = window.__mallinNavigate;
  if (typeof pjaxNavigate === 'function') {
    pjaxNavigate(href).catch((error) => {
      console.warn('[write] PJAX navigation failed, fallback 사용:', error);
      window.location.href = href;
    });
    return;
  }

  const tempLink = document.createElement('a');
  tempLink.href = href;
  tempLink.style.display = 'none';
  document.body.appendChild(tempLink);
  tempLink.click();
  tempLink.remove();
}

function $(selector) {
  return document.querySelector(selector);
}

function createLocalId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
async function hasPostCreatePickleReward(userId, postId) {
  if (!userId || !postId) return false;

  const { data, error } = await supabase
    .from('pickle_ledger')
    .select('id, amount')
    .eq('user_id', userId)
    .eq('reason_code', 'post_create')
    .eq('source_post_id', postId)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('[write] reward check failed:', error);
    return false;
  }

  return !!data && Number(data.amount || 0) > 0;
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('`', '&#96;');
}

function parseTags(input) {
  const raw = String(input || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const clean = raw.map((tag) => tag.replace(/^#/, '').trim()).filter(Boolean);

  return [...new Set(clean)];
}

function saveRedirectHere() {
  try {
    sessionStorage.setItem(
      'redirectAfterLogin',
      `${window.location.pathname}${window.location.search}`,
    );
  } catch {}
}

function getNicknameFromUser(user) {
  return (
    user?.user_metadata?.nickname ||
    user?.user_metadata?.display_name ||
    (user?.email ? user.email.split('@')[0] : '익명')
  );
}

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();

  if (error) {
    console.error('[write] getUser failed:', error);
    return null;
  }

  return data.user || null;
}

function getReadableErrorMessage(error, fallback = '잠시 후 다시 시도해줘.') {
  if (!error) return fallback;

  const message =
    error.message ||
    error.error_description ||
    error.details ||
    error.hint ||
    (typeof error === 'string' ? error : '');

  return String(message || fallback).trim() || fallback;
}

function formatSaveErrorMessage(error) {
  const raw = getReadableErrorMessage(error, '');

  if (raw.includes('MALLINOI_COMMUNITY_CONTENT_RESTRICTED')) {
    return '커뮤니티 운영 기준을 확인하고 내용을 수정해 주세요.';
  }
  if (!raw) {
    return '저장 중 문제가 생겼어. 잠시 후 다시 시도해줘.';
  }

  if (/jwt|session|auth|token|login|로그인|인증/i.test(raw)) {
    return '로그인 시간이 만료된 것 같아. 다시 로그인한 뒤 저장해줘.';
  }

  if (/storage|upload|bucket|object|첨부|업로드/i.test(raw)) {
    return raw;
  }

  return `저장 중 문제가 생겼어. ${raw}`;
}

function redirectToLoginSoon(note) {
  saveRedirectHere();
  if (note) {
    note.textContent = '로그인이 필요해. 로그인 페이지로 이동할게.';
  }

  window.setTimeout(() => {
    navigateWithPjax('./login.html');
  }, 500);
}

function toBoolean(value) {
  if (value === true) return true;
  if (value === false) return false;

  const text = String(value ?? '')
    .trim()
    .toLowerCase();

  return text === 'true' || text === 't' || text === '1';
}

async function getMyRole() {
  const { data, error } = await supabase.rpc('get_my_role');

  if (error) {
    console.error('[write] get_my_role failed:', error);
    return { isAdmin: false };
  }

  const row = Array.isArray(data) ? data[0] : data;

  return {
    isAdmin: toBoolean(row?.is_admin),
  };
}

function getEditPostId() {
  const sp = new URLSearchParams(window.location.search);
  const id = Number(sp.get('edit') || 0);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function setWriteModeUi(isEdit) {
  const titleEl = document.querySelector('.write__title');
  const descEl = document.querySelector('.write__desc');
  const submitBtn = $('#writeSubmitBtn');
  const note = $('#writeNote');

  if (titleEl) {
    titleEl.textContent = isEdit ? '게시물 수정' : '새 글쓰기';
  }

  if (descEl) {
    descEl.textContent = isEdit
      ? '기존 게시물을 수정할 수 있어.'
      : '제목과 본문을 입력해서 새 게시물을 등록해줘.';
  }

  if (submitBtn) {
    submitBtn.textContent = isEdit ? '수정 완료' : '등록하기';
  }

  if (note) {
    note.textContent = isEdit
      ? '수정 모드야. 내용을 바꾼 뒤 저장해줘.'
      : '로그인한 사용자만 글을 등록할 수 있어.';
  }
}

function setPinnedUiVisible(isAdmin) {
  const row = $('#pinnedRow');
  if (!row) return;
  row.hidden = !isAdmin;
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (!Number.isFinite(value) || value <= 0) return '0B';

  const units = ['B', 'KB', 'MB', 'GB'];
  let unitIndex = 0;
  let current = value;

  while (current >= 1024 && unitIndex < units.length - 1) {
    current /= 1024;
    unitIndex += 1;
  }

  return `${current.toFixed(current >= 10 || unitIndex === 0 ? 0 : 1)}${units[unitIndex]}`;
}

function getAttachmentLabel(type) {
  if (type === 'image') return '이미지';
  if (type === 'video') return '동영상';
  if (type === 'video-link') return '동영상 링크';
  return '파일';
}

function getAttachmentLimitBytes(type) {
  if (type === 'image') return IMAGE_MAX_BYTES;
  if (type === 'video') return VIDEO_MAX_BYTES;
  return FILE_MAX_BYTES;
}

function getAttachmentLimitLabel(type) {
  return formatBytes(getAttachmentLimitBytes(type));
}

function isStoredAttachment(item) {
  return !!item?.path && !item.file;
}

function formatAttachmentLimitMessage(file, type) {
  const label = getAttachmentLabel(type);
  const name = file?.name || '이름 없는 파일';
  const size = formatBytes(file?.size || 0);
  const limit = getAttachmentLimitLabel(type);

  if (type === 'video') {
    return `${name} (${size}) - 동영상은 최대 10분, 원본 용량은 ${limit} 이하여야 해. 더 큰 파일은 외부 링크를 이용해줘.`;
  }

  if (type === 'file') {
    return `${name} (${size}) - 일반 파일은 ${limit} 이하만 직접 업로드할 수 있어. zip 압축이나 외부 링크를 활용해줘.`;
  }

  return `${name} (${size}) - ${label}는 ${limit} 이하만 직접 업로드할 수 있어.`;
}

function setAttachNotice(message = '', state = 'info') {
  const notice = $('#writeAttachNotice');
  if (!notice) return;

  notice.textContent = message;
  notice.classList.remove(
    'is-error',
    'is-warning',
    'is-success',
    'is-info',
  );

  if (message) {
    notice.classList.add(`is-${state || 'info'}`);
  }
}

function syncAttachNoticeToNote(message = '', state = 'info', note = null) {
  setAttachNotice(message, state);
  if (note && message) note.textContent = message;
}

const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm)(\?.*)?$/i;

function extractYoutubeId(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    if (host === 'youtu.be') {
      return parsed.pathname.split('/').filter(Boolean)[0] || '';
    }

    if (host.includes('youtube.com')) {
      if (parsed.pathname === '/watch') {
        return parsed.searchParams.get('v') || '';
      }

      if (parsed.pathname.startsWith('/shorts/')) {
        return parsed.pathname.split('/')[2] || '';
      }

      if (parsed.pathname.startsWith('/embed/')) {
        return parsed.pathname.split('/')[2] || '';
      }
    }

    return '';
  } catch {
    return '';
  }
}

function parseVideoLink(rawInput = '') {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    const youtubeId = extractYoutubeId(raw);

    if (youtubeId) {
      return {
        type: 'video-link',
        embedKind: 'youtube',
        title: '유튜브 동영상',
        url: `https://www.youtube-nocookie.com/embed/${youtubeId}`,
        originalUrl: raw,
        fileName: '',
        mimeType: 'text/html',
        size: 0,
      };
    }

    if (DIRECT_VIDEO_EXT_RE.test(parsed.pathname.toLowerCase())) {
      const fileName = parsed.pathname.split('/').pop() || 'video';

      return {
        type: 'video-link',
        embedKind: 'direct',
        title: fileName,
        url: raw,
        originalUrl: raw,
        fileName,
        mimeType: 'video/*',
        size: 0,
      };
    }

    return null;
  } catch {
    return null;
  }
}

function pushExternalVideoLink(rawUrl, insertionRange) {
  const parsed = parseVideoLink(rawUrl);

  if (!parsed) {
    return '지원하지 않는 동영상 링크야. 유튜브 링크나 직접 재생 가능한 mp4/webm 링크를 넣어줘.';
  }

  const item = {
    id: createLocalId(),
    type: parsed.type,
    embedKind: parsed.embedKind,
    title: parsed.title,
    fileName: parsed.fileName,
    mimeType: parsed.mimeType,
    size: parsed.size,
    url: parsed.url,
    originalUrl: parsed.originalUrl,
    previewUrl: parsed.url,
    removable: true,
  };

  attachmentState.push(item);
  renderAttachmentList();
  insertAttachmentIntoEditor(item, insertionRange);
  return '';
}

function getBodyEditor() {
  return $('#bodyEditor');
}

function getBodyField() {
  return $('#body');
}

function isRangeInsideBodyEditor(range) {
  const editor = getBodyEditor();

  if (!editor || !range) return false;

  const startContainer = range.startContainer;
  const endContainer = range.endContainer;
  const commonAncestor = range.commonAncestorContainer;

  if (!startContainer || !endContainer || !commonAncestor) return false;

  const startRoot =
    startContainer.nodeType === Node.DOCUMENT_NODE
      ? startContainer
      : startContainer.getRootNode?.();

  const endRoot =
    endContainer.nodeType === Node.DOCUMENT_NODE
      ? endContainer
      : endContainer.getRootNode?.();

  if (startRoot !== document || endRoot !== document) return false;

  return (
    editor.contains(startContainer) &&
    editor.contains(endContainer) &&
    editor.contains(commonAncestor)
  );
}

function initWriteEmoticonPicker(user) {
  const editor = getBodyEditor();
  const toggleBtn = $('#writeEmoticonToggle');
  const panel = $('#writeEmoticonPanel');
  const content = $('#writeEmoticonContent');
  if (!editor || !toggleBtn || !panel || !content) return;

  window.__mallinDisposeWriteEmoticonPicker?.();

  if (!user?.id) {
    toggleBtn.disabled = true;
    content.innerHTML = renderOwnedEmoticonPicker([], {
      emptyText: '로그인 후 이모티콘을 사용할 수 있어.',
    });
    return;
  }

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let ownedEmoticons = null;
  let equipmentRequest = null;
  const isCurrent = () => editor.isConnected && !listeners.signal.aborted;
  const headerImages = [...panel.querySelectorAll('.write-emoticon-panel__header img[src]')];

  async function loadEquipment() {
    if (ownedEmoticons) return ownedEmoticons;
    equipmentRequest ??= loadOwnedEmoticons(user.id, { throwOnError: true })
      .then((items) => {
        if (isCurrent()) ownedEmoticons = items;
        return items;
      })
      .finally(() => { equipmentRequest = null; });
    return equipmentRequest;
  }

  function showPicker() {
    if (!isCurrent() || ['loading', 'ready'].includes(content.dataset.loadState)) return;
    void showAuthoringEmoticonPicker(content, loadEquipment, {
      emptyText: '장착한 이모티콘팩이 없어. 인벤토리에서 이모티콘팩을 장착해줘.',
      headerImages,
      isCurrent,
    });
  }

  function refreshEquipment() {
    if (!isCurrent() || equipmentRequest) return;
    ownedEmoticons = null;
    delete content.dataset.loadState;
    if (panel.hidden) {
      content.replaceChildren();
      // Fetch ownership ahead of opening, but defer the images until the picker opens.
      void loadEquipment().catch((error) => {
        if (isCurrent()) console.warn('[write] emoticon refresh failed', error);
      });
    } else {
      showPicker();
    }
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    toggleBtn.setAttribute('aria-label', open ? '이모티콘 닫기' : '이모티콘 열기');
    if (open) showPicker();
  }

  function rememberEditorSelection() {
    if (isCurrent() && !isEditorComposing && editor.contains(document.activeElement)) {
      saveCurrentSelectionRange();
    }
  }

  // Capture the editing position before mobile focus changes. The normal touch
  // and click events still reach the control, and opening never focuses the editor.
  document.addEventListener('selectionchange', rememberEditorSelection, options);
  toggleBtn.addEventListener('pointerdown', rememberEditorSelection, options);
  toggleBtn.addEventListener('mousedown', rememberEditorSelection, options);
  panel.addEventListener('pointerdown', rememberEditorSelection, options);
  panel.addEventListener('mousedown', rememberEditorSelection, options);

  toggleBtn.addEventListener('click', () => {
    const open = panel.hidden;
    if (open && editor.contains(document.activeElement)) editor.blur();
    setOpen(open);
  }, options);

  const closePicker = () => {
    const shouldRestoreFocus = panel.contains(document.activeElement);
    setOpen(false);
    if (shouldRestoreFocus) toggleBtn.focus({ preventScroll: true });
  };

  panel.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="close-write-emoticons"]')) {
      closePicker();
      return;
    }

    const packBtn = event.target.closest('[data-action="select-emoticon-pack"]');
    if (packBtn) {
      const packKey = String(packBtn.dataset.packKey || '').trim();
      selectLazyEmoticonPickerPack(content, packKey);
      return;
    }

    const button = event.target.closest('[data-action="select-emoticon"]');
    if (!button) return;

    const code = String(button.dataset.emoticonCode || '').trim();
    const emoticon = ownedEmoticons?.find((item) => item.emoticon_code === code);
    if (!emoticon) return;

    insertInlineNodeAtCaret(createInlineEmoticonNode(emoticon));
  }, options);

  function closeOnEscape(event) {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    closePicker();
  }
  panel.addEventListener('keydown', closeOnEscape, options);
  toggleBtn.addEventListener('keydown', closeOnEscape, options);

  document.addEventListener('click', (event) => {
    if (toggleBtn.contains(event.target) || panel.contains(event.target)) return;
    setOpen(false);
  }, options);

  window.addEventListener('mallin:emoticon-settings-return', refreshEquipment, options);
  window.addEventListener('focus', refreshEquipment, options);

  const dispose = () => {
    listeners.abort();
    if (window.__mallinDisposeWriteEmoticonPicker === dispose) {
      delete window.__mallinDisposeWriteEmoticonPicker;
    }
  };
  window.__mallinDisposeWriteEmoticonPicker = dispose;
  window.addEventListener('mallin:before-pjax-swap', dispose, { ...options, once: true });

  toggleBtn.disabled = false;
  refreshEquipment();
}

function saveCurrentSelectionRange() {
  const editor = getBodyEditor();
  const sel = window.getSelection();

  if (!editor || !sel || !sel.rangeCount) return;

  const range = sel.getRangeAt(0);

  if (!isRangeInsideBodyEditor(range)) return;

  savedSelectionRange = range.cloneRange();
  return savedSelectionRange;
}

function restoreSavedSelectionRange() {
  if (!savedSelectionRange) return false;

  const editor = getBodyEditor();
  if (!editor) return false;

  if (!isRangeInsideBodyEditor(savedSelectionRange)) {
    savedSelectionRange = null;
    return false;
  }

  const sel = window.getSelection();
  if (!sel) return false;

  try {
    sel.removeAllRanges();
    sel.addRange(savedSelectionRange.cloneRange());
    return true;
  } catch (error) {
    console.warn('[write] restore selection failed:', error);
    savedSelectionRange = null;
    return false;
  }
}

function getSelectionContainerElement() {
  const editor = getBodyEditor();
  const sel = window.getSelection();

  if (!editor || !sel || !sel.rangeCount) return null;

  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return null;

  const node = sel.anchorNode || range.startContainer;
  if (!node) return null;

  return node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
}

function setToolbarButtonActive(command, active) {
  document
    .querySelectorAll(
      `.write-editor-toolbar__btn[data-editor-cmd="${command}"]`,
    )
    .forEach((btn) => btn.classList.toggle('is-active', !!active));
}

function refreshEditorToolbarState() {
  return;
}
function clearActiveEmbed() {
  activeEmbedId = '';
  document
    .querySelectorAll('.write-embed.is-active')
    .forEach((el) => el.classList.remove('is-active'));
}

function setActiveEmbed(id) {
  clearActiveEmbed();
  if (!id) return;

  activeEmbedId = id;
  const target = document.querySelector(
    `.write-embed[data-media-id="${CSS.escape(id)}"]`,
  );
  if (target) target.classList.add('is-active');
}

function getActiveEmbedElement() {
  if (!activeEmbedId) return null;
  return document.querySelector(
    `.write-embed[data-media-id="${CSS.escape(activeEmbedId)}"]`,
  );
}

function findClosestEditableBlock(node) {
  const editor = getBodyEditor();
  if (!editor || !node) return null;

  let current = node.nodeType === Node.TEXT_NODE ? node.parentNode : node;

  while (current && current !== editor) {
    if (
      current.matches?.(
        'p, div, blockquote, li, ul, ol, h1, h2, h3, h4, h5, h6',
      ) &&
      !current.classList.contains('write-embed') &&
      !current.closest('.write-embed')
    ) {
      return current;
    }
    current = current.parentNode;
  }

  return null;
}

function applyAlignment(align) {
  const editor = getBodyEditor();
  if (!editor) return;

  const activeEmbed = getActiveEmbedElement();
  if (activeEmbed) {
    activeEmbed.setAttribute('data-align', align);
    syncBodyFromEditor();
    return;
  }

  restoreSavedSelectionRange();

  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;

  const block = findClosestEditableBlock(sel.anchorNode);

  if (block) {
    block.setAttribute('data-align', align);
    syncBodyFromEditor();
    return;
  }

  const p = document.createElement('p');
  p.setAttribute('data-align', align);
  p.innerHTML = '<br>';
  insertNodeAtCaret(p);
}

function normalizeEditorFontTags(root) {
  if (!root) return;

  root.querySelectorAll('font').forEach((fontEl) => {
    const size = String(fontEl.getAttribute('size') || '').trim();
    const color = String(fontEl.getAttribute('color') || '').trim();

    const span = document.createElement('span');

    if (size && LEGACY_FONT_SIZE_TO_PX[size]) {
      span.style.fontSize = LEGACY_FONT_SIZE_TO_PX[size];
    }

    if (color) {
      span.style.color = color;
    }

    while (fontEl.firstChild) {
      span.appendChild(fontEl.firstChild);
    }

    if (span.getAttribute('style')) {
      fontEl.replaceWith(span);
    } else {
      fontEl.replaceWith(...span.childNodes);
    }
  });
}

function applyEditorCommand(cmd, value = null) {
  const editor = getBodyEditor();
  if (!editor || !cmd) return;

  restoreSavedSelectionRange();
  editor.focus();

  const beforeState =
    cmd === 'bold' || cmd === 'italic' || cmd === 'underline'
      ? document.queryCommandState(cmd)
      : false;

  document.execCommand('styleWithCSS', false, true);
  document.execCommand(cmd, false, value);

  normalizeEditorFontTags(editor);
  saveCurrentSelectionRange();
  syncBodyFromEditor();

  if (cmd === 'bold' || cmd === 'italic' || cmd === 'underline') {
    let afterState = false;

    try {
      afterState = document.queryCommandState(cmd);
    } catch {
      afterState = !beforeState;
    }

    setToolbarButtonActive(cmd, afterState);
  }

  refreshEditorToolbarState();
}

function applyTextColor(color) {
  const editor = getBodyEditor();
  if (!editor || !color) return;

  restoreSavedSelectionRange();
  editor.focus();

  document.execCommand('styleWithCSS', false, true);
  document.execCommand('foreColor', false, color);

  normalizeEditorFontTags(editor);
  saveCurrentSelectionRange();
  syncBodyFromEditor();
}

function applyFontSize(fontSize) {
  const editor = getBodyEditor();
  if (!editor || !fontSize) return;

  const legacySize = FONT_SIZE_TO_LEGACY[String(fontSize).trim()];
  if (!legacySize) return;

  restoreSavedSelectionRange();
  editor.focus();

  document.execCommand('styleWithCSS', false, false);
  document.execCommand('fontSize', false, legacySize);

  normalizeEditorFontTags(editor);
  saveCurrentSelectionRange();
  syncBodyFromEditor();
}

function setToolbarColorSwatch(color) {
  const swatch = $('#editorColorSwatch');
  if (!swatch) return;
  swatch.style.background = color || '#222222';
}

function buildPersistedBodyHtml(clone, mediaItems, videoPosters = new Map()) {
  const mediaMap = new Map(
    (Array.isArray(mediaItems) ? mediaItems : []).map((item) => [
      String(item.id),
      item,
    ]),
  );

  clone.querySelectorAll('.write-embed').forEach((node) => {
    node.classList.remove('is-active');
    node
      .querySelectorAll('.write-embed__remove')
      .forEach((btn) => btn.remove());

    const mediaId = String(node.getAttribute('data-media-id') || '');
    const item = mediaMap.get(mediaId);

    if (!item) return;

    const url = String(item.url || '').trim();
    if (!url) return;

    const type = String(item.type || '').trim();

    if (type === 'image') {
      const img = node.querySelector('img');
      if (img) img.setAttribute('src', url);
      return;
    }

    if (type === 'video') {
      const video = node.querySelector('video');
      if (video) {
        // This detached copy must not fetch a private storage key as a page URL.
        if (item.path?.startsWith('private-post/')) video.preload = 'none';
        video.setAttribute('src', url);
        const poster = videoPosters.get(mediaId);
        if (isVideoPosterDataUrl(poster)) video.setAttribute('poster', poster);
      }
      return;
    }

    if (type === 'video-link') {
      const embedKind = String(item.embedKind || 'direct').trim();
      const originalUrl = String(item.originalUrl || item.url || '').trim();

      if (embedKind === 'youtube') {
        const iframe = node.querySelector('iframe');
        if (iframe) iframe.setAttribute('src', url);

        const link = node.querySelector('.write-embed__external-link');
        if (link && originalUrl) link.setAttribute('href', originalUrl);
        return;
      }

      const video = node.querySelector('video');
      if (video) video.setAttribute('src', url);

      const link = node.querySelector('.write-embed__external-link');
      if (link && (originalUrl || url)) {
        link.setAttribute('href', originalUrl || url);
      }
      return;
    }

    const link = node.querySelector('.write-embed__file-link');
    if (link) link.setAttribute('href', url);
  });

  clone
    .querySelectorAll('.write-editor__tail-placeholder')
    .forEach((node) => {
      if (isDiscardableAttachmentSpacingNode(node)) node.remove();
      else node.classList.remove('write-editor__tail-placeholder');
    });

  removeEmptyNodesAroundAttachments(clone);

  return stripEmoticonCaretMarkers(clone.innerHTML).trim();
}

function focusEditor() {
  const editor = getBodyEditor();
  if (!editor) return;
  editor.focus();
}

function isEditorVisuallyEmpty(root) {
  if (!root) return true;

  const clone = root.cloneNode(true);
  clone.querySelectorAll('.write-embed__remove').forEach((btn) => btn.remove());

  const hasMeaningfulNode = !!clone.querySelector(
    '.write-embed, [data-media-id], img.inline-emoticon, img[data-emoticon-code], iframe, video, a[href]',
  );

  const text = String(clone.textContent || '')
    .replace(/\u00a0/g, ' ')
    .trim();

  const html = String(clone.innerHTML || '')
    .replace(/<p[^>]*>\s*(?:<br\s*\/?>|&nbsp;|\u00a0|\s)*<\/p>/gi, '')
    .replace(/<br\s*\/?>/gi, '')
    .replace(/&nbsp;/gi, '')
    .trim();

  return !hasMeaningfulNode && !text && !html;
}

function updateEditorEmptyState(root = getBodyEditor()) {
  if (!root) return true;

  const isEmpty = isEditorVisuallyEmpty(root);
  root.classList.toggle('is-empty', isEmpty);
  return isEmpty;
}

function ensureEditorHasParagraph() {
  const editor = getBodyEditor();
  if (!editor) return;

  if (isEditorVisuallyEmpty(editor)) {
    editor.innerHTML = '';
    updateEditorEmptyState(editor);
  }
}

function syncBodyFromEditor(options = {}) {
  const { normalize = true } = options;

  const editor = getBodyEditor();
  const bodyField = getBodyField();
  if (!editor || !bodyField) return '';

  if (normalize && !isEditorComposing) {
    normalizeEditorParagraphs(editor);
  }

  const isEmpty = updateEditorEmptyState(editor);
  const html = isEmpty ? '' : stripEmoticonCaretMarkers(getWriteEditorHtml(editor)).trim();

  bodyField.value = html;
  return bodyField.value;
}

function plainTextToEditorHtml(text = '') {
  const normalized = String(text || '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return '';

  return normalized
    .split('\n')
    .map((line) => {
      const safe = escapeHtml(line);
      return safe ? `<p>${safe}</p>` : '<p><br></p>';
    })
    .join('');
}

function bodyToEditorHtml(body = '') {
  const raw = String(body || '').replace(/\r\n?/g, '\n');
  const trimmed = raw.trim();

  if (!trimmed) return '';

  const looksLikeHtml = /<([a-z][a-z0-9]*)\b[^>]*>/i.test(trimmed);
  if (looksLikeHtml) return prepareStoredEditorHtml(raw);

  return plainTextToEditorHtml(raw);
}

function prepareStoredEditorHtml(html = '') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html || ''), 'text/html');

  doc
    .querySelectorAll('.write-embed__meta, .write-embed__file-desc')
    .forEach((node) => node.remove());

  removeEmptyNodesAroundAttachments(doc.body);

  doc.querySelectorAll('img[src*="images/emoticons/"]').forEach((image) => {
    image.setAttribute('src', withCurrentEmoticonVersion(image.getAttribute('src')));
  });

  return doc.body.innerHTML;
}

function isDiscardableAttachmentSpacingNode(node) {
  if (!node) return false;

  if (node.nodeType === Node.TEXT_NODE) {
    return !String(node.textContent || '')
      .replace(/\u00a0/g, ' ')
      .trim();
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  if (node.matches('br')) return true;
  if (!node.matches('p, div')) return false;
  if (node.matches('.write-embed, [data-media-id]')) return false;

  const clone = node.cloneNode(true);
  clone.querySelectorAll('br').forEach((br) => br.remove());

  return (
    !clone.querySelector(
      '.write-embed, [data-media-id], img, iframe, video, a[href]',
    ) &&
    !String(clone.textContent || '')
      .replace(/\u00a0/g, ' ')
      .trim()
  );
}

function getAttachmentSpacingTarget(embed, root) {
  let target = embed;

  while (target.parentElement && target.parentElement !== root) {
    const parent = target.parentElement;
    if (!parent.matches('p, div') || parent.matches('.write-embed')) break;

    const otherMeaningfulNode = Array.from(parent.childNodes).some(
      (node) => node !== target && !isDiscardableAttachmentSpacingNode(node),
    );
    if (otherMeaningfulNode) break;

    target = parent;
  }

  return target;
}

function removeEmptyNodesBeforeAttachment(target) {
  while (isDiscardableAttachmentSpacingNode(target.previousSibling)) {
    target.previousSibling.remove();
  }
}

function removeEmptyNodesAroundAttachments(root) {
  if (!root) return;

  Array.from(root.querySelectorAll('.write-embed, [data-media-id]')).forEach(
    (embed) => {
      const target = getAttachmentSpacingTarget(embed, root);

      removeEmptyNodesBeforeAttachment(target);

      while (isDiscardableAttachmentSpacingNode(target.nextSibling)) {
        target.nextSibling.remove();
      }
    },
  );
}

function getLastMeaningfulEditorChild(root) {
  if (!root) return null;

  const nodes = Array.from(root.childNodes).reverse();
  return (
    nodes.find((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return !!String(node.textContent || '')
          .replace(/\u00a0/g, ' ')
          .trim();
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return false;
      if (node.matches('.write-editor__tail-placeholder')) return false;
      return !isDiscardableAttachmentSpacingNode(node);
    }) || null
  );
}

function isAttachmentEmbedNode(node) {
  return !!(
    node?.nodeType === Node.ELEMENT_NODE &&
    (node.matches?.('.write-embed, [data-media-id]') ||
      node.querySelector?.('.write-embed, [data-media-id]'))
  );
}

function isValidEditableTailPlaceholder(node) {
  if (!node?.matches?.('.write-editor__tail-placeholder')) return false;
  if (node.getAttribute('data-align') !== 'left') return false;

  const children = Array.from(node.childNodes);
  if (children.length !== 1) return false;

  const child = children[0];
  return child.nodeType === Node.ELEMENT_NODE && child.matches('br');
}

function ensureEditableTailAfterAttachment(root = getBodyEditor()) {
  if (!root) return;

  const placeholders = Array.from(
    root.querySelectorAll(':scope > .write-editor__tail-placeholder'),
  ).filter((node) => {
    if (isDiscardableAttachmentSpacingNode(node)) return true;
    node.classList.remove('write-editor__tail-placeholder');
    return false;
  });
  const lastMeaningful = getLastMeaningfulEditorChild(root);
  const needsTail = isAttachmentEmbedNode(lastMeaningful);

  if (!needsTail) {
    placeholders.forEach((node) => node.remove());
    return;
  }

  const firstEditableLine = lastMeaningful.nextElementSibling;
  if (
    firstEditableLine?.matches('p, div') &&
    isDiscardableAttachmentSpacingNode(firstEditableLine)
  ) {
    placeholders.forEach((node) => {
      if (node !== firstEditableLine) node.remove();
    });
    return;
  }

  if (
    placeholders.length === 1 &&
    placeholders[0] === root.lastElementChild &&
    isValidEditableTailPlaceholder(placeholders[0])
  ) {
    return;
  }

  const keep = placeholders.pop() || document.createElement('p');

  placeholders.forEach((node) => node.remove());

  if (!keep.classList.contains('write-editor__tail-placeholder')) {
    keep.classList.add('write-editor__tail-placeholder');
  }

  if (keep.getAttribute('data-align') !== 'left') {
    keep.setAttribute('data-align', 'left');
  }

  if (!isValidEditableTailPlaceholder(keep)) {
    keep.replaceChildren(document.createElement('br'));
  }

  if (keep.parentNode !== root) {
    root.appendChild(keep);
  } else if (keep !== root.lastElementChild) {
    root.appendChild(keep);
  }
}

function isMobileRichEditorInputDevice() {
  const ua = String(navigator.userAgent || '');

  const isMobileUa = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  return isMobileUa || isCoarsePointer;
}

function normalizeEditorParagraphs(root) {
  if (!root) return;

  Array.from(root.childNodes).forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = String(node.textContent || '').replace(/\u00a0/g, '');
      if (!value.trim()) {
        node.remove();
        return;
      }

      const p = document.createElement('p');
      p.textContent = value;
      node.replaceWith(p);
      return;
    }

    if (
      node.nodeType === Node.ELEMENT_NODE &&
      node.matches?.('div:not(.write-embed):not([data-media-id])')
    ) {
      const p = document.createElement('p');

      while (node.firstChild) {
        p.appendChild(node.firstChild);
      }

      node.replaceWith(p);
    }
  });

  root.querySelectorAll('p').forEach((p) => {
    if (!p || p.closest('.write-embed')) return;

    const html = String(p.innerHTML || '').trim();
    const text = String(p.textContent || '')
      .replace(/\u00a0/g, ' ')
      .trim();

    const hasMeaningfulChild = !!p.querySelector(
      '.write-embed, [data-media-id], img.inline-emoticon, img[data-emoticon-code], iframe, video, a[href]',
    );

    if (!html && !text && !hasMeaningfulChild) {
      p.innerHTML = '<br>';
    }
  });

  if (isEditorVisuallyEmpty(root)) {
    root.innerHTML = '';
  }

  ensureEditableTailAfterAttachment(root);
  updateEditorEmptyState(root);
}

function placeCaretAtEnd(el) {
  if (!el) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);

  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
}

function wrapRootTextNodeSelectionIntoParagraph(editor, range) {
  if (!editor || !range) return range;

  const startContainer = range.startContainer;

  if (
    startContainer.nodeType !== Node.TEXT_NODE ||
    startContainer.parentNode !== editor
  ) {
    return range;
  }

  const textNode = startContainer;
  const startOffset = Math.min(range.startOffset, textNode.textContent.length);
  const endOffset =
    range.endContainer === textNode
      ? Math.min(range.endOffset, textNode.textContent.length)
      : startOffset;

  const p = document.createElement('p');
  p.setAttribute('data-align', 'left');

  editor.insertBefore(p, textNode);
  p.appendChild(textNode);

  const nextRange = document.createRange();
  nextRange.setStart(textNode, startOffset);

  if (range.collapsed || range.endContainer !== textNode) {
    nextRange.collapse(true);
  } else {
    nextRange.setEnd(textNode, endOffset);
  }

  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }

  return nextRange;
}

function isNodeVisuallyEmpty(node) {
  if (!node) return true;

  const text = String(node.textContent || '')
    .replace(/\u00a0/g, ' ')
    .trim();

  if (text) return false;

  return !node.querySelector?.(
    '.write-embed, [data-media-id], img.inline-emoticon, img[data-emoticon-code], iframe, video, a[href]',
  );
}

function ensureEditableBlockPlaceholder(block) {
  if (!block || !isNodeVisuallyEmpty(block)) return;
  block.innerHTML = '<br>';
}

function createEmptyEditorParagraph() {
  const p = document.createElement('p');
  p.setAttribute('data-align', 'left');
  p.innerHTML = '<br>';
  return p;
}

function placeCaretInsideEditableBlock(block) {
  if (!block) return null;

  const range = document.createRange();
  range.selectNodeContents(block);
  range.collapse(true);

  const sel = window.getSelection();
  if (!sel) return null;

  sel.removeAllRanges();
  sel.addRange(range);
  return range;
}

function insertBlockAttachmentAtRange(editor, range, node) {
  if (!editor || !range || !node) return null;

  if (!range.collapsed) {
    range.deleteContents();
  }

  range = wrapRootTextNodeSelectionIntoParagraph(editor, range);

  let block = findClosestEditableBlock(range.startContainer);
  while (block?.parentElement && block.parentElement !== editor) {
    block = block.parentElement;
  }
  let caretBlock = createEmptyEditorParagraph();

  if (!block || block.parentNode !== editor) {
    range.insertNode(node);
    const following = node.nextElementSibling;
    if (
      following?.matches('p, div') &&
      isDiscardableAttachmentSpacingNode(following)
    ) {
      caretBlock = following;
    } else {
      node.after(caretBlock);
    }
  } else {
    const align = block.getAttribute('data-align') || 'left';
    caretBlock.setAttribute('data-align', align);

    const afterRange = range.cloneRange();
    afterRange.setEnd(block, block.childNodes.length);
    const moved = afterRange.extractContents();

    if (isDiscardableAttachmentSpacingNode(block)) {
      block.replaceWith(node);
    } else {
      block.after(node);
    }
    node.after(caretBlock);

    if (!isNodeVisuallyEmpty(moved)) {
      const afterBlock = document.createElement(block.tagName.toLowerCase());
      afterBlock.setAttribute('data-align', align);
      afterBlock.appendChild(moved);
      caretBlock.after(afterBlock);
    }
  }

  if (node.dataset.mediaType === 'image') {
    removeEmptyNodesBeforeAttachment(node);
  }

  ensureEditableTailAfterAttachment(editor);
  return placeCaretInsideEditableBlock(caretBlock);
}

function insertSingleParagraphAtCaret() {
  const editor = getBodyEditor();
  if (!editor) return;

  editor.focus();

  const sel = window.getSelection();
  if (!sel) return;

  if (!sel.rangeCount) {
    ensureEditorHasParagraph();
    placeCaretAtEnd(editor);
  }

  const safeSel = window.getSelection();
  if (!safeSel || !safeSel.rangeCount) return;

  let range = safeSel.getRangeAt(0);

  if (!editor.contains(range.commonAncestorContainer)) {
    ensureEditorHasParagraph();
    placeCaretAtEnd(editor);

    const fallbackSel = window.getSelection();
    if (!fallbackSel || !fallbackSel.rangeCount) return;
    range = fallbackSel.getRangeAt(0);
  }

  if (!range.collapsed) {
    range.deleteContents();
    safeSel.removeAllRanges();
    safeSel.addRange(range);
    range = safeSel.getRangeAt(0);
  }

  /*
    첫 줄 입력 직후에는 브라우저가 본문을 <p>가 아니라
    bodyEditor 바로 아래 텍스트 노드로 만들 수 있다.

    예:
    <div id="bodyEditor">안녕하세요</div>

    이 상태에서 Enter를 직접 분할하면 현재 줄을 p 블록으로 못 잡아서
    빈 줄이 하나 더 생긴 것처럼 보인다.

    따라서 Enter 처리 전에 루트 텍스트 노드를 p로 감싼 뒤
    기존 문단 분할 로직을 태운다.
  */
  range = wrapRootTextNodeSelectionIntoParagraph(editor, range);

  let block = findClosestEditableBlock(range.startContainer);

  if (!block) {
    const p = document.createElement('p');
    p.setAttribute('data-align', 'left');
    p.innerHTML = '<br>';
    editor.appendChild(p);
    block = p;

    const fallbackRange = document.createRange();
    fallbackRange.selectNodeContents(block);
    fallbackRange.collapse(true);

    safeSel.removeAllRanges();
    safeSel.addRange(fallbackRange);
    range = fallbackRange;
  }

  const align = block.getAttribute('data-align') || 'left';
  const newBlock = document.createElement(block.tagName.toLowerCase());
  newBlock.setAttribute('data-align', align);

  const splitRange = range.cloneRange();
  splitRange.setEndAfter(block.lastChild || block);

  const moved = splitRange.extractContents();

  if (moved.childNodes.length && !isNodeVisuallyEmpty(moved)) {
    newBlock.appendChild(moved);
  } else {
    newBlock.innerHTML = '<br>';
  }

  ensureEditableBlockPlaceholder(block);
  ensureEditableBlockPlaceholder(newBlock);

  block.insertAdjacentElement('afterend', newBlock);

  const caretRange = document.createRange();
  caretRange.setStart(newBlock, 0);
  caretRange.collapse(true);

  safeSel.removeAllRanges();
  safeSel.addRange(caretRange);

  saveCurrentSelectionRange();
  syncBodyFromEditor();
  refreshEditorToolbarState();
}

function insertInlineNodeAtCaret(node) {
  const editor = getBodyEditor();
  if (!editor || !node) return;

  // Focusing a contenteditable can reset its selection (and fire focusin).
  // Keep the saved editing range across that native focus change.
  const insertionRange = savedSelectionRange?.cloneRange() || null;
  editor.focus({ preventScroll: true });
  savedSelectionRange = insertionRange;

  if (!restoreSavedSelectionRange()) {
    ensureEditorHasParagraph();
    placeCaretAtEnd(editor);
  }

  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;

  let range = sel.getRangeAt(0);

  if (!isRangeInsideBodyEditor(range)) {
    ensureEditorHasParagraph();
    placeCaretAtEnd(editor);

    const fallbackSel = window.getSelection();
    if (!fallbackSel || !fallbackSel.rangeCount) return;

    range = fallbackSel.getRangeAt(0);
  }

  if (!range.collapsed) {
    range.deleteContents();
  }

  /*
    본문이 완전히 비어 있거나 Range가 editor 바로 아래에 잡힌 경우,
    img가 루트에 바로 들어가면 모바일에서 커서 위치가 흔들릴 수 있다.
    그래서 p 안으로 넣어준다.
  */
  if (range.startContainer === editor) {
    const p = document.createElement('p');
    p.setAttribute('data-align', 'left');

    if (!editor.childNodes.length) {
      editor.appendChild(p);
    } else {
      const insertIndex = Math.min(range.startOffset, editor.childNodes.length);
      editor.insertBefore(p, editor.childNodes[insertIndex] || null);
    }

    range = document.createRange();
    range.selectNodeContents(p);
    range.collapse(true);
  }

  range.insertNode(node);
  const nextRange = placeCaretAfterEmoticon(node);
  savedSelectionRange = nextRange.cloneRange();
  syncBodyFromEditor({ normalize: false });
  refreshEditorToolbarState();
}

function insertNodeAtCaret(node, insertionRange = savedSelectionRange) {
  const editor = getBodyEditor();
  if (!editor || !node) return;

  // Native focus can restore an older caret and fire focusin before insertion.
  editor.focus();

  const sel = window.getSelection();
  if (!sel) return;
  let range;
  if (isRangeInsideBodyEditor(insertionRange)) {
    range = insertionRange.cloneRange();
  } else {
    range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
  }

  if (isAttachmentEmbedNode(node)) {
    const afterRange = insertBlockAttachmentAtRange(editor, range, node)?.cloneRange() ?? null;
    savedSelectionRange = afterRange;
    syncBodyFromEditor({ normalize: false });
    return afterRange;
  }

  range.deleteContents();
  range.insertNode(node);

  const afterRange = document.createRange();
  afterRange.setStartAfter(node);
  afterRange.collapse(true);

  sel.removeAllRanges();
  sel.addRange(afterRange);

  saveCurrentSelectionRange();
  syncBodyFromEditor();
}

function createEmbedNodeFromHtml(html) {
  const wrap = document.createElement('div');
  wrap.innerHTML = html.trim();
  return wrap.firstElementChild;
}

function createPreviewUrl(file) {
  try {
    if (!file) return '';
    return URL.createObjectURL(file);
  } catch {
    return '';
  }
}

function revokePreviewUrl(item) {
  try {
    if (item?.previewUrl?.startsWith?.('blob:')) {
      URL.revokeObjectURL(item.previewUrl);
    }
  } catch {}
}

function setImagePreviewFallback(img, item) {
  if (!img || !item?.file || String(item.type || '') !== 'image') return;

  img.addEventListener(
    'error',
    () => {
      const currentSrc = String(img.getAttribute('src') || '').trim();
      if (!currentSrc.startsWith('blob:')) return;

      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const dataUrl = String(reader.result || '').trim();
        if (!dataUrl) return;

        img.src = dataUrl;
        item.previewUrl = dataUrl;
        syncBodyFromEditor({ normalize: false });
      });
      reader.readAsDataURL(item.file);
    },
    { once: true },
  );
}

function createEmbedRemoveButton(mediaId, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'write-embed__remove write-embed__remove--floating';
  button.dataset.embedRemove = mediaId;
  button.setAttribute('aria-label', label);
  button.textContent = '삭제';
  return button;
}

function findAttachmentById(id) {
  const safeId = String(id || '').trim();
  if (!safeId) return null;
  return attachmentState.find((item) => String(item.id || '') === safeId) || null;
}

function markAttachmentForRemoval(item) {
  if (!item) return;
  if (isStoredAttachment(item)) {
    removedStoragePaths.add(item.path);
    return;
  }
  revokePreviewUrl(item);
}

function removeAttachmentById(id, options = {}) {
  const { removeDom = true, sync = true } = options;
  const safeId = String(id || '').trim();
  if (!safeId) return false;
  const editor = getBodyEditor();

  const found = findAttachmentById(safeId);
  if (found) markAttachmentForRemoval(found);

  if (removeDom && editor) {
    editor
      .querySelectorAll(`[data-media-id="${CSS.escape(safeId)}"]`)
      .forEach((node) => node.remove());
  }

  const beforeLength = attachmentState.length;
  attachmentState = attachmentState.filter(
    (item) => String(item.id || '') !== safeId,
  );

  if (activeEmbedId === safeId) clearActiveEmbed();

  renderAttachmentList();

  if (editor) ensureEditableTailAfterAttachment(editor);
  if (sync) syncBodyFromEditor({ normalize: false });

  return !!found || beforeLength !== attachmentState.length;
}

function createMediaEmbedNode(item, url, title, type) {
  const figure = document.createElement('figure');
  figure.className = 'write-embed write-embed--media';
  figure.dataset.mediaId = String(item?.id || '');
  figure.dataset.mediaType = type;
  figure.dataset.align = 'left';
  figure.contentEditable = 'false';
  figure.appendChild(
    createEmbedRemoveButton(
      String(item?.id || ''),
      type === 'image' ? '이미지 삭제' : '동영상 삭제',
    ),
  );

  if (type === 'image') {
    const img = document.createElement('img');
    img.className = 'write-embed__media-el';
    img.src = url;
    img.alt = title;
    img.loading = 'lazy';
    setImagePreviewFallback(img, item);
    figure.appendChild(img);
    return figure;
  }

  const video = document.createElement('video');
  video.className = 'write-embed__media-el';
  video.src = url;
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  figure.appendChild(video);
  return figure;
}

function createVideoLinkEmbedNode(item, url, title, originalUrl) {
  const embedKind = String(item?.embedKind || 'direct').trim();
  const figure = document.createElement('figure');
  figure.className = 'write-embed write-embed--media write-embed--video-link';
  figure.dataset.mediaId = String(item?.id || '');
  figure.dataset.mediaType = 'video-link';
  figure.dataset.align = 'left';
  figure.contentEditable = 'false';
  figure.appendChild(
    createEmbedRemoveButton(String(item?.id || ''), '동영상 링크 삭제'),
  );

  if (embedKind === 'youtube') {
    const ratio = document.createElement('div');
    ratio.className = 'write-embed__ratio';

    const iframe = document.createElement('iframe');
    iframe.className = 'write-embed__iframe';
    iframe.src = url;
    iframe.title = title;
    iframe.loading = 'lazy';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    ratio.appendChild(iframe);
    figure.appendChild(ratio);
  } else {
    const video = document.createElement('video');
    video.className = 'write-embed__media-el';
    video.src = url;
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    figure.appendChild(video);
  }

  const link = document.createElement('a');
  link.className = 'write-embed__file-link write-embed__external-link';
  link.href = originalUrl || url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = '원본 링크 열기';
  figure.appendChild(link);

  return figure;
}

function createFileEmbedNode(item, url, title) {
  const wrap = document.createElement('div');
  wrap.className = 'write-embed write-embed--file';
  wrap.dataset.mediaId = String(item?.id || '');
  wrap.dataset.mediaType = 'file';
  wrap.dataset.align = 'left';
  wrap.contentEditable = 'false';
  wrap.appendChild(createEmbedRemoveButton(String(item?.id || ''), '파일 삭제'));

  const fileCard = document.createElement('div');
  fileCard.className = 'write-embed__file';

  const name = document.createElement('strong');
  name.className = 'write-embed__file-name';
  name.textContent = title;
  fileCard.appendChild(name);

  const link = document.createElement('a');
  link.className = 'write-embed__file-link';
  link.href = url || '#';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = '파일 열기';
  fileCard.appendChild(link);

  wrap.appendChild(fileCard);
  return wrap;
}

function createInlineEmbedNode(item, urlOverride = '') {
  const type = String(item?.type || '').trim();
  const title = String(item?.title || item?.fileName || '첨부');
  const url = String(urlOverride || item?.url || item?.previewUrl || '').trim();
  const originalUrl = String(item?.originalUrl || item?.url || '').trim();

  if (type === 'image' || type === 'video') {
    return createMediaEmbedNode(item, url, title, type);
  }

  if (type === 'video-link') {
    return createVideoLinkEmbedNode(item, url, title, originalUrl);
  }

  return createFileEmbedNode(item, url, title);
}

function buildInlineEmbedHtml(item, urlOverride = '') {
  return createInlineEmbedNode(item, urlOverride)?.outerHTML || '';
}

function removeEmbedById(id) {
  removeAttachmentById(id);
}

function insertAttachmentIntoEditor(item, insertionRange) {
  const node = createInlineEmbedNode(item);
  if (!node) return;

  return insertNodeAtCaret(node, insertionRange);
}

function renderAttachmentList() {
  return;
}

function pushAttachment(file, type, insertionRange) {
  const item = {
    id: createLocalId(),
    type,
    title: file.name,
    fileName: file.name,
    mimeType: file.type || '',
    size: Number(file.size || 0),
    file,
    previewUrl: createPreviewUrl(file),
    removable: true,
  };

  if (type === 'video') item.posterPromise = captureVideoPoster(file);

  attachmentState.push(item);
  renderAttachmentList();
  return insertAttachmentIntoEditor(item, insertionRange);
}

function validateAttachment(file, type) {
  if (!file) return '파일을 찾지 못했어.';

  const size = Number(file.size || 0);
  const limit = getAttachmentLimitBytes(type);

  if (size > limit) {
    return formatAttachmentLimitMessage(file, type);
  }

  return '';
}

function bindAttachmentInputs(note) {
  const attachToggle = $('#writeAttachToggle');
  const attachPanel = $('#writeAttachPanel');
  const imageInput = $('#writeImage');
  const videoInput = $('#writeVideo');
  const fileInput = $('#writeFile');
  const videoLinkInput = $('#writeVideoLink');
  const videoLinkAddBtn = $('#writeVideoLinkAddBtn');
  const editor = getBodyEditor();
  let attachmentSelection = null;

  function rememberAttachmentSelection() {
    if (!editor?.contains(document.activeElement)) return;
    const range = saveCurrentSelectionRange();
    if (range) attachmentSelection = range;
  }

  function setAttachPanelOpen(open) {
    if (!attachToggle || !attachPanel) return;
    attachmentSelection = open
      ? attachmentSelection ?? savedSelectionRange?.cloneRange() ?? null
      : null;
    attachPanel.hidden = !open;
    attachToggle.setAttribute('aria-expanded', String(open));
  }

  if (attachToggle && attachPanel) {
    attachToggle.addEventListener('pointerdown', rememberAttachmentSelection);
    attachToggle.addEventListener('mousedown', rememberAttachmentSelection);
    attachToggle.addEventListener('click', () => {
      const open = attachPanel.hidden;
      if (open) {
        rememberAttachmentSelection();
        if (editor?.contains(document.activeElement)) editor.blur();
      }
      setAttachPanelOpen(open);
    });

    function closeOnEscape(event) {
      if (event.key !== 'Escape' || attachPanel.hidden) return;
      event.preventDefault();
      setAttachPanelOpen(false);
      attachToggle.focus({ preventScroll: true });
    }

    attachToggle.addEventListener('keydown', closeOnEscape);
    attachPanel.addEventListener('keydown', closeOnEscape);
    $('#writeEmoticonToggle')?.addEventListener('click', () => setAttachPanelOpen(false));
  }

  const form = $('#writeForm');
  const submit = $('#writeSubmitBtn');
  const cancel = $('#writeCancelPrepare');
  const line = $('#writeAttachNotice');
  const meter = line.parentElement.querySelector('progress[data-media-progress]');
  let preparing;
  cancel.onclick = () => preparing?.abort();
  window.addEventListener('mallin:before-pjax-swap', () => preparing?.abort(), { once: true });
  const handleSelectedFiles = async (files, type, input, insertionRange) => {
    if (!form.isConnected || preparing || form.dataset.writeSaving === 'true') return;
    const selected = Array.from(files || []);
    const blockedMessages = [];
    const warningMessages = [];
    let addedCount = 0;

    if (!selected.length) return;

    ensureEditorHasParagraph();
    let nextRange = insertionRange;

    preparing = new AbortController();
    form.dataset.preparing = 'true';
    submit.disabled = true;
    for (const control of [imageInput, videoInput, fileInput]) control.disabled = true;
    try {
      for (const file of selected) {
        if (preparing.signal.aborted) break;
        try {
          const kind = getPublicVideoContentType({ file, type })
            ? 'video'
            : file.type.startsWith('image/') || /\.(?:jpe?g|png|gif|webp)$/i.test(file.name)
              ? 'image'
              : type;
          const errorMsg = validateAttachment(file, kind);
          if (errorMsg) {
            blockedMessages.push(errorMsg);
            continue;
          }
          if (kind === 'video') {
            cancel.hidden = false;
            let last = '';
            const result = await prepareClip(
              file,
              (percent, label) => {
                last = label;
                mediaProgress(line, percent, label);
              },
              preparing.signal,
            );
            if (!form.isConnected || preparing.signal.aborted) break;
            if (result.file.size < file.size)
              warningMessages.push(
                `압축 완료 · ${formatBytes(file.size)} → ${formatBytes(result.file.size)}`,
              );
            else if (last.includes('원본')) warningMessages.push(last);
            nextRange = pushAttachment(result.file, 'video', nextRange) ?? nextRange;
          } else {
            nextRange = pushAttachment(file, kind, nextRange) ?? nextRange;
          }
          addedCount += 1;
        } catch (error) {
          blockedMessages.push(
            error.name === 'AbortError' ? '동영상 준비를 취소했어.' : error.message,
          );
        }
      }
    } finally {
      preparing = null;
      form.dataset.preparing = 'false';
      submit.disabled = false;
      cancel.hidden = true;
      meter.hidden = true;
      for (const control of [imageInput, videoInput, fileInput]) control.disabled = false;
      if (input) input.value = '';
    }
    const messages = [];
    if (blockedMessages.length) {
      messages.push(`업로드하지 않은 파일:\n${blockedMessages.join('\n')}`);
    }
    if (warningMessages.length) {
      messages.push(`확인 안내:\n${warningMessages.join('\n')}`);
    }
    if (addedCount > 0) {
      if (attachPanel?.hidden === false) attachmentSelection = nextRange;
      messages.push(`${addedCount}개 파일을 본문에 넣었어.`);
    }

    if (messages.length) {
      const state = blockedMessages.length
        ? 'error'
        : warningMessages.length
          ? 'warning'
          : 'success';
      syncAttachNoticeToNote(messages.join('\n'), state, note);
      if (!blockedMessages.length && addedCount) setAttachPanelOpen(false);
    }
  };

  for (const [input, type] of [
    [imageInput, 'image'],
    [videoInput, 'video'],
    [fileInput, 'file'],
  ]) {
    if (!input) continue;
    let pickerSelection;
    const tile = attachPanel?.querySelector(`label[for="${input.id}"]`);
    tile?.addEventListener('pointerdown', rememberAttachmentSelection);
    tile?.addEventListener('mousedown', rememberAttachmentSelection);
    input.addEventListener('click', () => {
      rememberAttachmentSelection();
      // Keep this snapshot while the system picker or video preparation is open.
      pickerSelection = attachmentSelection?.cloneRange() ?? null;
    });
    input.addEventListener('cancel', () => {
      pickerSelection = undefined;
    });
    input.addEventListener('change', async () => {
      const range = pickerSelection === undefined ? attachmentSelection : pickerSelection;
      pickerSelection = undefined;
      await handleSelectedFiles(input.files, type, input, range);
    });
  }

  if (videoLinkAddBtn) {
    videoLinkAddBtn.addEventListener('pointerdown', rememberAttachmentSelection);
    videoLinkAddBtn.addEventListener('mousedown', rememberAttachmentSelection);

    videoLinkAddBtn.addEventListener('click', () => {
      const raw = videoLinkInput?.value?.trim() || '';

      if (!raw) {
        syncAttachNoticeToNote('동영상 링크를 입력해줘.', 'error', note);
        return;
      }

      rememberAttachmentSelection();
      ensureEditorHasParagraph();

      const errorMsg = pushExternalVideoLink(raw, attachmentSelection);
      if (errorMsg) {
        syncAttachNoticeToNote(errorMsg, 'error', note);
        return;
      }

      syncAttachNoticeToNote('동영상 링크를 본문에 넣었어.', 'success', note);
      if (videoLinkInput) videoLinkInput.value = '';
      setAttachPanelOpen(false);
    });
  }

  if (videoLinkInput) {
    videoLinkInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      videoLinkAddBtn?.click();
    });
  }

  if (!editor) return;

  const trackAttachmentSelection = () => {
    if (attachPanel?.hidden === false && !isEditorComposing) rememberAttachmentSelection();
  };
  document.addEventListener('selectionchange', trackAttachmentSelection);

  const reconcileEditorAttachmentsSoon = () => {
    requestAnimationFrame(() => {
      reconcileAttachmentStateWithEditor();
      saveCurrentSelectionRange();
      syncBodyFromEditor({ normalize: false });
      refreshEditorToolbarState();
    });
  };

  const editorObserver = new MutationObserver(() => {
    if (isEditorComposing) return;
    reconcileAttachmentStateWithEditor({ sync: false });
    ensureEditableTailAfterAttachment(editor);
  });

  editorObserver.observe(editor, {
    childList: true,
    subtree: true,
  });

  const disposeEditorObserver = () => {
    editorObserver.disconnect();
    document.removeEventListener('selectionchange', trackAttachmentSelection);
    window.removeEventListener('mallin:before-pjax-swap', disposeEditorObserver);
    if (window.__mallinDisposeWriteEditorObserver === disposeEditorObserver) {
      delete window.__mallinDisposeWriteEditorObserver;
    }
  };

  window.__mallinDisposeWriteEditorObserver = disposeEditorObserver;
  window.addEventListener('mallin:before-pjax-swap', disposeEditorObserver, { once: true });

  bindInlineEmoticonDeletion(editor);

  editor.addEventListener('compositionstart', () => {
    isEditorComposing = true;
    editorCompositionSequence += 1;
    editor.classList.remove('is-empty');
  });

  editor.addEventListener('compositionend', () => {
    isEditorComposing = false;
    const sequence = editorCompositionSequence;

    requestAnimationFrame(() => {
      if (isEditorComposing || sequence !== editorCompositionSequence) return;

      saveCurrentSelectionRange();
      syncBodyFromEditor({ normalize: false });
      refreshEditorToolbarState();
    });
  });

  editor.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-embed-remove]');
    if (removeBtn) {
      const id = removeBtn.getAttribute('data-embed-remove');
      removeAttachmentById(id);
      refreshEditorToolbarState();
      return;
    }

    const embed = e.target.closest('.write-embed');
    if (embed) {
      setActiveEmbed(embed.getAttribute('data-media-id'));
      refreshEditorToolbarState();
      return;
    }

    clearActiveEmbed();
    saveCurrentSelectionRange();
    refreshEditorToolbarState();
  });

  editor.addEventListener('mouseup', () => {
    saveCurrentSelectionRange();
    refreshEditorToolbarState();
  });

  editor.addEventListener('keyup', (event) => {
    if (isEditorComposing || event.isComposing) return;
    if (event.key === 'Backspace' || event.key === 'Delete') {
      reconcileAttachmentStateWithEditor();
    }
    saveCurrentSelectionRange();
    syncBodyFromEditor({ normalize: false });
    refreshEditorToolbarState();
  });

  editor.addEventListener('focusin', () => {
    saveCurrentSelectionRange();
    refreshEditorToolbarState();
  });

  editor.addEventListener('input', (event) => {
    // Update only the placeholder during IME input, without rewriting its DOM.
    updateEditorEmptyState(editor);
    if (isEditorComposing || event.isComposing) return;

    reconcileAttachmentStateWithEditor();
    saveCurrentSelectionRange();
    syncBodyFromEditor({ normalize: false });
    refreshEditorToolbarState();

    if (isMobileRichEditorInputDevice()) {
      requestAnimationFrame(() => {
        saveCurrentSelectionRange();
        syncBodyFromEditor({ normalize: false });
        refreshEditorToolbarState();
      });
    }
  });

  editor.addEventListener('blur', () => {
    if (isEditorComposing) return;
    reconcileAttachmentStateWithEditor();
    // The file picker moves focus away from the editor while its range is saved.
    syncBodyFromEditor({ normalize: false });
    refreshEditorToolbarState();
  });

  editor.addEventListener('beforeinput', (event) => {
    if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;

    const inputType = String(event.inputType || '');

    if (inputType === 'deleteContentBackward' || inputType === 'deleteContentForward') {
      reconcileEditorAttachmentsSoon();
      return;
    }

    if (inputType !== 'insertParagraph' && inputType !== 'insertLineBreak') {
      return;
    }

    /*
      모바일 Safari/iOS contenteditable에서는
      beforeinput에서 preventDefault() 후 직접 selection/caret을 옮기면
      실제 DOM은 바뀌어도 파란 커서 위치가 바로 갱신되지 않는 경우가 있다.

      그래서 모바일에서는 브라우저 기본 Enter 동작을 그대로 허용한다.
      이후 input 이벤트와 아래 requestAnimationFrame에서 본문 textarea 동기화만 한다.

      PC는 기존처럼 직접 p 단위로 한 번만 분할해서
      기존 정상 동작을 유지한다.
    */
    if (isMobileRichEditorInputDevice()) {
      requestAnimationFrame(() => {
        saveCurrentSelectionRange();
        syncBodyFromEditor({ normalize: false });
        refreshEditorToolbarState();
      });

      return;
    }

    /*
      PC Enter/Return 줄바꿈은 기존 로직 유지.

      브라우저 기본 contenteditable Enter 처리를 그대로 두면
      환경에 따라 div, p, br이 섞일 수 있으므로,
      PC에서는 preventDefault() 후 직접 p 단위로 한 번만 분할한다.
    */
    event.preventDefault();
    insertSingleParagraphAtCaret();
  });
}

function reconcileAttachmentStateWithEditor(options = {}) {
  const { sync = true } = options;
  const editor = getBodyEditor();
  if (!editor) return [];

  const currentIds = getEditorMediaIds(editor);
  const removed = [];

  attachmentState = attachmentState.filter((item) => {
    const id = String(item?.id || '').trim();
    if (!id || currentIds.has(id)) return true;

    removed.push(item);
    markAttachmentForRemoval(item);
    return false;
  });

  if (removed.length) {
    renderAttachmentList();
    if (removed.some((item) => String(item.id || '') === activeEmbedId)) {
      clearActiveEmbed();
    }
  }

  ensureEditableTailAfterAttachment(editor);
  if (sync && removed.length) syncBodyFromEditor({ normalize: false });
  return removed;
}

function getPublicVideoContentType(item) {
  const mime = item.file.type;
  const extension = item.file.name.split('.').pop().toLowerCase();
  const knownMime = Object.values(R2_VIDEO_EXTENSION_TYPES).includes(mime);
  const extensionMime = Object.hasOwn(R2_VIDEO_EXTENSION_TYPES, extension)
    ? R2_VIDEO_EXTENSION_TYPES[extension]
    : '';

  if (item.type !== 'video' && !mime.startsWith('video/') && !extensionMime) return '';
  if (knownMime) return mime;
  if (extensionMime && (!mime || mime === 'application/octet-stream' || mime.startsWith('video/'))) {
    return extensionMime;
  }
  throw new Error('동영상을 업로드할 수 없는 형식이야. MP4, MOV, WebM 등 지원하는 형식으로 다시 첨부해줘.');
}

function hasR2VideoReference(items, body) {
  return R2_VIDEO_LINK.test(body) ||
    items.some((item) => item.storage === 'r2' || R2_VIDEO_PATH.test(item.path) ||
      R2_VIDEO_LINK.test(item.url) || R2_VIDEO_LINK.test(item.originalUrl));
}

async function invokeR2VideoStorage(action, body) {
  const { data, error } = await supabase.functions.invoke('post-video-storage', {
    body: { action, ...body },
  });
  if (!error && data) return data;

  let message = data?.message;
  if (!message && error?.context?.json) {
    try {
      message = (await error.context.json()).message;
    } catch {
      // Use the generic message if the response did not include JSON.
    }
  }
  throw new Error(message || '동영상 저장 중 문제가 생겼어. 잠시 후 다시 업로드해줘.');
}

async function uploadSingleAttachment(user, item, isPrivate, uploadedStoragePaths, onProgress) {
  const attachment = {
    id: item.id,
    type: item.type,
    embedKind: item.embedKind || '',
    title: item.title || item.fileName || item.file?.name || '첨부',
    originalUrl: item.originalUrl || '',
    fileName: item.file?.name || item.fileName || '',
    mimeType: item.file?.type || item.mimeType || '',
    size: Number(item.file?.size || item.size || 0),
  };

  if (!item?.file) {
    return {
      ...attachment,
      url: item.url || '',
      path: item.path || '',
      ...(R2_VIDEO_PATH.test(item.path) ? { storage: 'r2' } : {}),
      ...(item.path?.startsWith('private-post/') ? { storage: 'private-r2' } : {}),
    };
  }

  const videoType = getPublicVideoContentType(item);
  if (videoType) {
    const { file, duration } = await prepareClip(item.file, onProgress);
    const scope = isPrivate ? 'private-post' : 'post';
    const { path, url } = await uploadMedia({
      file,
      duration,
      contentType: file.type || videoType,
      scope,
      userId: user.id,
      onProgress,
    });
    const video = {
      ...attachment,
      type: 'video',
      mimeType: file.type || videoType,
      fileName: file.name,
      size: file.size,
      path,
    };
    if (isPrivate) {
      // Persist only a reference, never a signed read URL or the unlock password.
      return { ...video, storage: 'private-r2', url: './' + path };
    }
    if (
      !R2_VIDEO_PATH.test(path) ||
      new URL(url).origin !== 'https://media.mallin-oi.com' ||
      new URL(url).pathname !== '/post-video/' + path.slice('posts/'.length)
    )
      throw new Error('영상 주소가 올바르지 않아.');
    uploadedStoragePaths.push(path);
    return { ...video, storage: 'r2', url };
  }

  const ext = item.file.name.includes('.')
    ? item.file.name.split('.').pop()
    : 'bin';
  const safeExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '') || 'bin';
  const fileName = `${Date.now()}-${Math.random().toString(16).slice(2)}.${safeExt}`;
  const path = `${user.id}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, item.file, {
      cacheControl: '3600',
      upsert: false,
      contentType: item.file.type || undefined,
    });

  if (uploadError) {
    const message = getReadableErrorMessage(
      uploadError,
      '첨부 업로드에 실패했어.',
    );
    throw new Error(`${item.file.name || item.fileName || '첨부'} 업로드 실패: ${message}`);
  }

  uploadedStoragePaths.push(path);
  const { data: publicData } = supabase.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(path);

  return {
    ...attachment,
    url: publicData?.publicUrl || '',
    path,
  };
}

async function removeStorageObjects(paths) {
  const safePaths = [...new Set(paths.filter(Boolean))];
  const supabasePaths = safePaths.filter((path) => !R2_VIDEO_PATH.test(path) && !path.startsWith('private-post/'));
  const r2Paths = safePaths.filter((path) => R2_VIDEO_PATH.test(path));
  const jobs = [];

  if (supabasePaths.length) {
    jobs.push(supabase.storage.from(STORAGE_BUCKET).remove(supabasePaths).then(({ error }) => {
      if (error) throw error;
    }));
  }
  for (let offset = 0; offset < r2Paths.length; offset += 20) {
    jobs.push(invokeR2VideoStorage('remove', { paths: r2Paths.slice(offset, offset + 20) }));
  }

  for (const result of await Promise.allSettled(jobs)) {
    if (result.status === 'rejected') {
      console.error('[write] storage cleanup failed:', result.reason);
    }
  }
}

async function uploadAllAttachments(user, items, isPrivate, note, uploadedStoragePaths) {
  const result = [];
  for (const item of items) {
    if (note) {
      note.textContent = `첨부 업로드 중... (${result.length + 1}/${items.length})`;
    }
    result.push(
      await uploadSingleAttachment(user, item, isPrivate, uploadedStoragePaths, (percent, label) =>
        mediaProgress(note, percent, label),
      ),
    );
  }
  return result;
}

function applyUploadedMediaToEditor(mediaItems = []) {
  mediaItems.forEach((item) => {
    const node = document.querySelector(
      `[data-media-id="${CSS.escape(item.id)}"]`,
    );
    if (!node) return;

    const type = String(item.type || '').trim();
    const url = String(item.url || '').trim();
    const title = String(item.title || item.fileName || '첨부').trim();

    if (type === 'image') {
      const img = node.querySelector('img');
      if (img && url) {
        img.src = url;
        img.alt = title;
      }
      return;
    }

    if (type === 'video') {
      const video = node.querySelector('video');
      if (video && url) {
        video.src = url;
      }
      return;
    }

    const link = node.querySelector('.write-embed__file-link');
    const nameEl = node.querySelector('.write-embed__file-name');

    if (nameEl) nameEl.textContent = title;
    if (link) {
      link.href = url || '#';
      link.textContent = '파일 열기';
    }
  });

  syncBodyFromEditor();
}

function normalizeSecretPassword(value) {
  return String(value || '').trim();
}

async function sha256Hex(value) {
  const src = new TextEncoder().encode(String(value || ''));
  const hashBuffer = await crypto.subtle.digest('SHA-256', src);
  const bytes = Array.from(new Uint8Array(hashBuffer));
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function syncPrivatePasswordUi(isEdit = false) {
  const isPrivateEl = $('#isPrivate');
  const row = $('#privatePasswordRow');
  const input = $('#privatePassword');

  if (!isPrivateEl || !row || !input) return;

  const visible = !!isPrivateEl.checked;
  row.hidden = !visible;
  input.disabled = !visible;

  if (!visible) {
    input.value = '';
    return;
  }

  input.placeholder = isEdit
    ? '새 비밀번호 입력 (비워두면 기존 비밀번호 유지)'
    : '비밀글 비밀번호 입력 (4~30자)';
}

async function loadEditablePost(postId, userId) {
  const data = await loadEditablePostById(postId);
  if (!data) return null;

  if (!data.author_id || String(data.author_id) !== String(userId)) {
    return 'FORBIDDEN';
  }

  return data;
}

function getEditorMediaIds(root = document) {
  return new Set(
    [...root.querySelectorAll('[data-media-id]')]
      .map((el) => el.getAttribute('data-media-id'))
      .filter(Boolean),
  );
}

function hydrateStoredAttachmentEmbeds(items = []) {
  const editor = getBodyEditor();
  if (!editor) return;

  const itemMap = new Map(
    (Array.isArray(items) ? items : [])
      .filter((item) => item?.id)
      .map((item) => [String(item.id), item]),
  );

  editor.querySelectorAll('[data-media-id]').forEach((node) => {
    const id = String(node.getAttribute('data-media-id') || '').trim();
    const item = itemMap.get(id);
    if (!item) return;

    if (!node.classList.contains('write-embed')) {
      node.classList.add('write-embed');
    }

    const type = String(item.type || node.getAttribute('data-media-type') || '').trim();
    if (type) {
      node.setAttribute('data-media-type', type);
      if (type !== 'file') node.classList.add('write-embed--media');
      if (type === 'file') node.classList.add('write-embed--file');
      if (type === 'video-link') node.classList.add('write-embed--video-link');
    }

    if (!node.getAttribute('data-align')) {
      node.setAttribute('data-align', 'left');
    }

    node.contentEditable = 'false';

    node
      .querySelectorAll('.write-embed__remove')
      .forEach((button) => button.remove());

    node.insertBefore(
      createEmbedRemoveButton(
        id,
        type === 'image'
          ? '이미지 삭제'
          : type === 'video' || type === 'video-link'
            ? '동영상 삭제'
            : '파일 삭제',
      ),
      node.firstChild,
    );
  });

  ensureEditableTailAfterAttachment(editor);
}

function appendMissingExistingAttachmentsToEditor(items = []) {
  const editor = getBodyEditor();
  if (!editor) return;

  const currentIds = getEditorMediaIds();

  items.forEach((item) => {
    if (!item?.id || currentIds.has(item.id)) return;

    const node = createInlineEmbedNode(item, item.url);
    if (!node) return;

    editor.appendChild(node);
  });

  removeEmptyNodesAroundAttachments(editor);
  hydrateStoredAttachmentEmbeds(items);
  syncBodyFromEditor();
}

function fillWriteForm(post, isAdmin) {
  const titleEl = $('#title');
  const bodyEl = $('#body');
  const editorEl = getBodyEditor();
  const tagsEl = $('#tags');
  const pinnedEl = $('#pinned');
  const isPrivateEl = $('#isPrivate');
  const privatePasswordEl = $('#privatePassword');

  if (titleEl) titleEl.value = post.title || '';
  if (bodyEl) bodyEl.value = post.body || '';

  if (editorEl) {
    editorEl.innerHTML = bodyToEditorHtml(post.body || '');
    normalizeEditorFontTags(editorEl);
    removeEmptyNodesAroundAttachments(editorEl);
    updateEditorEmptyState(editorEl);
  }

  if (tagsEl) {
    tagsEl.value = Array.isArray(post.tags) ? post.tags.join(', ') : '';
  }

  if (pinnedEl) pinnedEl.checked = isAdmin ? !!post.pinned : false;
  if (isPrivateEl) isPrivateEl.checked = !!post.is_private;
  if (privatePasswordEl) privatePasswordEl.value = '';

  attachmentState = Array.isArray(post.media_items)
    ? post.media_items
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: item.id || createLocalId(),
          type: String(item.type || '').trim(),
          embedKind: String(item.embedKind || '').trim(),
          title: item.title || item.fileName || '첨부',
          url: item.url || '',
          originalUrl: item.originalUrl || '',
          previewUrl: item.url || item.originalUrl || '',
          path: item.path || '',
          storage: item.storage || '',
          fileName: item.fileName || '',
          mimeType: item.mimeType || '',
          size: Number(item.size || 0),
          removable: true,
        }))
        .filter(
          (item) => item.type && (item.url || item.path || item.originalUrl),
        )
    : [];

  removedStoragePaths = new Set();
  renderAttachmentList();
  hydrateStoredAttachmentEmbeds(attachmentState);
  appendMissingExistingAttachmentsToEditor(attachmentState);
  for (const item of attachmentState) {
    if (!item.path?.startsWith('private-post/')) continue;
    const video = editorEl?.querySelector(`[data-media-id="${CSS.escape(item.id)}"] video`);
    if (video)
      void readMedia({ path: item.path })
        .then((url) => {
          if (video.isConnected) video.src = url;
        })
        .catch(() => {});
  }
  syncBodyFromEditor({ normalize: false });
  syncPrivatePasswordUi(true);
}

export async function initWrite() {
  initEmoticonSettingsNavigation();
  const form = $('#writeForm');
  if (!form) return;
  if (form.dataset.writeInitialized === 'true') return;
  window.__mallinDisposeWriteEditorObserver?.();
  form.dataset.writeInitialized = 'true';

  const note = $('#writeNote');
  const submitBtn = $('#writeSubmitBtn');
  const editPostId = getEditPostId();
  const editor = getBodyEditor();
  const leaveGuard = createWriteLeaveGuard(form);
  bindWriteMediaLifecycle(editor);

  attachmentState = [];
  removedStoragePaths = new Set();
  savedSelectionRange = null;
  activeEmbedId = '';

  setWriteModeUi(!!editPostId);
  if (editor) {
    editor.innerHTML = '';
    normalizeEditorParagraphs(editor);
    updateEditorEmptyState(editor);
  }
  syncBodyFromEditor();

  renderAttachmentList();
  bindAttachmentInputs(note);

  const isPrivateEl = $('#isPrivate');
  if (isPrivateEl) {
    isPrivateEl.addEventListener('change', () => {
      syncPrivatePasswordUi(!!editPostId);
    });
  }
  syncPrivatePasswordUi(!!editPostId);

  const user = await getCurrentUser();

  if (!user) {
    saveRedirectHere();
    window.location.href = './login.html';
    return;
  }

  initWriteEmoticonPicker(user);
  const { isAdmin } = await getMyRole();
  setPinnedUiVisible(isAdmin);

  if (editPostId) {
    try {
      const editablePost = await loadEditablePost(editPostId, user.id);

      if (editablePost === 'FORBIDDEN') {
        alert('본인 글만 수정할 수 있어.');
        window.location.href = `./post.html?id=${editPostId}`;
        return;
      }

      if (!editablePost) {
        alert('수정할 게시물을 찾지 못했어.');
        navigateWithPjax(`./post.html?id=${editPostId}`);
        return;
      }

      fillWriteForm(editablePost, isAdmin);
    } catch (error) {
      console.error('[write] load editable post failed:', error);
      alert('수정 데이터를 불러오지 못했어.');
      navigateWithPjax(`./post.html?id=${editPostId}`);
      return;
    }
  }

  leaveGuard.resetBaseline();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (form.dataset.preparing === 'true') return;
    if (form.dataset.writeSaving === 'true') {
      if (note) note.textContent = '이미 저장 중이야. 잠시만 기다려줘.';
      return;
    }

    reconcileAttachmentStateWithEditor();
    const title = $('#title')?.value?.trim() || '';
    const body = syncBodyFromEditor().trim();
    const tags = parseTags($('#tags')?.value || '');
    const pinned = isAdmin ? !!$('#pinned')?.checked : false;
    const isPrivate = !!$('#isPrivate')?.checked;
    const privatePassword = normalizeSecretPassword(
      $('#privatePassword')?.value || '',
    );

    if (!title || !body) {
      if (note) note.textContent = '제목과 본문은 필수야.';
      return;
    }

    if (!isPrivate && attachmentState.some((item) => item.path?.startsWith('private-post/'))) {
      if (note) note.textContent = '공개 글로 바꾸려면 비밀글 동영상을 지우고 원본을 다시 첨부해줘.';
      return;
    }
    if (isPrivate) {
      if (hasR2VideoReference(attachmentState, body)) {
        if (note) note.textContent = R2_PRIVATE_POST_MESSAGE;
        return;
      }
      if (!editPostId && privatePassword.length < 4) {
        if (note) note.textContent = '비밀글은 비밀번호를 4자 이상 입력해줘.';
        return;
      }

      if (privatePassword && privatePassword.length < 4) {
        if (note) note.textContent = '비밀글 비밀번호는 4자 이상이어야 해.';
        return;
      }
    }

    form.dataset.writeSaving = 'true';
    let shouldRestoreSubmit = true;
    let writeRequestPending = false;
    const uploadedStoragePaths = [];
    const items = [...attachmentState];
    const removedPaths = [...removedStoragePaths];
    const bodySnapshot = cloneWriteEditorContent(editor);
    if (isPrivateEl) isPrivateEl.disabled = true;

    if (note) {
      note.textContent = editPostId ? '수정 준비 중...' : '등록 준비 중...';
    }
    if (submitBtn) submitBtn.disabled = true;

    try {
      const freshUser = await getCurrentUser();

      if (!freshUser?.id) {
        shouldRestoreSubmit = false;
        redirectToLoginSoon(note);
        return;
      }

      const mediaItems = await uploadAllAttachments(
        freshUser,
        items,
        isPrivate,
        note,
        uploadedStoragePaths,
      );
      // The local video preview is prepared while the user edits and the file uploads.
      // Keep the image inside the post's protected body, never its public attachment metadata.
      const videoPosters = new Map(await Promise.all(items
        .filter((item) => item.posterPromise)
        .map(async (item) => [String(item.id), await item.posterPromise])));
      const finalBody = buildPersistedBodyHtml(bodySnapshot, mediaItems, videoPosters);

      if (!finalBody) {
        if (note) note.textContent = '본문 내용을 다시 확인해줘.';
        await removeStorageObjects(uploadedStoragePaths);
        uploadedStoragePaths.length = 0;
        return;
      }

      if (editPostId) {
        const payload = {
          title,
          body: finalBody,
          tags,
          pinned,
          media_items: mediaItems,
          is_private: isPrivate,
        };

        if (isPrivate) {
          if (privatePassword) {
            payload.secret_password_hash = await sha256Hex(privatePassword);
          }
        } else {
          payload.secret_password_hash = null;
        }

        writeRequestPending = true;
        const { error, status } = await supabase
          .from('posts')
          .update(payload)
          .eq('id', editPostId)
          .eq('author_id', freshUser.id)
          .select('id')
          .single();

        writeRequestPending = status === 408 || status === 0 || status >= 500;
        if (error) throw error;

        uploadedStoragePaths.length = 0;
        const referencedPaths = new Set(mediaItems.map((item) => item.path));
        await removeStorageObjects(removedPaths.filter((path) => !referencedPaths.has(path)));

        if (note) note.textContent = '수정 완료! 상세 페이지로 이동할게.';

        shouldRestoreSubmit = false;
        leaveGuard.permitNavigation();
        setTimeout(() => {
          navigateWithPjax(`./post.html?id=${editPostId}`);
        }, 400);

        return;
      }

      const payload = {
        title,
        body: finalBody,
        category: 'general',
        tags,
        pinned,
        media_items: mediaItems,
        author_id: freshUser.id,
        author_nickname: getNicknameFromUser(freshUser),
        is_private: isPrivate,
        secret_password_hash: isPrivate
          ? await sha256Hex(privatePassword)
          : null,
      };

      writeRequestPending = true;
      const { data, error, status } = await supabase
        .from('posts')
        .insert(payload)
        .select('id')
        .single();

      writeRequestPending = status === 408 || status === 0 || status >= 500;
      if (error) throw error;
      uploadedStoragePaths.length = 0;

      const rewardGranted = await hasPostCreatePickleReward(
        freshUser.id,
        data.id,
      );

      if (note) {
        note.textContent = rewardGranted
          ? '등록 완료! 피클 지급됐어. 상세 페이지로 이동할게.'
          : '등록 완료! 상세 페이지로 이동할게.';
      }

      if (rewardGranted) {
        try {
          playPickleBurst({
            originEl: submitBtn,
            count: 10,
          });
        } catch (effectError) {
          console.warn('[write] pickle burst failed:', effectError);
        }
        window.dispatchEvent(new Event('pickle-balance-changed'));
      }

      shouldRestoreSubmit = false;
      leaveGuard.permitNavigation();
      setTimeout(() => {
        navigateWithPjax(`./post.html?id=${data.id}`);
      }, 700);
    } catch (error) {
      console.error('[write] save failed:', error);
      // A dropped response can precede an accepted write. Keep its files available.
      if (!writeRequestPending) await removeStorageObjects(uploadedStoragePaths);
      if (note) note.textContent = formatSaveErrorMessage(error);
    } finally {
      note?.parentElement.querySelector('progress[data-media-progress]')?.setAttribute('hidden', '');
      if (shouldRestoreSubmit) {
        form.dataset.writeSaving = 'false';
        if (submitBtn) submitBtn.disabled = false;
        if (isPrivateEl) isPrivateEl.disabled = false;
      }
    }
  });
}
