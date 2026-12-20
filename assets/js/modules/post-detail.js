import { loadPostById } from './posts-repo.js';
import { mountCommunityActions } from './community-safety.js';
import { getDisplayViews, incrementPostView } from './post-views.js';
import { supabase } from './supabase-client.js';
import { getAuthStatus, getCurrentUser, publicProfileHref, requireLogin } from './auth-store.js';
import { isPostBookmarked, removePostBookmark, savePostBookmark, postBookmarksChanged } from './post-bookmarks.js';
import { withVideoFirstFrame } from './video-first-frame.js?v=20261215-01';
import { isVideoPosterDataUrl } from './video-upload-poster.js';
import { bindPostVideoPreviews } from './post-video-preview.js';
import { getReactionPostSecret, rememberReactionPostSecret } from './post-reaction-access.js';

const DEFAULT_PROFILE_IMAGE = './images/logo-home.png';
const DEFAULT_CHARACTER_IMAGE = './images/characters/cucumber.png';
const profileImageCache = new Map();
const characterImageCache = new Map();
const characterEffectCache = new Map();
const MODULE_VERSION = encodeURIComponent(
  String(window.__SITE_VERSION__ || 'dev').trim(),
);

const [
  { getCharacterEffectRenderMeta },
  { prepareCharacterEffects, renderCharacterEffectHtml },
  { listenEquipmentChanged },
] = await Promise.all([
  import(`./store-data.js?v=${MODULE_VERSION}`),
  import(`./character-effects.js?v=${MODULE_VERSION}`),
  import(`./equipment-events.js?v=${MODULE_VERSION}`),
]);

function getProfileImageSrc(url) {
  return String(url || '').trim() || DEFAULT_PROFILE_IMAGE;
}

function getCharacterImageSrc(url) {
  return String(url || '').trim() || DEFAULT_CHARACTER_IMAGE;
}

async function loadProfileImageUrl(userId) {
  const safeUserId = String(userId || '').trim();
  if (!safeUserId) return DEFAULT_PROFILE_IMAGE;

  if (profileImageCache.has(safeUserId)) {
    return profileImageCache.get(safeUserId);
  }

  const { data, error } = await supabase
    .from('public_profiles')
    .select('id, profile_image_url')
    .eq('id', safeUserId)
    .maybeSingle();

  if (error) {
    console.error('[post-detail] load profile image failed:', error);
    profileImageCache.set(safeUserId, DEFAULT_PROFILE_IMAGE);
    return DEFAULT_PROFILE_IMAGE;
  }

  const imageUrl = getProfileImageSrc(data?.profile_image_url);
  profileImageCache.set(safeUserId, imageUrl);
  return imageUrl;
}

async function loadCharacterImageUrl(userId) {
  const safeUserId = String(userId || '').trim();
  if (!safeUserId) return DEFAULT_CHARACTER_IMAGE;

  if (characterImageCache.has(safeUserId)) {
    return characterImageCache.get(safeUserId);
  }

  const { data, error } = await supabase
    .from('public_profiles')
    .select('id, equipped_character_image_url')
    .eq('id', safeUserId)
    .maybeSingle();

  if (error) {
    console.error('[post-detail] load character image failed:', error);
    characterImageCache.set(safeUserId, DEFAULT_CHARACTER_IMAGE);
    return DEFAULT_CHARACTER_IMAGE;
  }

  const imageUrl = getCharacterImageSrc(data?.equipped_character_image_url);
  characterImageCache.set(safeUserId, imageUrl);
  return imageUrl;
}

function clearProfileAssetCache(userId) {
  const safeUserId = String(userId || '').trim();
  if (!safeUserId) return;

  profileImageCache.delete(safeUserId);
  characterImageCache.delete(safeUserId);
  characterEffectCache.delete(safeUserId);
}

async function refreshAuthorEquipmentIfMine(post) {
  if (!post?.authorId) return;

  const user = await getCurrentUser();
  const currentUserId = String(user?.id || '').trim();
  const authorId = String(post.authorId || '').trim();

  if (!currentUserId || currentUserId !== authorId) return;

  clearProfileAssetCache(currentUserId);
  await renderAuthor(post);
}

async function loadCharacterEffectItemId(userId) {
  const safeUserId = String(userId || '').trim();
  if (!safeUserId) return '';

  if (characterEffectCache.has(safeUserId)) {
    return characterEffectCache.get(safeUserId);
  }

  const { data, error } = await supabase
    .from('public_profiles')
    .select('id, equipped_character_effect_item_id')
    .eq('id', safeUserId)
    .maybeSingle();

  if (error) {
    console.error('[post-detail] load character effect failed:', error);
    characterEffectCache.set(safeUserId, '');
    return '';
  }

  const effectItemId = String(
    data?.equipped_character_effect_item_id || '',
  ).trim();

  characterEffectCache.set(safeUserId, effectItemId);
  return effectItemId;
}

