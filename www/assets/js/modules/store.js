import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { acknowledgeRelatedPage } from './notification-visit.js';
import {
  configureBgmPlaybackSession,
  isBgmPlaybackForeground,
  releaseSiteMediaSession,
} from './bgm-audio-session.js';

let STORE_ITEMS;
let getFeaturedStoreItems;
let getHomeStoreThumbImagePath;
let getStoreItemById;
let getStoreItemDetailHref;
let getSkinParentRequirementByStoreItemId;
let getCharacterEffectRenderMeta;
let prepareCharacterEffects;
let renderCharacterEffectHtml;

function getRuntimeVersion() {
  return encodeURIComponent(String(window.__SITE_VERSION__ || 'dev').trim());
}

function importVersioned(path) {
  return import(`${path}?v=${getRuntimeVersion()}`);
}

async function ensureStoreDeps() {
  if (
    STORE_ITEMS &&
    getFeaturedStoreItems &&
    getHomeStoreThumbImagePath &&
    getStoreItemById &&
    getStoreItemDetailHref &&
    getCharacterEffectRenderMeta &&
    prepareCharacterEffects &&
    renderCharacterEffectHtml
  ) {
    return;
  }

  const [storeDataModule, characterEffectsModule] = await Promise.all([
    importVersioned('./store-data.js'),
    importVersioned('./character-effects.js'),
  ]);

  STORE_ITEMS = storeDataModule.STORE_ITEMS;
  getFeaturedStoreItems = storeDataModule.getFeaturedStoreItems;
  getHomeStoreThumbImagePath = storeDataModule.getHomeStoreThumbImagePath;
  getStoreItemById = storeDataModule.getStoreItemById;
  getStoreItemDetailHref = storeDataModule.getStoreItemDetailHref;
  getSkinParentRequirementByStoreItemId =
    storeDataModule.getSkinParentRequirementByStoreItemId;
  getCharacterEffectRenderMeta =
    storeDataModule.getCharacterEffectRenderMeta;
  prepareCharacterEffects =
    characterEffectsModule.prepareCharacterEffects;
  renderCharacterEffectHtml =
    characterEffectsModule.renderCharacterEffectHtml;
}

async function loadStoreAccount() {
  const [{ supabase }, { getCurrentUser, getAuthStatus, loginHref }] = await Promise.all([
    import('./supabase-client.js'),
    import('./auth-store.js'),
  ]);
  return { supabase, getCurrentUser, getAuthStatus, loginHref };
}

const HOME_STORE_MOBILE_BREAKPOINT = 768;
const HOME_STORE_DESKTOP_VISIBLE = 5;
const HOME_STORE_MOBILE_VISIBLE = 1;
const HOME_STORE_AUTOPLAY_MS = 5000;
let homeStoreCleanup = null;
let storeAccountCleanup = null;
const STORE_ACCOUNT_TIMEOUT_MS = 12_000;
const STORE_ACCOUNT_RETRY_MS = 1500;
const MALLIN_SHINY_FRAME_ITEM_ID = 'BF-02';
const STORE_MALLIN_SHINY_SPARKLE_COUNT = 4;
let storeItemPreviewAudio = null;
let storeItemPreviewCleanupController = null;
let storeItemPreviewHasControl = false;

const STORE_BGM_PREVIEW_EVENT = 'mallin:store-bgm-preview';
const BEFORE_PJAX_SWAP_EVENT = 'mallin:before-pjax-swap';
function $(selector) {
  return document.querySelector(selector);
}

function $all(selector) {
  return Array.from(document.querySelectorAll(selector));
}

function formatPrice(price) {
  return `${Number(price || 0).toLocaleString('ko-KR')} 🥒`;
}

function getPurchaseConfirmMessage(item = {}) {
  const itemName = String(item?.name || '이 품목').trim();
  const price = Math.max(0, Number(item?.price || 0));

  const last = itemName.at(-1);
  const particle = /[가-힣]/.test(last) && (last.charCodeAt(0) - 0xac00) % 28 === 0 ? '를' : '을';
  if (price === 0) {
    return `${itemName}${particle} 무료로 받을까?`;
  }

  return `${itemName}${particle} ${price.toLocaleString('ko-KR')}피클로 구매할까?`;
}