function renderCharacterEffectImg(effectItemId = '') {
  return renderCharacterEffectHtml(
    getCharacterEffectRenderMeta(effectItemId, 'post'),
  );
}

function $(id) {
  return document.getElementById(id);
}

function navigateWithPjax(url) {
  const href = String(url || '').trim();
  if (!href) return;

  const tempLink = document.createElement('a');
  tempLink.href = href;
  tempLink.style.display = 'none';
  document.body.appendChild(tempLink);
  tempLink.click();
  tempLink.remove();
}

function getPostListHref(category = 'home') {
  const normalized = normalizeCategory(category);

  if (normalized === 'home') {
    return './posts-all.html';
  }

  return `./posts-all.html?tab=${encodeURIComponent(normalized)}`;
}

function redirectToPostList(category = 'home') {
  window.location.replace(getPostListHref(category));
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function emitPostAccessState(post, secretPassword = '', postId = post?.id) {
  window.dispatchEvent(
    new CustomEvent('mallin:post-access', {
      detail: {
        postId: Number(postId || 0),
        isAvailable: !!post,
        isPrivate: !!post?.isPrivate,
        isUnlocked: !!post?.isUnlocked,
        secretPassword: String(secretPassword || ''),
      },
    }),
  );
}

/* =========================
  THEME SYNC
========================= */

function normalizeCategory(category) {
  const value = String(category || '')
    .trim()
    .toLowerCase();

  if (value === 'study') return 'study';
  if (value === 'work') return 'work';
  if (value === 'event') return 'event';
  if (value === 'career') return 'career';
  return 'home';
}

function getThemeLogoSrc(category, base = './') {
  const safeBase = String(base || './');

  const map = {
    home: `${safeBase}images/logo-home.png`,
    study: `${safeBase}images/logo-study.png`,
    work: `${safeBase}images/logo-work.png`,
    event: `${safeBase}images/logo-event.png`,
    career: `${safeBase}images/logo-career.png`,
  };

  return map[normalizeCategory(category)] || map.home;
}

function getPageHrefByCategory(category, base = './') {
  const safeBase = String(base || './');
  const normalized = normalizeCategory(category);

  const map = {
    home: `${safeBase}index.html`,
    study: `${safeBase}study.html`,
    work: `${safeBase}work.html`,
    event: `${safeBase}event.html`,
    career: `${safeBase}career.html`,
  };

  return map[normalized] || map.home;
}

function syncThemeByCategory(category) {
  const normalized = normalizeCategory(category);
  const body = document.body;
  if (!body) return;

  body.classList.remove(
    'theme-home',
    'theme-study',
    'theme-work',
    'theme-event',
    'theme-career',
  );
  body.classList.add(`theme-${normalized}`);

  const base = body.dataset.base || './';

  const logoSrc = getThemeLogoSrc(normalized, base);
  const currentHref = getPageHrefByCategory(normalized, base);

  const headerLogo = document.getElementById('siteLogoImg');
  if (headerLogo) {
    headerLogo.src = logoSrc;
  }

  const footerLogo = document.getElementById('footerLogoImg');
  if (footerLogo) {
    footerLogo.src = logoSrc;
  }

  const navLinks = document.querySelectorAll('.site-nav__link');
  navLinks.forEach((link) => {
    link.removeAttribute('aria-current');
    link.classList.remove('is-active');

    const href = link.getAttribute('href') || '';
    if (href === currentHref) {
      link.setAttribute('aria-current', 'page');
      link.classList.add('is-active');
    }
  });

  const listBtn = document.getElementById('postListBtn');
  if (listBtn) {
    // 게시물 상세 페이지의 "목록" 버튼은 게시물 카테고리와 상관없이
    // 항상 전체게시물 페이지의 "전체" 탭으로 이동시킨다.
    listBtn.href = `${base}posts-all.html`;
  }
}

/* =========================
  RENDER
========================= */

function renderTags(tags = []) {
  const wrap = $('postTags');
  if (!wrap) return;

  wrap.innerHTML = (tags || [])
    .map((t) => `<span class="tag">#${escapeHtml(t)}</span>`)
    .join('');
}

async function renderAuthor(post) {
  const authorEl = $('postAuthor');
  if (!authorEl) return;

  const nickname = escapeHtml(post.authorNickname || '익명');
  const privateMark = post.isPrivate
    ? ' <span class="post-author__lock">🔒</span>'
    : '';

  if (post.authorId) {
    const [profileImageUrl, characterImageUrl, characterEffectItemId] =
      await Promise.all([
        loadProfileImageUrl(post.authorId),
        loadCharacterImageUrl(post.authorId),
        loadCharacterEffectItemId(post.authorId),
      ]);
    if (!authorEl.isConnected) return;

    const characterEffectHtml = renderCharacterEffectImg(characterEffectItemId);
    authorEl.innerHTML = `
  <span class="post-author__label">작성자 :</span>
  <span class="post-author__value">
    <a
      class="post-author__avatar-link"
      href="${publicProfileHref(post.authorId)}"
      aria-label="${nickname} 프로필로 이동"
    >
      <img
        class="post-author__avatar"
        src="${escapeHtml(profileImageUrl)}"
        alt="${nickname} 프로필 사진"
      />
    </a>
    <a
      class="post-author__link"
      href="${publicProfileHref(post.authorId)}"
    >${nickname}</a>${privateMark}
    <span class="character-effect-wrap post-author__character-effect-wrap">
  <img
    class="post-author__character character-effect-character"
    src="${escapeHtml(characterImageUrl)}"
    alt="${nickname} 캐릭터"
  />
  ${characterEffectHtml}
</span>
  </span>
`;
    prepareCharacterEffects(authorEl);
    return;
  }

  const characterEffectHtml = '';

  authorEl.innerHTML = `
  <span class="post-author__label">작성자 :</span>
  <span class="post-author__value">
    <img
      class="post-author__avatar"
      src="${escapeHtml(DEFAULT_PROFILE_IMAGE)}"
      alt="${nickname} 프로필 사진"
    />
    <span>${nickname}</span>${privateMark}
    <span class="character-effect-wrap post-author__character-effect-wrap">
  <img
    class="post-author__character character-effect-character"
    src="${escapeHtml(DEFAULT_CHARACTER_IMAGE)}"
    alt="${nickname} 캐릭터"
  />
  ${characterEffectHtml}
</span>
  </span>
`;
  prepareCharacterEffects(authorEl);
}

function formatDateTime(value) {
  if (!value) return '';

  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');

  return `${yyyy}.${mm}.${dd} ${hh}:${mi}`;
}

function isEdited(createdAt, updatedAt) {
  if (!createdAt || !updatedAt) return false;

  const created = new Date(createdAt).getTime();
  const updated = new Date(updatedAt).getTime();

  if (Number.isNaN(created) || Number.isNaN(updated)) return false;

  return updated - created >= 1000;
}

function renderPostDateTime(post) {
  const el = $('postDateTime');
  if (!el) return;

  const createdText = formatDateTime(post.createdAt);
  const updatedText = formatDateTime(post.updatedAt);
  const edited = isEdited(post.createdAt, post.updatedAt);

  if (!createdText) {
    el.textContent = '작성일 : -';
    return;
  }

  if (!edited) {
    el.textContent = `작성일 : ${createdText}`;
    return;
  }

  el.textContent = `작성일 : ${createdText} · 수정됨 (${updatedText})`;
}

function isSafeUrl(url = '') {
  const value = String(url || '').trim();
  if (!value) return false;

  return (
    value.startsWith('http://') ||
    value.startsWith('https://') ||
    value.startsWith('/') ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    value.startsWith('blob:')
  );
}

function isSafeIframeUrl(url = '') {
  const value = String(url || '').trim();
  if (!value) return false;

  try {
    const parsed = new URL(value, window.location.origin);
    const host = parsed.hostname.toLowerCase();

    const allowedHosts = new Set([
      'www.youtube.com',
      'youtube.com',
      'www.youtube-nocookie.com',
      'youtube-nocookie.com',
    ]);

    return allowedHosts.has(host) && parsed.pathname.startsWith('/embed/');
  } catch {
    return false;
  }
}

function sanitizeNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent || '');
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return document.createTextNode('');
  }

  if (
    node.classList?.contains('write-embed__meta') ||
    node.classList?.contains('write-embed__file-desc')
  ) {
    return document.createTextNode('');
  }

  const tag = String(node.tagName || '').toLowerCase();

  const allowedTags = new Set([
    'div',
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'u',
    'blockquote',
    'ul',
    'ol',
    'li',
    'figure',
    'img',
    'video',
    'source',
    'iframe',
    'a',
  ]);

  if (!allowedTags.has(tag)) {
    const frag = document.createDocumentFragment();
    [...node.childNodes].forEach((child) => {
      frag.appendChild(sanitizeNode(child));
    });
    return frag;
  }

  const clean = document.createElement(tag);

  if (tag === 'a') {
    const href = node.getAttribute('href') || '';
    if (isSafeUrl(href)) {
      clean.setAttribute('href', href);
      clean.setAttribute('target', '_blank');
      clean.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.className) clean.className = node.className;
  }

  if (tag === 'img') {
    const src = node.getAttribute('src') || '';
    if (isSafeUrl(src)) clean.setAttribute('src', src);
    clean.setAttribute('alt', node.getAttribute('alt') || '');
    clean.setAttribute('loading', 'lazy');
    if (node.className) clean.className = node.className;
  }

  if (tag === 'video') {
    const src = node.getAttribute('src') || '';
    if (isSafeUrl(src)) clean.dataset.postVideoSrc = withVideoFirstFrame(src.trim());
    const poster = node.getAttribute('poster') || '';
    if (isVideoPosterDataUrl(poster)) clean.dataset.postVideoPoster = poster;
    clean.setAttribute('controls', '');
    clean.setAttribute('playsinline', '');
    clean.setAttribute('preload', 'metadata');
    if (node.className) clean.className = node.className;
  }

  if (tag === 'source') {
    const src = node.getAttribute('src') || '';
    if (isSafeUrl(src)) {
      const isVideoSource = node.parentElement?.localName === 'video';
      if (isVideoSource) clean.dataset.postVideoSrc = withVideoFirstFrame(src.trim());
      else clean.setAttribute('src', src);
    }
    const type = node.getAttribute('type') || '';
    if (type) clean.setAttribute('type', type);
  }

  if (tag === 'iframe') {
    const src = node.getAttribute('src') || '';
    if (!isSafeIframeUrl(src)) {
      return document.createTextNode('');
    }

    clean.setAttribute('src', src);
    clean.setAttribute('loading', 'lazy');
    clean.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    clean.setAttribute(
      'allow',
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
    );
    clean.setAttribute('allowfullscreen', '');

    const title = node.getAttribute('title') || '동영상';
    clean.setAttribute('title', title);

    if (node.className) clean.className = node.className;
  }

  if (
    [
      'div',
      'p',
      'blockquote',
      'figure',
      'ul',
      'ol',
      'li',
      'strong',
      'b',
      'em',
      'i',
      'u',
    ].includes(tag)
  ) {
    if (node.className) clean.className = node.className;
  }

  const mediaId = node.getAttribute?.('data-media-id');
  if (mediaId) clean.setAttribute('data-media-id', mediaId);

  const dataAlign = node.getAttribute?.('data-align');
  if (['left', 'center', 'right'].includes(dataAlign)) {
    clean.setAttribute('data-align', dataAlign);
  }

  [...node.childNodes].forEach((child) => {
    clean.appendChild(sanitizeNode(child));
  });

  return clean;
}

function sanitizeRichHtml(html = '') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html || ''), 'text/html');
  const frag = document.createDocumentFragment();

  [...doc.body.childNodes].forEach((child) => {
    frag.appendChild(sanitizeNode(child));
  });

  const wrap = document.createElement('div');
  wrap.appendChild(frag);
  return wrap.innerHTML;
}

function renderBodyText(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return `<div class="post-body__text"></div>`;

  const looksLikeHtml = /<([a-z][a-z0-9]*)\b[^>]*>/i.test(raw);

  if (!looksLikeHtml) {
    const safe = escapeHtml(raw).replaceAll('\n', '<br />');
    return `<div class="post-body__text">${safe}</div>`;
  }

  return `<div class="post-body__text">${sanitizeRichHtml(raw)}</div>`;
}

function collectEmbeddedMediaIds(body = '') {
  const raw = String(body || '').trim();
  if (!raw) return new Set();

  const parser = new DOMParser();
  const doc = parser.parseFromString(raw, 'text/html');

  return new Set(
    [...doc.querySelectorAll('[data-media-id]')]
      .map((el) => el.getAttribute('data-media-id'))
      .filter(Boolean),
  );
}

function filterStandaloneAttachments(items = [], body = '') {
  const embeddedIds = collectEmbeddedMediaIds(body);

  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item?.id) return true;
    return !embeddedIds.has(String(item.id));
  });
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('`', '&#96;');
}