function escapeAttribute(value = '') {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function updateStoreItemBgmPreviewUi(isPlaying = false, itemName = 'BGM') {
  const btn = $('#storeItemBgmPreviewBtn');
  if (!btn) return;

  const statusEl = btn.querySelector('.store-item-preview__bgm-status');

  btn.classList.toggle('is-playing', isPlaying);
  btn.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
  btn.setAttribute(
    'aria-label',
    isPlaying ? `${itemName} 미리듣기 정지` : `${itemName} 미리듣기 재생`,
  );

  if (statusEl) {
    statusEl.textContent = isPlaying ? '재생 중' : '미리듣기';
  }
}

function notifyStoreItemBgmPreview(state) {
  if (state === 'start') {
    if (storeItemPreviewHasControl) return;
    storeItemPreviewHasControl = true;
  } else {
    if (!storeItemPreviewHasControl) return;
    storeItemPreviewHasControl = false;
  }

  window.dispatchEvent(
    new CustomEvent(STORE_BGM_PREVIEW_EVENT, {
      detail: { state },
    }),
  );
}

function destroyStoreItemBgmPreview({ resetTime = true } = {}) {
  if (storeItemPreviewCleanupController) {
    storeItemPreviewCleanupController.abort();
    storeItemPreviewCleanupController = null;
  }

  if (storeItemPreviewAudio) {
    try {
      storeItemPreviewAudio.pause();
    } catch (error) {
      console.warn('[store] bgm preview pause failed:', error);
    }

    if (resetTime) {
      try {
        storeItemPreviewAudio.currentTime = 0;
      } catch (error) {
        console.warn('[store] bgm preview currentTime reset failed:', error);
      }
    }

    try {
      storeItemPreviewAudio.removeAttribute('src');
      storeItemPreviewAudio.load();
    } catch (error) {
      console.warn('[store] bgm preview unload failed:', error);
    }

    storeItemPreviewAudio = null;
  }

  notifyStoreItemBgmPreview('stop');
  updateStoreItemBgmPreviewUi(false);
}

function bindStoreItemBgmPreview(item) {
  destroyStoreItemBgmPreview();

  const btn = $('#storeItemBgmPreviewBtn');
  const audioPath = String(item?.previewAudioPath || '').trim();

  if (!btn || item?.category !== 'bgm' || !audioPath) return;

  const audio = new Audio(audioPath);
  audio.preload = 'metadata';
  storeItemPreviewAudio = audio;
  storeItemPreviewHasControl = false;

  const cleanupController = new AbortController();
  const { signal } = cleanupController;
  storeItemPreviewCleanupController = cleanupController;

  const stopPreview = () => {
    destroyStoreItemBgmPreview();
  };
  let backgroundPaused = false;
  let backgroundPosition = null;
  let resumeAfterBackground = false;
  let wantsPlayback = false;
  let hasStarted = false;
  let playRequest = 0;

  const stopPlayback = () => {
    wantsPlayback = false;
    hasStarted = false;
    resumeAfterBackground = false;
    playRequest += 1;
    try {
      audio.pause();
      audio.currentTime = 0;
      backgroundPosition = null;
    } catch (error) {
      console.warn('[store] bgm preview stop failed:', error);
    }
    notifyStoreItemBgmPreview('stop');
    updateStoreItemBgmPreviewUi(false, item.name);
  };

  const pausePreviewForBackground = () => {
    if (!backgroundPaused) {
      if (audio.readyState > 0 || backgroundPosition === null) {
        backgroundPosition = Math.max(0, Number(audio.currentTime) || 0);
      }
      resumeAfterBackground = resumeAfterBackground || (hasStarted && !audio.ended);
      backgroundPaused = true;
      wantsPlayback = false;
      hasStarted = false;
      playRequest += 1;
    }
    audio.pause();
    if (audio.getAttribute('src')) {
      audio.removeAttribute('src');
      audio.load();
    }
    // Keep the preview's suspension of personal BGM until it resumes or is stopped.
    if (!resumeAfterBackground) notifyStoreItemBgmPreview('stop');
    updateStoreItemBgmPreviewUi(false, item.name);
    if (!isBgmPlaybackForeground()) releaseSiteMediaSession(window);
  };

  audio.addEventListener('play', () => {
    if (!isBgmPlaybackForeground() || backgroundPaused) {
      pausePreviewForBackground();
      return;
    }
    if (!wantsPlayback) {
      audio.pause();
      return;
    }
    hasStarted = true;
    updateStoreItemBgmPreviewUi(true, item.name);
  }, { signal });

  audio.addEventListener('pause', () => {
    updateStoreItemBgmPreviewUi(false, item.name);
  }, { signal });

  audio.addEventListener('ended', () => {
    if (!backgroundPaused) stopPlayback();
  }, { signal });

  const startPlayback = async ({ resumeBackground = false } = {}) => {
    if (storeItemPreviewAudio !== audio || signal.aborted || !isBgmPlaybackForeground()) return;
    if (resumeBackground && (!resumeAfterBackground || !backgroundPaused)) return;
    if (!resumeBackground) resumeAfterBackground = false;

    const request = ++playRequest;
    const position = backgroundPosition ?? 0;
    backgroundPaused = false;
    wantsPlayback = true;
    notifyStoreItemBgmPreview('start');
    const playbackIsCurrent = () => request === playRequest && !signal.aborted &&
      isBgmPlaybackForeground() && !backgroundPaused && wantsPlayback;

    try {
      configureBgmPlaybackSession(window);
      if (!audio.getAttribute('src')) audio.src = audioPath;
      try {
        audio.currentTime = position;
      } catch {
        audio.addEventListener('loadedmetadata', () => {
          if (!signal.aborted && request === playRequest) audio.currentTime = position;
        }, { once: true, signal });
      }

      try {
        await audio.play();
      } catch (error) {
        if (!resumeBackground || !playbackIsCurrent() ||
            !['AbortError', 'NotAllowedError'].includes(error?.name)) throw error;
        // Older native builds dispatch foreground before lifting WebKit media suspension.
        await new Promise(resolve => setTimeout(resolve, 100));
        if (!playbackIsCurrent()) return;
        await audio.play();
      }
      if (!playbackIsCurrent()) {
        if (!signal.aborted && (!isBgmPlaybackForeground() || backgroundPaused)) {
          pausePreviewForBackground();
        } else if (signal.aborted || !wantsPlayback) {
          audio.pause();
        }
        return;
      }
      hasStarted = true;
      resumeAfterBackground = false;
      backgroundPosition = null;
      updateStoreItemBgmPreviewUi(true, item.name);
    } catch (error) {
      if (!playbackIsCurrent()) return;
      console.error('[store] bgm preview play failed:', error);
      wantsPlayback = false;
      hasStarted = false;
      resumeAfterBackground = false;
      notifyStoreItemBgmPreview('stop');
      updateStoreItemBgmPreviewUi(false, item.name);
    }
  };

  btn.addEventListener('click', () => {
    if (storeItemPreviewAudio !== audio || !isBgmPlaybackForeground()) return;
    if (!audio.paused || (wantsPlayback && !hasStarted)) stopPlayback();
    else void startPlayback();
  }, { signal });

  const resumePreviewForForeground = () => {
    if (!resumeAfterBackground || !backgroundPaused || !isBgmPlaybackForeground()) return;
    const request = playRequest;
    setTimeout(() => {
      if (request !== playRequest || signal.aborted) return;
      void startPlayback({ resumeBackground: true });
    }, 0);
  };

  window.addEventListener('pagehide', stopPreview, { signal });
  window.addEventListener('beforeunload', stopPreview, { signal });
  window.addEventListener('popstate', stopPreview, { signal });
  window.addEventListener(BEFORE_PJAX_SWAP_EVENT, stopPreview, { signal });
  window.addEventListener('mallin:app-backgrounded', pausePreviewForBackground, { signal });
  window.addEventListener('mallin:app-foregrounded', resumePreviewForForeground, { signal });
  window.addEventListener('mallin:personal-bgm-play', event => {
    if (event.detail?.state !== 'request' || !storeItemPreviewHasControl) return;
    stopPlayback();
  }, { signal });

  document.addEventListener(
    'visibilitychange',
    () => {
      if (!isBgmPlaybackForeground()) pausePreviewForBackground();
      else resumePreviewForForeground();
    },
    { signal },
  );
  if (!isBgmPlaybackForeground()) pausePreviewForBackground();
}

function getCategoryLabel(category, item = null) {
  if (category === 'emoticon') return '이모티콘';
  if (category === 'character') return '캐릭터';
  if (category === 'skin') return '스킨';
  if (category === 'bgm') return 'BGM';
  if (category === 'cha-effects') return '캐릭터효과';

  if (category === 'profile') {
    if (item?.itemType === 'profile-frame') return '프로필테두리';
    return '프로필배경';
  }

  return '기타';
}

function isMallinShinyProfileFrame(item = {}) {
  return (
    item?.itemType === 'profile-frame' &&
    String(item?.id || '').trim() === MALLIN_SHINY_FRAME_ITEM_ID
  );
}

function renderMallinShinyFrameMotion() {
  return `
    <span class="store-profile-frame-motion" aria-hidden="true">
      ${Array.from(
        { length: STORE_MALLIN_SHINY_SPARKLE_COUNT },
        () => '<span class="store-profile-frame-motion__sparkle"></span>',
      ).join('')}
    </span>
  `;
}

function renderMallinShinyFrameImage({
  src = '',
  alt = '',
  imageClass = '',
  variant = 'preview',
} = {}) {
  return `
    <span class="store-mallin-shiny-frame store-mallin-shiny-frame--${variant}">
      <img
        class="${imageClass}"
        src="${escapeAttribute(src)}"
        alt="${escapeAttribute(alt)}"
        loading="lazy"
      />
      ${renderMallinShinyFrameMotion()}
    </span>
  `;
}

function renderStoreThumb(item, imagePath) {
  if (item.thumbImagePath) {
    if (item.category === 'cha-effects') {
      const effect = getCharacterEffectRenderMeta(item.id, 'thumbnail');

      return `
        <span class="character-effect-wrap store-card__effect-stage" aria-label="${item.name}">
          <img
            class="store-card__effect-character character-effect-character"
            src="${escapeAttribute(imagePath)}"
            alt=""
            loading="lazy"
          />
          ${renderCharacterEffectHtml(effect)}
        </span>
      `;
    }

    if (item.category === 'bgm') {
      return `
        <div class="store-bgm-thumb" aria-hidden="true">
          <img
            class="store-bgm-thumb__image"
            src="${escapeAttribute(imagePath)}"
            alt="${item.name}"
            loading="lazy"
          />
        </div>
      `;
    }

    if (isMallinShinyProfileFrame(item)) {
      return renderMallinShinyFrameImage({
        src: imagePath,
        alt: item.name,
        imageClass: 'store-card__thumb-image',
        variant: 'thumb',
      });
    }

    return `
      <img
        class="store-card__thumb-image"
        src="${escapeAttribute(imagePath)}"
        alt="${item.name}"
        loading="lazy"
      />
    `;
  }

  return item.icon || '';
}

function renderStoreCard(item, { compact = false, detailHref = getStoreItemDetailHref(item.id) } = {}) {
  const cardClassName = compact
    ? 'store-card store-card--compact'
    : 'store-card';
  const hasHomeThumbnail = compact && Boolean(item.thumbImagePath);
  const originalImagePath = item.category === 'cha-effects'
    ? './images/characters/cucumber.png'
    : item.thumbImagePath;
  const imagePath = hasHomeThumbnail ? getHomeStoreThumbImagePath(item) : originalImagePath;
  const thumbState = hasHomeThumbnail ? ' data-store-thumb-state="loading"' : '';
  const thumbFallback = hasHomeThumbnail && imagePath !== originalImagePath
    ? ` data-store-thumb-original="${escapeAttribute(originalImagePath)}"`
    : '';
  const thumbStatus = hasHomeThumbnail ? `
        <span class="store-card__thumb-status" aria-hidden="true">
          <img src="./images/loading/mypage.webp" alt="" width="40" height="40" decoding="async" />
          <span>방울토마토리토가 상품을 꺼내는 중이야</span>
        </span>` : '';

  return `
    <article class="${cardClassName}" id="item-${item.id}">
      <a class="store-card__thumb" href="${escapeAttribute(detailHref)}" aria-label="${escapeAttribute(item.name)} 상품 보러가기"${thumbState}${thumbFallback}>${renderStoreThumb(item, imagePath)}${thumbStatus}</a>
      <div class="store-card__body">
        <div class="store-card__top">
          <span class="store-card__badge">${item.badge}</span>
          <span class="store-card__state">${item.state}</span>
        </div>

                <h3 class="store-card__title">${item.name}</h3>
        <p class="store-card__desc">${item.description}</p>

        <p class="store-card__price">${formatPrice(item.price)}</p>

        <div class="store-card__actions">
          <a class="store-card__btn store-card__btn--primary" href="${escapeAttribute(detailHref)}">
            보러가기
          </a>
        </div>
      </div>
    </article>
  `;
}

async function decodeStoreThumbnail(image) {
  try {
    await image.decode();
    return image.naturalWidth > 0;
  } catch {
    return false;
  }
}

async function prepareHomeStoreThumbnail(thumb, signal) {
  const [image, ...effectImages] = thumb.querySelectorAll(
    'img[src]:not(.store-card__thumb-status img)',
  );
  if (!image) return;

  image.loading = 'eager';
  const effects = Promise.all(effectImages.map(async (effectImage) => {
    effectImage.loading = 'eager';
    if (!(await decodeStoreThumbnail(effectImage)) && !signal.aborted) effectImage.remove();
  }));
  let ready = await decodeStoreThumbnail(image);
  const originalSrc = thumb.dataset.storeThumbOriginal;
  if (!ready && originalSrc && !signal.aborted) {
    image.src = originalSrc;
    ready = await decodeStoreThumbnail(image);
  }
  await effects;
  if (signal.aborted) return;
  if (!ready) {
    thumb.querySelector('.store-card__thumb-status span').textContent = '상품 이미지를 불러오지 못했어';
  }
  thumb.dataset.storeThumbState = ready ? 'ready' : 'failed';
}

function initHomeStoreSection() {
  const preloadFeaturedImages = Boolean(document.documentElement?.dataset?.homeLaunch);
  homeStoreCleanup?.();
  homeStoreCleanup = null;

  const trackEl = $('#storeFeaturedGrid');
  const viewportEl = $('#storeFeaturedViewport');
  const prevBtn = $('#storePrevBtn');
  const nextBtn = $('#storeNextBtn');
  const statusEl = $('#storeFeaturedStatus');

  if (!trackEl || !viewportEl || !prevBtn || !nextBtn || !statusEl) return;

  const items = getFeaturedStoreItems(15);
  trackEl.innerHTML = items
    .map((item) => renderStoreCard(item, { compact: true }))
    .join('');
  prepareCharacterEffects(trackEl);

  const cardEls = Array.from(trackEl.querySelectorAll('.store-card'));
  if (!cardEls.length) {
    trackEl.innerHTML = '<p class="section-note">등록된 상품이 아직 없어.</p>';
    prevBtn.disabled = nextBtn.disabled = true;
    return;
  }

  let visibleCount = getVisibleCount();
  let viewportWidth = viewportEl.getBoundingClientRect().width;
  let cardStride = getCardOffset(1) - getCardOffset(0);
  let currentStep = 0;
  let autoTimer = null;
  let gesture = null;
  let hasCardFocus = false;
  let suppressClickUntil = 0;
  const controller = new AbortController();
  const { signal } = controller;
  const requestedThumbnails = new WeakSet();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function getVisibleCount() {
    return window.innerWidth <= HOME_STORE_MOBILE_BREAKPOINT
      ? HOME_STORE_MOBILE_VISIBLE
      : HOME_STORE_DESKTOP_VISIBLE;
  }

  function getStepCount() {
    return Math.ceil(cardEls.length / visibleCount);
  }

  function getStartIndex(step = currentStep) {
    if (visibleCount === HOME_STORE_MOBILE_VISIBLE) {
      return step;
    }

    return step * visibleCount;
  }

  function getCardOffset(index) {
    const card = cardEls[index] || cardEls[0];
    // 카드의 좌표를 트랙 기준으로 계산해야 초기 스타일 로딩과 소수점 너비에 영향을 받지 않는다.
    return card.getBoundingClientRect().left - trackEl.getBoundingClientRect().left;
  }

  function updateStatus() {
    const stepCount = getStepCount();
    statusEl.textContent = `${currentStep + 1} / ${stepCount}`;
  }

  function updateButtons() {
    const disabled = getStepCount() <= 1;
    prevBtn.disabled = disabled;
    nextBtn.disabled = disabled;
  }

  function prepareNearbyThumbnails() {
    const stepCount = getStepCount();
    for (const offset of [0, 1, -1]) {
      const step = (currentStep + offset + stepCount) % stepCount;
      const start = getStartIndex(step);
      for (const card of cardEls.slice(start, start + visibleCount)) {
        const thumb = card.querySelector('[data-store-thumb-state="loading"]');
        if (!thumb || requestedThumbnails.has(thumb)) continue;
        requestedThumbnails.add(thumb);
        void prepareHomeStoreThumbnail(thumb, signal);
      }
    }
  }

  function updateSlider({ animate = true } = {}) {
    prepareNearbyThumbnails();
    trackEl.classList.remove('is-dragging');
    trackEl.classList.toggle('is-instant', !animate || reducedMotion.matches);
    viewportEl.scrollLeft = 0;
    trackEl.style.transform = `translate3d(${-getCardOffset(getStartIndex())}px, 0, 0)`;

    updateStatus();
    updateButtons();
  }

  function startAutoPlay() {
    clearInterval(autoTimer);

    if (getStepCount() <= 1 || gesture || hasCardFocus || document.hidden || reducedMotion.matches ||
        (preloadFeaturedImages && document.documentElement.dataset.homeLaunch)) return;

    autoTimer = window.setInterval(() => {
      goToStep(currentStep + 1, { resetTimer: false });
    }, HOME_STORE_AUTOPLAY_MS);
  }

  function stopAutoPlay() {
    clearInterval(autoTimer);
    autoTimer = null;
  }

  function goToStep(step, { animate = true, resetTimer = true } = {}) {
    const stepCount = getStepCount();
    currentStep = (step + stepCount) % stepCount;
    updateSlider({ animate });

    if (resetTimer) startAutoPlay();
  }

  function handleResize({ force = false } = {}) {
    const nextVisibleCount = getVisibleCount();
    const nextViewportWidth = viewportEl.getBoundingClientRect().width;
    const nextCardStride = getCardOffset(1) - getCardOffset(0);
    // 모바일 주소 표시줄 등 높이만 달라지는 resize는 드래그를 취소하지 않는다.
    if (!force && nextVisibleCount === visibleCount &&
        Math.abs(nextViewportWidth - viewportWidth) < 0.1 &&
        Math.abs(nextCardStride - cardStride) < 0.1) return;
    viewportWidth = nextViewportWidth;
    cardStride = nextCardStride;
    finishGesture({ cancelled: true, animate: false, resetTimer: false });
    const previousVisibleCount = visibleCount;
    const previousStartIndex = getStartIndex();

    visibleCount = nextVisibleCount;

    if (previousVisibleCount !== visibleCount) {
      currentStep =
        visibleCount === HOME_STORE_MOBILE_VISIBLE
          ? Math.min(previousStartIndex, cardEls.length - 1)
          : Math.floor(previousStartIndex / visibleCount);
    }

    updateSlider({ animate: false });
    startAutoPlay();
  }

  function getRenderedOffset() {
    const transform = window.getComputedStyle(trackEl).transform;
    const matrix = transform.match(/^matrix(3d)?\(([^)]+)\)$/);
    if (!matrix) return -getCardOffset(getStartIndex());
    const values = matrix[2].split(',').map(Number);
    return values[matrix[1] ? 12 : 4];
  }

  function finishGesture({ cancelled = false, animate = true, resetTimer = true } = {}) {
    if (!gesture) return;
    const finished = gesture;
    gesture = null;

    if (viewportEl.hasPointerCapture(finished.id)) {
      viewportEl.releasePointerCapture(finished.id);
    }
    if (finished.axis === 'horizontal') {
      suppressClickUntil = Date.now() + 400;
      // 손을 떼기 직전의 위치를 확정한 다음 남은 거리만 애니메이션한다.
      trackEl.getBoundingClientRect();
      if (!cancelled && Math.abs(finished.deltaX) >= 45) {
        const nextStep = currentStep + (finished.deltaX < 0 ? 1 : -1);
        const wraps = nextStep < 0 || nextStep >= getStepCount();
        goToStep(nextStep, { animate: animate && !wraps, resetTimer });
        return;
      }
      updateSlider({ animate });
    }
    if (resetTimer) startAutoPlay();
  }

  function handlePointerDown(event) {
    if (event.isPrimary === false) {
      finishGesture({ cancelled: true });
      return;
    }
    if (visibleCount !== HOME_STORE_MOBILE_VISIBLE || getStepCount() <= 1) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (gesture) return;

    suppressClickUntil = 0;
    stopAutoPlay();
    gesture = {
      id: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      offset: getRenderedOffset(),
      deltaX: 0,
      axis: null,
    };
  }

  function lockGestureAxis(deltaX, deltaY, threshold = 8) {
    if (!gesture.axis) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < threshold) return;
      gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical';
      if (gesture.axis === 'horizontal') {
        viewportEl.setPointerCapture(gesture.id);
        trackEl.classList.add('is-dragging');
      }
    }
  }

  function handlePointerMove(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;

    lockGestureAxis(deltaX, deltaY);
    if (gesture.axis !== 'horizontal') return;
    if (event.cancelable) event.preventDefault();

    gesture.deltaX = deltaX;
    const distance = Math.max(-viewportEl.clientWidth, Math.min(viewportEl.clientWidth, deltaX));
    let offset = gesture.offset + distance;
    const minOffset = -getCardOffset(cardEls.length - 1);
    const maxOffset = -getCardOffset(0);
    // 양 끝에서는 저항을 줘 빈 영역이 과도하게 드러나지 않도록 한다.
    if (offset > maxOffset) offset = maxOffset + (offset - maxOffset) * 0.25;
    if (offset < minOffset) offset = minOffset + (offset - minOffset) * 0.25;
    trackEl.style.transform = `translate3d(${offset}px, 0, 0)`;
  }

  function handleTouchMove(event) {
    if (!gesture || gesture.pointerType !== 'touch') return;
    if (event.touches.length !== 1) {
      finishGesture({ cancelled: true });
      return;
    }

    const touch = event.touches[0];
    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;
    if (!deltaX && !deltaY) return;

    // pointermove의 preventDefault는 브라우저 스크롤을 막지 못한다.
    // 첫 touchmove부터 가로 입력을 잠가 세로 팬에 의한 pointercancel을 방지한다.
    lockGestureAxis(deltaX, deltaY, 0);
    if (gesture.axis === 'horizontal') {
      if (event.cancelable) event.preventDefault();
      // 상위의 당겨서 새로고침도 이 가로 제스처를 가져가지 않도록 한다.
      event.stopPropagation();
    }
  }

  prevBtn.addEventListener('click', () => goToStep(currentStep - 1), { signal });
  nextBtn.addEventListener('click', () => goToStep(currentStep + 1), { signal });

  // 구형 브라우저의 overflow:hidden에서도 네이티브 가로 스크롤이 위치를 밀지 않도록 한다.
  viewportEl.addEventListener('scroll', () => {
    if (viewportEl.scrollLeft !== 0) viewportEl.scrollLeft = 0;
  }, { passive: true, signal });
  viewportEl.addEventListener('focusin', (event) => {
    const card = event.target.closest('.store-card');
    const index = cardEls.indexOf(card);
    if (index < 0) return;
    hasCardFocus = true;
    stopAutoPlay();
    const step = Math.floor(index / visibleCount);
    if (step !== currentStep) goToStep(step, { animate: false });
  }, { signal });
  viewportEl.addEventListener('focusout', (event) => {
    if (viewportEl.contains(event.relatedTarget)) return;
    hasCardFocus = false;
    startAutoPlay();
  }, { signal });
  viewportEl.addEventListener('mouseenter', stopAutoPlay, { signal });
  viewportEl.addEventListener('mouseleave', startAutoPlay, { signal });
  viewportEl.addEventListener('pointerdown', handlePointerDown, { passive: true, signal });
  viewportEl.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true, signal });
  window.addEventListener('pointermove', handlePointerMove, { passive: false, signal });
  window.addEventListener('pointerup', (event) => {
    if (event.pointerId === gesture?.id) finishGesture();
  }, { signal });
  window.addEventListener('pointercancel', (event) => {
    if (event.pointerId === gesture?.id) finishGesture({ cancelled: true });
  }, { signal });
  viewportEl.addEventListener('lostpointercapture', (event) => {
    // 터치한 자식의 암묵적 캡처를 viewport로 옮길 때도 이 이벤트가 버블링한다.
    // viewport 자신의 캡처가 해제된 경우에만 현재 드래그를 취소한다.
    if (event.target !== viewportEl) return;
    if (event.pointerId === gesture?.id) finishGesture({ cancelled: true });
  }, { signal });
  viewportEl.addEventListener('dragstart', (event) => {
    if (visibleCount === HOME_STORE_MOBILE_VISIBLE) event.preventDefault();
  }, { signal });
  viewportEl.addEventListener('click', (event) => {
    if (event.detail !== 0 && Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, { capture: true, signal });

  if (preloadFeaturedImages) {
    document.addEventListener('mallin:home-launch-end', () => handleResize({ force: true }), { once: true, signal });
  }
  document.addEventListener('visibilitychange', () => {
    finishGesture({ cancelled: true, animate: false, resetTimer: false });
    if (document.hidden) {
      stopAutoPlay();
      return;
    }
    handleResize({ force: true });
  }, { signal });

  window.addEventListener('resize', handleResize, { signal });
  // PJAX 스타일이나 부모 레이아웃이 바뀌어 window.resize 없이 폭이 달라지는 경우도 처리한다.
  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => handleResize())
    : null;
  resizeObserver?.observe(viewportEl);
  resizeObserver?.observe(cardEls[0]);
  window.addEventListener('pagehide', () => {
    finishGesture({ cancelled: true, animate: false, resetTimer: false });
    stopAutoPlay();
  }, { signal });
  window.addEventListener('pageshow', () => handleResize({ force: true }), { signal });
  reducedMotion.addEventListener('change', () => {
    updateSlider({ animate: false });
    startAutoPlay();
  }, { signal });

  homeStoreCleanup = () => {
    finishGesture({ cancelled: true, animate: false, resetTimer: false });
    stopAutoPlay();
    resizeObserver?.disconnect();
    controller.abort();
  };
  window.addEventListener(BEFORE_PJAX_SWAP_EVENT, homeStoreCleanup, { signal });

  updateSlider({ animate: false });
  startAutoPlay();
}