function shortenUrl(url, max = 72) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (value.length <= max) return value;
  return `${value.slice(0, max)}...`;
}

function renderAttachmentCaption(title, url) {
  const safeTitle = escapeHtml(title || '첨부');
  const safeUrl = escapeAttr(url || '');
  const shortUrl = escapeHtml(shortenUrl(url || ''));

  return `
    <figcaption class="post-attach__caption">
      <strong class="post-attach__name">${safeTitle}</strong>
      <a
        class="post-attach__url"
        href="${safeUrl}"
        target="_blank"
        rel="noopener noreferrer"
        title="${safeUrl}"
      >
        ${shortUrl}
      </a>
    </figcaption>
  `;
}

function renderFileAttachment(title, url) {
  const safeTitle = escapeHtml(title || '첨부');
  const safeUrl = escapeAttr(url || '');
  const shortUrl = escapeHtml(shortenUrl(url || ''));

  return `
    <div class="post-attach post-attach--file">
      <div class="post-attach__file-card">
        <div class="post-attach__file-head">
          <span class="post-attach__file-badge">링크</span>
          <strong class="post-attach__name">${safeTitle}</strong>
        </div>

        <a
          class="post-attach__url"
          href="${safeUrl}"
          target="_blank"
          rel="noopener noreferrer"
          title="${safeUrl}"
        >
          ${shortUrl}
        </a>

        <div class="post-attach__file-actions">
          <a
            class="post-attach__open-btn"
            href="${safeUrl}"
            target="_blank"
            rel="noopener noreferrer"
          >
            열기
          </a>
        </div>
      </div>
    </div>
  `;
}

function renderAttachments(items = []) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return '';

  const rows = list
    .map((item) => {
      const type = String(item?.type || '').trim();
      const title = item?.title || item?.fileName || '첨부';
      const url = String(item?.url || '').trim();

      if (!url) return '';

      const safeUrl = escapeAttr(url);
      const safeTitle = escapeAttr(title);

      if (type === 'image') {
        return `
          <figure class="post-attach post-attach--image">
            <a
              class="post-attach__media-link"
              href="${safeUrl}"
              target="_blank"
              rel="noopener noreferrer"
            >
              <img
                src="${safeUrl}"
                alt="${safeTitle}"
                loading="lazy"
                decoding="async"
              />
            </a>
            ${renderAttachmentCaption(title, url)}
          </figure>
        `;
      }

      if (type === 'video') {
        return `
          <figure class="post-attach post-attach--video">
            <video
              data-post-video-src="${escapeAttr(withVideoFirstFrame(url))}"
              controls
              playsinline
              preload="metadata"
            ></video>
            ${renderAttachmentCaption(title, url)}
          </figure>
        `;
      }

      return renderFileAttachment(title, url);
    })
    .filter(Boolean)
    .join('');

  if (!rows) return '';
  return `<div class="post-attachments">${rows}</div>`;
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
    console.error('[post-detail] get_my_role failed:', error);
    return { isAdmin: false };
  }

  const row = Array.isArray(data) ? data[0] : data;

  return {
    isAdmin: toBoolean(row?.is_admin),
  };
}

async function bindOwnerActions(post) {
  const actionWrap = $('postOwnerActions');
  const editBtn = $('postEditBtn');
  const deleteBtn = $('postDeleteBtn');

  if (!actionWrap || !editBtn || !deleteBtn) return;

  editBtn.hidden = true;
  deleteBtn.hidden = true;
  editBtn.disabled = true;
  deleteBtn.disabled = true;

  try {
    const [user, role] = await Promise.all([getCurrentUser(), getMyRole()]);
    if (!actionWrap.isConnected) return;

    const isOwner =
      !!user && !!post?.authorId && String(user.id) === String(post.authorId);
    const isAdmin = !!role?.isAdmin;
    const canDelete = isOwner || isAdmin;
    const canEdit = isOwner;

    if (canEdit) {
      editBtn.hidden = false;
      editBtn.disabled = false;
      editBtn.onclick = () => {
        navigateWithPjax(`./write.html?edit=${encodeURIComponent(post.id)}`);
      };
    }

    if (canDelete) {
      deleteBtn.hidden = false;
      deleteBtn.disabled = false;

      deleteBtn.onclick = async () => {
        const ok = window.confirm(
          canEdit
            ? '이 게시물을 삭제할까? 삭제하면 댓글도 함께 삭제돼.'
            : '관리자 권한으로 이 게시물을 삭제할까? 삭제하면 댓글도 함께 삭제돼.',
        );
        if (!ok) return;

        deleteBtn.disabled = true;
        editBtn.disabled = true;

        const { error } = await supabase
          .from('posts')
          .delete()
          .eq('id', post.id);

        if (error) {
          console.error('[post-detail] delete failed:', error);
          alert('게시물 삭제에 실패했어.');
          deleteBtn.disabled = false;
          if (!editBtn.hidden) editBtn.disabled = false;
          return;
        }

        alert('게시물이 삭제됐어.');
        redirectToPostList(post.category);
      };
    }
  } catch (err) {
    console.error('[post-detail] owner action bind failed:', err);
  }
}