async function loadMyPickles({ supabase }, userId, signal) {
  const { data, error } = await supabase
    .from('profiles')
    .select('pickles')
    .eq('id', userId)
    .abortSignal(signal)
    .maybeSingle();

  if (error) throw error;
  const balance = Number(data?.pickles);
  if (data?.pickles == null || !Number.isFinite(balance)) {
    throw new Error('피클 잔액을 확인하지 못했어.');
  }
  return balance;
}

async function loadOwnedItemIds({ supabase }, userId, signal) {
  const { data, error } = await supabase
    .from('user_store_items')
    .select('item_id')
    .eq('user_id', userId)
    .abortSignal(signal);

  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('보유 품목을 확인하지 못했어.');
  return new Set(data.map((row) => String(row.item_id || '').trim()));
}

async function loadOwnedCharacterCodes({ supabase }, userId, signal) {
  const { data, error } = await supabase
    .from('user_characters')
    .select('character_code')
    .eq('user_id', userId)
    .abortSignal(signal);

  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('보유 캐릭터를 확인하지 못했어.');
  const ownedCharacterCodes = new Set(
    data
      .map((row) => String(row?.character_code || '').trim())
      .filter(Boolean),
  );

  // 기본오이는 모든 회원에게 기본 지급되는 캐릭터다.
  ownedCharacterCodes.add('char-cucumber');
  return ownedCharacterCodes;
}