function showSecretBox(show) {
  const box = $('postSecretBox');
  if (!box) return;
  box.hidden = !show;
}

function setSecretMessage(text, isError = false) {
  const msg = $('postSecretMsg');
  if (!msg) return;
  msg.textContent = text;
  msg.style.color = isError ? '#d93025' : 'var(--color-text-sub)';
}

let postVideoListeners;

function renderLockedState() {
  postVideoListeners?.abort();
  const bodyEl = $('postBody');
  const attachWrap = $('postAttachments');

  showSecretBox(true);

  if (bodyEl) {
    bodyEl.innerHTML = `<p class="post-body__hint">비밀번호를 입력해야 본문을 볼 수 있어.</p>`;
  }

  if (attachWrap) {
    attachWrap.innerHTML = '';
  }
}

function renderUnlockedState(post) {
  postVideoListeners?.abort();
  const listeners = new AbortController();
  postVideoListeners = listeners;
  window.addEventListener('mallin:before-pjax-swap', () => listeners.abort(), {
    once: true,
    signal: listeners.signal,
  });
  const bodyEl = $('postBody');
  const attachWrap = $('postAttachments');
  let storedPreviewsRequest;
  const getStoredPoster = post.isPrivate ? undefined : async (videoUrl) => {
    storedPreviewsRequest ||= supabase.rpc('get_post_video_previews', { p_post_id: post.id })
      .then(({ data, error }) => {
        if (error) throw error;
        return new Map((data || []).map((row) => [row.video_url, row.poster_data_url]));
      });
    const previews = await storedPreviewsRequest;
    return previews.get(videoUrl) || '';
  };

  showSecretBox(false);

  if (bodyEl) {
    bodyEl.innerHTML = renderBodyText(post.body || '');
    bindPostVideoPreviews(bodyEl, listeners.signal, getStoredPoster);
  }

  if (attachWrap) {
    const restAttachments = filterStandaloneAttachments(
      post.mediaItems || [],
      post.body || '',
    );

    attachWrap.innerHTML = renderAttachments(restAttachments);
    bindPostVideoPreviews(attachWrap, listeners.signal, getStoredPoster);
  }
}

function updateReactionMemberLinks(post, secretPassword) {
  const canRead = !post.isPrivate || post.isUnlocked;
  rememberReactionPostSecret(post.id, post.isPrivate && canRead ? secretPassword : null);

  document.querySelectorAll('[data-post-reaction-members]').forEach((link) => {
    if (!canRead) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
      return;
    }

    const params = new URLSearchParams({
      id: String(post.id),
      type: link.dataset.postReactionMembers,
    });
    link.href = `./post-reaction-members.html?${params}`;
    link.removeAttribute('aria-disabled');
  });
}

function bindCommentShortcut() {
  const link = $('postCommentsLink');
  const comments = $('postCommentsSection');
  if (!link || !comments) return;

  link.addEventListener('click', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    event.preventDefault();
    $('postCommentsTitle')?.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    comments.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth' });
  });
}

function applyPost(post, secretPassword = null) {
  syncThemeByCategory(post.category || 'home');

  const titleEl = $('postTitle');
  const excerptEl = $('postExcerpt');
  const categoryEl = $('postCategory');
  const viewsEl = $('postViews');
  const reactionMetaEl = $('postReactionMeta');
  const commentMetaEl = $('postCommentMeta');

  if (titleEl) titleEl.textContent = post.title || '';
  if (excerptEl) excerptEl.textContent = post.excerpt || '';

  if (categoryEl) {
    categoryEl.textContent = post.isPrivate
      ? `${post.category || ''} · 비밀글`
      : post.category || '';
  }

  if (viewsEl) {
    viewsEl.textContent = String(getDisplayViews(post));
  }

  if (reactionMetaEl) {
    reactionMetaEl.textContent = String(Number(post.totalReactionsCount || 0));
  }

  if (commentMetaEl) {
    commentMetaEl.textContent =
      post.isPrivate && !post.isUnlocked
        ? '비공개'
        : String(Number(post.commentCount || 0));
  }

  renderPostDateTime(post);
  syncBookmarkButton(post);
  renderTags(post.tags);
  updateReactionMemberLinks(post, secretPassword);

  if (post.isPrivate && !post.isUnlocked) {
    renderLockedState();
  } else {
    renderUnlockedState(post);
  }

  document.title = `${post.title} | 말린오이닷컴`;
  emitPostAccessState(post, secretPassword);

  const previousActions = $('postSafetyActions');
  const currentActions = previousActions?.cloneNode(false);
  if (currentActions) previousActions.replaceWith(currentActions);
  void Promise.all([renderAuthor(post), bindOwnerActions(post), mountCommunityActions(currentActions, {
    authorId: post.authorId,
    kind: 'post',
    compact: true,
    id: post.isPrivate && !post.isUnlocked ? null : post.id,
    secretPassword,
    onBlock: () => redirectToPostList(post.category),
  })]).catch((error) => console.error('[post-detail] post extras failed:', error));
}

let shareToastTimer = null;

async function openPostShareSheet(data) {
  try {
    const bridge = window.webkit?.messageHandlers?.mallinoiSite;
    if (window.__MALLINOI_SITE_NATIVE_SHARE__ === true && typeof bridge?.postMessage === 'function') {
      return (await bridge.postMessage({ action: 'sharePost', ...data })) === true;
    }
    if (typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare === 'function' && !navigator.canShare(data)) return false;

    await navigator.share(data);
    return true;
  } catch (error) {
    // Closing the share sheet is a completed interaction and should not copy anything.
    return error?.name === 'AbortError';
  }
}

function copyWithTextarea(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);

  try {
    return document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

async function copyPostUrl(shareUrl) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareUrl);
      return true;
    } catch (error) {
      console.warn('[post-detail] clipboard API failed, trying fallback:', error);
    }
  }

  return copyWithTextarea(shareUrl);
}

function showShareToast(message) {
  let toast = document.getElementById('postShareToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'postShareToast';
    toast.className = 'post-share-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  requestAnimationFrame(() => toast.classList.add('is-visible'));
  window.clearTimeout(shareToastTimer);
  shareToastTimer = window.setTimeout(() => {
    toast.classList.remove('is-visible');
  }, 2400);
}

function bindShareButton(button, post) {
  const id = String(post.id ?? '');
  if (!button || !/^[1-9]\d*$/.test(id)) return;

  const data = {
    title: (post.isPrivate ? '' : post.title.trim()) || '말린오이닷컴',
    url: `https://mallin-oi.com/post.html?id=${id}`,
  };
  button.disabled = false;
  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (await openPostShareSheet(data) || !button.isConnected) return;
      const copied = await copyPostUrl(data.url);
      if (!button.isConnected) return;
      showShareToast(
        copied
          ? '게시물 링크가 복사됐어.'
          : '링크 복사에 실패했어. 주소창의 링크를 직접 복사해줘.',
      );
    } catch (error) {
      console.error('[post-detail] copy post URL failed:', error);
      if (button.isConnected) showShareToast('링크 복사에 실패했어. 주소창의 링크를 직접 복사해줘.');
    } finally {
      button.disabled = false;
    }
  };
}

let postSaveListeners;

function syncBookmarkButton(post) {
  postSaveListeners?.abort();
  const button = $('postOfflineSaveBtn');
  if (!button) return;

  button.hidden = post.isPrivate;
  button.onclick = null;
  button.removeAttribute('aria-haspopup');
  if (post.isPrivate) return;

  const listeners = new AbortController();
  postSaveListeners = listeners;
  let userId = null;
  let saved = false;
  let ready = false;
  let busy = false;
  let latestCheck = 0;
  const isActive = () => !listeners.signal.aborted && button.isConnected;

  function render() {
    button.disabled = !ready || busy;
    button.setAttribute('aria-pressed', String(saved));
    button.setAttribute('aria-label', saved ? '게시글 저장 취소' : '게시글 저장');
    button.classList.toggle('is-active', saved);
  }

  async function syncPressedState() {
    const check = ++latestCheck;
    ready = false;
    render();
    try {
      const user = await getCurrentUser();
      const nextUserId = user?.id || null;
      const nextSaved = nextUserId ? await isPostBookmarked(nextUserId, post.id) : false;
      if (!isActive() || check !== latestCheck) return;
      userId = nextUserId;
      saved = nextSaved;
      ready = true;
    } catch (error) {
      if (!isActive() || check !== latestCheck) return;
      console.warn('[post-detail] bookmark status failed:', error);
      // Let a later tap retry the status query rather than guessing whether it is saved.
      ready = true;
      userId = null;
      saved = false;
    } finally {
      if (isActive() && check === latestCheck) render();
    }
  }

  window.addEventListener('auth-changed', syncPressedState, { signal: listeners.signal });
  document.addEventListener(postBookmarksChanged, (event) => {
    if (!busy && event.detail?.userId === userId) void syncPressedState();
  }, { signal: listeners.signal });
  window.addEventListener('mallin:before-pjax-swap', () => listeners.abort(), {
    once: true,
    signal: listeners.signal,
  });

  button.onclick = async () => {
    if (busy || !ready) return;
    busy = true;
    render();
    try {
      const user = await getCurrentUser();
      if (!isActive()) return;
      if (!user) {
        if (getAuthStatus() === 'anonymous') await requireLogin();
        else showShareToast('로그인 정보를 확인하고 있어. 다시 시도해줘.');
        return;
      }
      if (user.id !== userId) {
        userId = user.id;
        saved = await isPostBookmarked(userId, post.id);
      }
      if (!isActive()) return;
      const previous = saved;
      saved = !previous;
      render();
      try {
        if (saved) await savePostBookmark(user.id, post.id);
        else await removePostBookmark(user.id, post.id);
      } catch (error) {
        saved = previous;
        throw error;
      }
      if (isActive()) showShareToast(saved ? '게시글을 저장했어.' : '게시글 저장을 취소했어.');
    } catch (error) {
      console.warn('[post-detail] bookmark update failed:', error);
      if (isActive()) showShareToast('저장 상태를 바꾸지 못했어. 다시 시도해줘.');
    } finally {
      busy = false;
      if (isActive()) void syncPressedState();
    }
  };
  void syncPressedState();
}