async function loadMyEquippedCharacterImageUrl({ supabase }, userId, signal) {
  const { data, error } = await supabase
    .from('profiles')
    .select('equipped_character_image_url')
    .eq('id', userId)
    .abortSignal(signal)
    .maybeSingle();

  if (error) {
    console.error('[store] load equipped character failed:', error);
    return './images/characters/cucumber.png';
  }

  return (
    String(data?.equipped_character_image_url || '').trim() ||
    './images/characters/cucumber.png'
  );
}

function bindStoreAccount(root, { render, loadDetails = () => ({}), loadSnapshot }) {
  storeAccountCleanup?.();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let account = null;
  let subscription = null;
  let observedUserId;
  let activeRead = null;
  let refreshTimer = null;
  let retryUsed = false;
  let status = 'checking';

  function isMounted() {
    return root.isConnected && !signal.aborted;
  }

  function show(next) {
    status = next.status;
    render(next);
  }

  function invalidateRead() {
    const previous = activeRead;
    activeRead = null;
    previous?.abort();
    if (isMounted()) show({ status: 'checking' });
  }

  function scheduleRefresh({ invalidate = false, delay = 0, resetRetry = true } = {}) {
    if (!isMounted()) return;
    if (invalidate) invalidateRead();
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { void refresh({ resetRetry }); }, delay);
  }

  async function readSnapshot(readSignal) {
    if (!account) {
      const loaded = await loadStoreAccount();
      if (readSignal.aborted) throw readSignal.reason;
      account = loaded;
      subscription = account.supabase.auth.onAuthStateChange((event, session) => {
        const nextUserId = session?.user?.id || null;
        const changed = nextUserId !== observedUserId &&
          (observedUserId !== undefined || event === 'SIGNED_IN');
        observedUserId = nextUserId;
        // 인증 콜백에서는 인증 관련 비동기 요청을 직접 실행하지 않는다.
        if (changed || ['SIGNED_OUT', 'MFA_CHALLENGE_VERIFIED', 'USER_UPDATED'].includes(event)) {
          scheduleRefresh({ invalidate: true });
        } else if (['SIGNED_IN', 'TOKEN_REFRESHED', 'INITIAL_SESSION'].includes(event) &&
                   ['anonymous', 'unavailable'].includes(status)) {
          scheduleRefresh();
        }
      }).data.subscription;
    }
    const user = await account.getCurrentUser();
    if (readSignal.aborted) throw readSignal.reason;
    if (!user?.id) {
      if (account.getAuthStatus() !== 'anonymous' || observedUserId) {
        throw new Error('로그인 상태 확인이 지연되고 있어.');
      }
      return { status: 'anonymous', account };
    }

    if (observedUserId === undefined) observedUserId = user.id;
    if (observedUserId && observedUserId !== user.id) {
      throw new Error('계정 변경을 확인하고 있어.');
    }
    if (loadSnapshot) {
      const snapshot = await loadSnapshot(account, readSignal);
      return { ...snapshot, status: 'ready', account, user };
    }
    const [balance, details] = await Promise.all([
      loadMyPickles(account, user.id, readSignal),
      Promise.resolve().then(() => loadDetails(account, user.id, readSignal)),
    ]);
    return { status: 'ready', account, user, balance, details };
  }

  async function refresh({ resetRetry = true } = {}) {
    if (!isMounted()) return;
    clearTimeout(refreshTimer);
    if (resetRetry) retryUsed = false;
    invalidateRead();
    const read = new AbortController();
    activeRead = read;
    const isCurrent = () => isMounted() && activeRead === read;
    const deadline = setTimeout(
      () => read.abort(new Error('상점 계정 조회 시간이 초과됐어.')),
      STORE_ACCOUNT_TIMEOUT_MS,
    );
    const aborted = new Promise((_, reject) => {
      read.signal.addEventListener('abort', () => reject(read.signal.reason), { once: true });
    });
    try {
      const snapshot = await Promise.race([readSnapshot(read.signal), aborted]);
      if (isCurrent()) show(snapshot);
    } catch (error) {
      if (!isCurrent()) return;
      // 같은 조회에 참여 중인 다른 요청도 중단한다.
      read.abort();
      console.warn('[store] account lookup deferred:', error?.message);
      show({ status: 'unavailable' });
      if (!retryUsed) {
        retryUsed = true;
        scheduleRefresh({ delay: STORE_ACCOUNT_RETRY_MS, resetRetry: false });
      }
    } finally {
      clearTimeout(deadline);
      if (activeRead === read) activeRead = null;
    }
  }

  function retryIfNeeded() {
    if (['anonymous', 'unavailable'].includes(status)) scheduleRefresh();
  }

  window.addEventListener('auth-changed', () => scheduleRefresh({ invalidate: true }), { signal });
  window.addEventListener('pickle-balance-changed', () => scheduleRefresh({ invalidate: true }), { signal });
  window.addEventListener('online', retryIfNeeded, { signal });
  window.addEventListener('focus', retryIfNeeded, { signal });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) scheduleRefresh({ invalidate: true });
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) retryIfNeeded();
  }, { signal });
  storeAccountCleanup = () => {
    lifetime.abort();
    clearTimeout(refreshTimer);
    invalidateRead();
    subscription?.unsubscribe();
  };
  window.addEventListener(BEFORE_PJAX_SWAP_EVENT, storeAccountCleanup, { signal });
  return { refresh, ready: refresh() };
}