export async function initPostDetail({ isNavigationCurrent = () => true } = {}) {
  const bodyEl = document.getElementById('postBody');
  if (!bodyEl) return;

  bindCommentShortcut();

  const shareButton = $('postShareBtn');
  if (shareButton) {
    shareButton.disabled = true;
    shareButton.onclick = null;
  }

  const sp = new URLSearchParams(window.location.search);
  const postId = sp.get('id');

  if (!postId) {
    alert('잘못된 접근이야. 전체 게시물로 이동할게.');
    redirectToPostList('home');
    return;
  }

  const rememberedSecret = getReactionPostSecret(postId);
  let post;
  try {
    post = await loadPostById(postId, rememberedSecret, { includeCommentCount: false });
  } catch (error) {
    if (bodyEl.isConnected && isNavigationCurrent()) emitPostAccessState(null, '', postId);
    throw error;
  }
  if (!bodyEl.isConnected || !isNavigationCurrent()) return;

  if (!post) {
    emitPostAccessState(null, '', postId);
    alert('지금 볼 수 없는 글이야. 전체 게시물로 이동할게.');
    redirectToPostList('home');
    return;
  }

  let activePost = post;
  applyPost(post, post.isPrivate && post.isUnlocked ? rememberedSecret : null);
  bindShareButton(shareButton, post);
  void incrementPostView(post.id).then((newViews) => {
    if (!bodyEl.isConnected || !Number.isFinite(newViews)) return;
    const views = Math.max(getDisplayViews(activePost), newViews);
    activePost = { ...activePost, views };
    const viewsEl = $('postViews');
    if (viewsEl) viewsEl.textContent = String(views);
  }).catch((error) => console.error('[post-detail] view count failed:', error));

  const disposeEquipmentListener = listenEquipmentChanged(async (detail = {}) => {
    if (!bodyEl.isConnected) return;
    const user = await getCurrentUser();
    if (!bodyEl.isConnected) return;
    const currentUserId = String(user?.id || '').trim();
    const changedUserId = String(detail?.userId || '').trim();

    if (!currentUserId) return;
    if (changedUserId && changedUserId !== currentUserId) return;

    await refreshAuthorEquipmentIfMine(activePost);
  });
  window.addEventListener('mallin:before-pjax-swap', disposeEquipmentListener, { once: true });

  const secretForm = $('postSecretForm');
  const secretInput = $('postSecretPassword');

  if (secretForm && secretInput) {
    secretInput.value = '';

    secretForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const pw = secretInput.value.trim();
      if (!pw) {
        setSecretMessage('비밀번호를 입력해줘.', true);
        secretInput.focus();
        return;
      }

      setSecretMessage('확인 중...');

      try {
        const unlockedPost = await loadPostById(postId, pw, { includeCommentCount: false });
        if (!bodyEl.isConnected) return;

        if (!unlockedPost) {
          setSecretMessage('게시물을 찾지 못했어.', true);
          return;
        }

        if (unlockedPost.isPrivate && !unlockedPost.isUnlocked) {
          setSecretMessage('비밀번호가 일치하지 않아.', true);
          secretInput.focus();
          return;
        }

        secretInput.value = '';
        setSecretMessage('');
        activePost = { ...unlockedPost, views: Math.max(getDisplayViews(activePost), getDisplayViews(unlockedPost)) };
        applyPost(activePost, pw);
      } catch (error) {
        console.error('[post-detail] unlock failed:', error);
        setSecretMessage('비밀번호 확인 중 오류가 발생했어.', true);
      }
    });
  }
}