function bindStoreFilter(renderByCategory) {
  const buttons = $all('[data-store-filter]');
  if (!buttons.length) return;

  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      const nextCategory = button.dataset.storeFilter || 'all';

      buttons.forEach((btn) => {
        const isActive = btn === button;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });

      renderByCategory(nextCategory);
    });
  });
}

function readStoreListState(search = window.location.search) {
  const params = new URLSearchParams(search);
  const categories = ['all', 'emoticon', 'character', 'skin', 'bgm', 'profile', 'cha-effects'];
  const page = Number(params.get('page'));
  return {
    category: categories.includes(params.get('category')) ? params.get('category') : 'all',
    sortKey: params.get('sort') === 'price' ? 'price' : 'releaseDate',
    direction: params.get('direction') === 'asc' ? 'asc' : 'desc',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

function storeListStateHref(href, state) {
  const url = new URL(href, window.location.href);
  for (const [key, value, fallback] of [
    ['category', state.category, 'all'],
    ['sort', state.sortKey, 'releaseDate'],
    ['direction', state.direction, 'desc'],
    ['page', String(state.page), '1'],
  ]) {
    if (value === fallback) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

async function initStorePage() {
  const gridEl = $('#storeGrid');
  if (!gridEl) return;

  const emptyEl = $('#storeEmpty');
  const balanceValueEl = $('#storeBalanceValue');
  const balanceHintEl = $('#storeBalanceHint');
  const pagerEl = $('#storePagination');

  const STORE_PAGE_SIZE = 8;

  const initialState = readStoreListState();
  let currentCategory = initialState.category;
  let currentPage = initialState.page;
  let currentSortKey = initialState.sortKey;
  let currentSortDirection = initialState.direction;

  function getSortableValue(item, sortKey) {
    if (sortKey === 'price') {
      if (item?.price === null || String(item?.price ?? '').trim() === '') {
        return null;
      }
      const price = Number(item?.price);
      return Number.isFinite(price) ? price : null;
    }

    const releaseTime = Date.parse(String(item?.releaseDate || ''));
    return Number.isFinite(releaseTime) ? releaseTime : null;
  }

  function sortStoreItems(items) {
    return items
      .map((item, index) => ({ item, index }))
      .sort((left, right) => {
        const leftValue = getSortableValue(left.item, currentSortKey);
        const rightValue = getSortableValue(right.item, currentSortKey);

        if (leftValue === null && rightValue === null) {
          return left.index - right.index;
        }
        if (leftValue === null) return 1;
        if (rightValue === null) return -1;

        const difference = leftValue - rightValue;
        if (difference === 0) return left.index - right.index;
        return currentSortDirection === 'asc' ? difference : -difference;
      })
      .map(({ item }) => item);
  }

  function getFilteredItems(category = currentCategory) {
    const filteredItems = category === 'all'
      ? STORE_ITEMS
      : STORE_ITEMS.filter((item) => item.category === category);

    return sortStoreItems(filteredItems);
  }

  function updateSortControls() {
    const sortKeyButtons = $all('[data-store-sort-key]');
    const directionButton = $('[data-store-sort-direction]');

    sortKeyButtons.forEach((button) => {
      const isActive = button.dataset.storeSortKey === currentSortKey;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    if (!directionButton) return;

    const label = currentSortDirection === 'asc' ? '오름차순' : '내림차순';

    directionButton.textContent = label;
    directionButton.setAttribute('aria-label', `정렬 방향: ${label}`);
    directionButton.setAttribute(
      'aria-pressed',
      currentSortDirection === 'desc' ? 'true' : 'false',
    );
  }

  $all('[data-store-sort-key]').forEach((button) => {
    button.addEventListener('click', () => {
      currentSortKey = button.dataset.storeSortKey || 'releaseDate';
      updateSortControls();
      render(currentCategory, { page: 1, shouldScroll: false });
    });
  });

  const sortDirectionButton = $('[data-store-sort-direction]');
  sortDirectionButton?.addEventListener('click', () => {
    currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
    updateSortControls();
    render(currentCategory, { page: 1, shouldScroll: false });
  });

  function getTotalPages(items) {
    return Math.max(1, Math.ceil(items.length / STORE_PAGE_SIZE));
  }

  function scrollToStoreSection() {
    const sectionHead = document.querySelector('.store-section__head');

    if (!sectionHead) return;

    sectionHead.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  function render(category = 'all', options = {}) {
    const { page = 1, shouldScroll = false } = options;

    currentCategory = category;

    const filtered = getFilteredItems(category);
    const totalPages = getTotalPages(filtered);

    currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);

    const listState = {
      category: currentCategory, sortKey: currentSortKey,
      direction: currentSortDirection, page: currentPage,
    };

    function renderCards(pageNumber) {
      const start = (pageNumber - 1) * STORE_PAGE_SIZE;
      return filtered.slice(start, start + STORE_PAGE_SIZE).map((item) =>
        renderStoreCard(item, {
          detailHref: storeListStateHref(getStoreItemDetailHref(item.id), { ...listState, page: pageNumber }),
        }),
      ).join('');
    }
    // 현재 기록만 갱신하여 필터 클릭이 뒤로가기 기록을 늘리지 않게 한다.
    const listHref = storeListStateHref(window.location.href, listState);
    if (listHref !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, '', listHref);
    }
    $all('[data-store-filter]').forEach((button) => {
      const active = button.dataset.storeFilter === currentCategory;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    updateSortControls();
    gridEl.innerHTML = renderCards(currentPage);
    prepareCharacterEffects(gridEl);

    if (emptyEl) {
      emptyEl.hidden = filtered.length > 0;
    }

    if (pagerEl) {
      renderListPagination(pagerEl, {
        page: currentPage,
        totalPages,
        onPageChange: (page) => render(currentCategory, { page, shouldScroll: true }),
      });
    }

    syncListSwipe(gridEl, {
      page: currentPage,
      totalPages,
      onPageChange: (page) => render(currentCategory, { page }),
      renderPreview(page, pane) {
        pane.innerHTML = renderCards(page);
      },
    });

    if (shouldScroll) {
      scrollToStoreSection();
    }
  }

  bindStoreFilter((nextCategory) => {
    render(nextCategory, {
      page: 1,
      shouldScroll: false,
    });
  });

  render(currentCategory, {
    page: currentPage,
    shouldScroll: false,
  });
  acknowledgeRelatedPage({ page: 'announcement', actionUrl: '/store.html' }, gridEl);

  if (!balanceValueEl || !balanceHintEl) return;
  const balance = bindStoreAccount(gridEl, {
    render(state) {
      if (state.status === 'ready') {
        balanceValueEl.textContent = formatPrice(state.balance);
        balanceHintEl.textContent = '품목 페이지에서 품목 구매/지급을 진행할 수 있어.';
      } else if (state.status === 'anonymous') {
        balanceValueEl.textContent = '로그인 필요';
        balanceHintEl.innerHTML = `로그인 후 피클 확인 가능 · <a href="${escapeAttribute(state.account.loginHref())}">로그인하러 가기</a>`;
      } else if (state.status === 'unavailable') {
        balanceValueEl.textContent = '확인 지연';
        balanceHintEl.innerHTML = '보유 피클을 확인하지 못했어. <button type="button" class="store-filter__btn" data-store-balance-retry>다시 확인</button>';
      } else {
        balanceValueEl.textContent = '확인 중...';
        balanceHintEl.textContent = '보유 피클을 확인하고 있어.';
      }
    },
  });
  balanceHintEl.addEventListener('click', (event) => {
    if (event.target.closest('[data-store-balance-retry]')) void balance.refresh();
  });
  await balance.ready;
}

function renderStoreItemPreview(item, options = {}) {
  const previews = Array.isArray(item?.previewImages) ? item.previewImages : [];
  const isLargePreview =
    item?.category === 'character' || item?.category === 'skin';
  const isBgmPreview = item?.category === 'bgm';
  const isCharacterEffectPreview = item?.category === 'cha-effects';
  const isProfileBackgroundPreview = item?.itemType === 'profile-background';
  const isProfileFramePreview = item?.itemType === 'profile-frame';

  if (isCharacterEffectPreview) {
    const characterImagePath =
      String(options?.effectPreviewCharacterImage || '').trim() ||
      './images/characters/cucumber.png';

    const effect = getCharacterEffectRenderMeta(item?.id, 'store');

    return `
      <div class="store-item-preview__character-effect">
        <figure class="store-item-preview__character-effect-card">
          <span class="character-effect-wrap store-item-preview__effect-stage">
            <img
              src="${escapeAttribute(characterImagePath)}"
              alt="현재 착용 캐릭터"
              class="store-item-preview__effect-character character-effect-character"
              loading="lazy"
            />
            ${renderCharacterEffectHtml(effect)}
          </span>
        </figure>
        <p class="store-item-preview__effect-help">
          현재 착용 중인 캐릭터에 적용되는 모습을 미리 보여주는 거야.
        </p>
      </div>
    `;
  }

  if (!previews.length) {
    return `
      <div class="store-item-preview__empty">
        <div class="store-item-preview__icon">${item.icon}</div>
        <p>미리보기는 다음 단계에서 추가될 예정이야.</p>
      </div>
    `;
  }

  if (isBgmPreview) {
    const preview = previews[0];
    const hasPreviewAudio = !!String(item?.previewAudioPath || '').trim();

    return `
      <div class="store-item-preview__bgm">
        <div class="store-item-preview__bgm-box">
          <button
            type="button"
            class="store-item-preview__bgm-card ${hasPreviewAudio ? 'is-clickable' : 'is-disabled'}"
            id="storeItemBgmPreviewBtn"
            aria-pressed="false"
            aria-label="${item.name} 미리듣기 재생"
            ${hasPreviewAudio ? '' : 'disabled'}
          >
            <span class="store-item-preview__bgm-status">미리듣기</span>
            <img
              src="${preview.imagePath}"
              alt="${preview.label}"
              class="store-item-preview__bgm-img"
              loading="lazy"
            />
          </button>

          <p class="store-item-preview__bgm-help">
            ${
              hasPreviewAudio
                ? 'LP를 클릭하면 미리듣기가 재생돼.'
                : '이 BGM은 아직 미리듣기를 준비 중이야.'
            }
          </p>
        </div>
      </div>
    `;
  }

  if (isProfileBackgroundPreview || isProfileFramePreview) {
    const previewClass = isProfileFramePreview
      ? 'store-item-preview__profile-frame'
      : 'store-item-preview__profile-background';
    const isMallinShinyFramePreview = isMallinShinyProfileFrame(item);

    return `
      <div class="${previewClass}">
        ${previews
          .map(
            (preview) => `
              <figure class="${previewClass}-card">
                <figcaption class="${previewClass}-label">
                  ${preview.label}
                </figcaption>
                ${
                  isMallinShinyFramePreview
                    ? renderMallinShinyFrameImage({
                        src: preview.imagePath,
                        alt: preview.label,
                        imageClass: `${previewClass}-img`,
                      })
                    : `
                      <img
                        src="${preview.imagePath}"
                        alt="${preview.label}"
                        class="${previewClass}-img"
                        loading="lazy"
                      />
                    `
                }
              </figure>
            `,
          )
          .join('')}
      </div>
    `;
  }

  if (isLargePreview) {
    const preview = previews[0];

    return `
      <div class="store-item-preview__character">
        <figure class="store-item-preview__character-card">
          <img
            src="${preview.imagePath}"
            alt="${preview.label}"
            class="store-item-preview__character-img"
            loading="lazy"
          />
        </figure>
      </div>
    `;
  }

  return `
    <div class="store-item-preview__grid">
      ${previews
        .map(
          (preview) => `
            <figure class="store-item-preview__card">
              <img
                src="${preview.imagePath}"
                alt="${preview.label}"
                class="store-item-preview__img"
                loading="lazy"
              />
            </figure>
          `,
        )
        .join('')}
    </div>
  `;
}

async function initStoreItemPage() {
  const root = $('#storeItemDetail');
  if (!root) return;

  const params = new URLSearchParams(window.location.search);
  const itemId = params.get('id') || 'emo-basic-01';
  const item = getStoreItemById(itemId);

  if (!item) {
    root.innerHTML = `
      <div class="store-item-detail">
        <div class="store-item-detail__main">
          <p class="store-item-detail__desc">품목 정보를 찾지 못했어.</p>
          <a class="store-item-buybox__back" href="${storeListStateHref('./store.html', readStoreListState())}">← 상점으로 돌아가기</a>
        </div>
      </div>
    `;
    return;
  }

  if (item.isRandomBox) {
    destroyStoreItemBgmPreview();
    const { renderWinterBox } = await importVersioned('./winter-box.js');
    if (root.isConnected) {
      const backHref = storeListStateHref('./store.html', readStoreListState());
      const connect = item.isLocalRandomBox ? null : render => bindStoreAccount(root, {
        render,
        async loadSnapshot({ supabase }, signal) {
          const { data, error } = await supabase.rpc('get_winter_box_status').abortSignal(signal).single();
          if (error) throw error;
          if (!Number.isSafeInteger(data?.balance) || !Array.isArray(data?.owned_codes)) {
            throw new Error('겨울 상자 보유 정보를 확인하지 못했어.');
          }
          return { balance: data.balance, codes: data.owned_codes };
        },
      });
      renderWinterBox(root, item, backHref, connect);
      acknowledgeRelatedPage({ page: 'store-item', id: item.id }, root);
    }
    return;
  }

  const skinRequirement =
    item.category === 'skin'
      ? getSkinParentRequirementByStoreItemId(item.id)
      : null;

  destroyStoreItemBgmPreview();
  root.innerHTML = `
      <div class="store-item-detail">
        <div class="store-item-detail__main">
          <div class="store-item-detail__meta">
            <span class="store-card__badge">${item.badge}</span>
            <span class="store-card__state">${item.state}</span>
          </div>

          <h1 class="store-item-detail__title">${item.name}</h1>
          <p class="store-item-detail__desc">${item.detailDescription}</p>

          <section class="store-item-preview">
            <h2 class="store-item-preview__title">구성 미리보기</h2>
            ${renderStoreItemPreview(item)}
          </section>
        </div>

        <aside class="store-item-detail__side">
          <div class="store-item-buybox">
            <p class="store-item-buybox__label">가격</p>
            <p class="store-item-buybox__price">${formatPrice(item.price)}</p>
            <p class="store-item-buybox__label">내 보유 피클</p>
            <p class="store-item-buybox__balance" aria-live="polite">확인 중...</p>
            <button
              type="button"
              class="store-item-buybox__btn"
              id="storeItemBuyBtn"
              disabled
            >
              확인 중...
            </button>
            <p class="store-item-buybox__msg" id="storeItemBuyMsg" aria-live="polite"></p>
            <a class="store-item-buybox__back" href="${storeListStateHref('./store.html', readStoreListState())}">← 상점으로 돌아가기</a>
          </div>
        </aside>
      </div>
    `;

  prepareCharacterEffects(root);
  acknowledgeRelatedPage({ page: 'store-item', id: item.id }, root);
  if (item.category === 'bgm') bindStoreItemBgmPreview(item);

  const buyBtn = root.querySelector('#storeItemBuyBtn');
  const msgEl = root.querySelector('#storeItemBuyMsg');
  const balanceEl = root.querySelector('.store-item-buybox__balance');
  const effectImage = root.querySelector('.store-item-preview__effect-character');
  let currentState = { status: 'checking' };
  let canPurchase = false;
  let purchasing = false;
  let notice = null;

  function renderAccountState(state) {
    currentState = state;
    canPurchase = false;
    let actionLabel = '확인 중...';
    let actionDisabled = true;
    let message = '';
    balanceEl.textContent = '확인 중...';

    if (effectImage) {
      const path = state.details?.effectPreviewCharacterImage || './images/characters/cucumber.png';
      if (effectImage.getAttribute('src') !== path) effectImage.src = path;
    }
    if (state.status === 'anonymous') {
      notice = null;
      balanceEl.textContent = '로그인 필요';
      actionLabel = '로그인 후 이용';
      actionDisabled = false;
    } else if (state.status === 'unavailable') {
      balanceEl.textContent = '확인 지연';
      actionLabel = '다시 확인';
      actionDisabled = false;
      message = '보유 피클과 품목을 확인하지 못했어.';
    } else if (state.status === 'ready') {
      if (notice?.userId !== state.user.id) notice = null;
      balanceEl.textContent = formatPrice(state.balance);
      message = notice?.text || '';
      const isOwned = state.details.ownedIds.has(item.id);
      const hasRequiredCharacter = !skinRequirement || state.details.ownedCharacterCodes.has(
        String(skinRequirement.character_code || '').trim(),
      );
      actionLabel = '준비중';
      if (isOwned) {
        actionLabel = '지급 완료';
      } else if (!hasRequiredCharacter) {
        actionLabel = `${skinRequirement.character_name} 필요`;
        message ||= `${skinRequirement.character_name}를 먼저 구매해야 이 스킨을 구매할 수 있어.`;
      } else if (item.isPurchasable) {
        actionLabel = item.price === 0 ? '무료 받기' : '구매하기';
        actionDisabled = false;
        canPurchase = true;
      }
    }

    buyBtn.textContent = actionLabel;
    buyBtn.disabled = actionDisabled || purchasing;
    msgEl.textContent = purchasing ? '지급 처리 중...' : message;
  }

  const binding = bindStoreAccount(root, {
    render: renderAccountState,
    async loadDetails(account, userId, signal) {
      const [ownedIds, ownedCharacterCodes, effectPreviewCharacterImage] = await Promise.all([
        loadOwnedItemIds(account, userId, signal),
        skinRequirement ? loadOwnedCharacterCodes(account, userId, signal) : new Set(),
        item.category === 'cha-effects' ? loadMyEquippedCharacterImageUrl(account, userId, signal) : '',
      ]);
      return { ownedIds, ownedCharacterCodes, effectPreviewCharacterImage };
    },
  });

  buyBtn.addEventListener('click', async () => {
    const snapshot = currentState;
    if (purchasing) return;
    if (snapshot.status === 'unavailable') {
      void binding.refresh();
      return;
    }
    if (snapshot.status === 'anonymous') {
      window.location.href = snapshot.account.loginHref();
      return;
    }
    if (!canPurchase || snapshot.status !== 'ready' ||
        !window.confirm(getPurchaseConfirmMessage(item))) return;

    purchasing = true;
    renderAccountState(snapshot);
    try {
      // 구매하는 순간에도 동일한 인증 계정이어야 한다.
      const user = await snapshot.account.getCurrentUser();
      if (!root.isConnected || currentState !== snapshot || user?.id !== snapshot.user.id) return;
      const { data, error } = await snapshot.account.supabase.rpc('purchase_store_item', {
        p_item_id: item.id,
      });
      if (error) throw error;

      const row = Array.isArray(data) ? data[0] : data;
      notice = { userId: user.id, text: String(row?.message || '').trim() || '지급이 완료됐어.' };
      window.dispatchEvent(new Event('pickle-balance-changed'));
      if (item.category === 'bgm') window.dispatchEvent(new Event('bgm-selection-changed'));
    } catch (error) {
      console.error('[store] purchase_store_item failed:', error);
      notice = { userId: snapshot.user.id, text: '지급 처리에 실패했어. 다시 시도해줘.' };
    } finally {
      purchasing = false;
      // 응답이 유실되었을 때도 중복 구매 전에 잔액과 소유권을 확인한다.
      if (root.isConnected) void binding.refresh();
    }
  });
  await binding.ready;
}

export async function initStore() {
  await ensureStoreDeps();
  initHomeStoreSection();
  await initStorePage();
  await initStoreItemPage();
}
