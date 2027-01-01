import { renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { loadSitePeople } from './site-people-data.js';
import { supabase } from './supabase-client.js';
import {
  CHARACTER_SKIN_CATALOG,
  WINTER_BOX_SKINS,
  getProfileBackgroundByItemId,
  getProfileFrameByItemId,
  getCharacterEffectRenderMeta,
} from './store-data.js';
import { prepareCharacterEffects, cleanupCharacterEffects, renderCharacterEffectHtml } from './character-effects.js';

const PAGE_SIZE = 24;
const DEFAULT_AVATAR = './images/logo-home.png';
const TALL_CARD_CHARACTER_CODES = new Set([
  'char-brocolli',
  'char-paprika-girl',
  'char-cucumber-girl',
  'char-cucumber-boy',
]);
const states = new WeakMap();
const cardCharacterFits = new Map();
let characterSampleCanvas;
let lifecycleBound = false;

function getView() {
  return new URL(window.location.href).searchParams.get('view') === 'today' ? 'today' : 'members';
}

function pageHref({ view, search = '', page = 1, display = 'character' }) {
  const url = new URL('./community-members.html', window.location.href);
  url.searchParams.set('view', view);
  if (display === 'photo') url.searchParams.set('cards', 'photo');
  if (search) url.searchParams.set('q', search);
  if (page > 1) url.searchParams.set('page', String(page));
  return `${url.pathname}${url.search}`;
}

function isActive(state) {
  return state.root.isConnected && states.get(state.root) === state && document.body?.dataset?.page === 'community-members';
}

function setBusy(state, busy) {
  state.busy = busy;
  state.root.setAttribute('aria-busy', String(busy));
  state.refresh.disabled = busy;
  state.submit.disabled = busy;
}

function setMessage(state, text, { actionText, href, retry = false } = {}) {
  cleanupCharacterEffects(state.grid);
  state.grid.replaceChildren();
  state.items = [];
  state.previewPages?.clear();
  syncListSwipe(state.grid, { page: state.page, totalPages: 0 });
  state.message.replaceChildren();
  state.message.hidden = false;
  const message = document.createElement('p');
  message.textContent = text;
  state.message.append(message);
  if (actionText) {
    const action = document.createElement(href ? 'a' : 'button');
    action.className = 'people-state__button';
    action.textContent = actionText;
    if (href) action.href = href;
    else action.type = 'button';
    if (retry) action.addEventListener('click', () => void loadPage(state));
    state.message.append(action);
  }
  state.pagination.replaceChildren();
  state.pagination.hidden = true;
}

export function getAvatarSrc(value, fallback = DEFAULT_AVATAR) {
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  try {
    const url = new URL(raw, window.location.href);
    if (url.protocol === 'https:' || (url.origin === window.location.origin && ['http:', 'https:'].includes(url.protocol))) return url.href;
  } catch {}
  return fallback;
}

function fitCardCharacter(image) {
  const url = new URL(image.src);
  if (url.origin !== window.location.origin || !/^\/images\/(characters|skins)\//.test(url.pathname)) return;

  let fit = cardCharacterFits.get(url.href);
  if (!fit) {
    if (!image.naturalWidth || !image.naturalHeight) return;
    // Measure just enough of the transparent artwork to size the visible sprite consistently.
    const scale = 160 / Math.max(image.naturalWidth, image.naturalHeight);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = characterSampleCanvas ??= document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;

    let alpha;
    try {
      context.drawImage(image, 0, 0, width, height);
      alpha = context.getImageData(0, 0, width, height).data;
    } catch {
      return;
    }
    let top = height;
    let bottom = -1;
    for (let offset = 3; offset < alpha.length; offset += 4) {
      if (alpha[offset] < 48) continue;
      const row = Math.floor((offset - 3) / (width * 4));
      top = Math.min(top, row);
      bottom = row;
    }
    if (bottom < top) return;

    const isTallCharacter = (code, path) => TALL_CARD_CHARACTER_CODES.has(code) &&
      new URL(path, window.location.href).pathname === url.pathname;
    const hasTallSilhouette = CHARACTER_SKIN_CATALOG.some(({ character_code, image_path }) =>
      isTallCharacter(character_code, image_path),
    ) || WINTER_BOX_SKINS.some(({ characterCode, imagePath }) => isTallCharacter(characterCode, imagePath));
    // Match the knit cucumber for round silhouettes, leaving more room for taller proportions.
    const targetHeight = hasTallSilhouette ? 100 : 85;
    const visibleHeight = bottom - top + 1;
    fit = {
      height: targetHeight * height / visibleHeight,
      bottom: -targetHeight * (height - bottom - 1) / visibleHeight,
    };
    cardCharacterFits.set(url.href, fit);
  }
  image.style.setProperty('--people-character-height', `${fit.height}%`);
  image.style.setProperty('--people-character-bottom', `${fit.bottom}%`);
  image.classList.add('is-height-normalized');
}

export function renderScene(item) {
  const scene = document.createElement('span');
  scene.className = 'people-card__scene';
  scene.setAttribute('aria-hidden', 'true');
  const backdrop = document.createElement('span');
  backdrop.className = 'people-card__backdrop';
  const background = getProfileBackgroundByItemId(item.background_item_id);
  if (background) {
    backdrop.dataset.backgroundItemId = background.itemId;
    backdrop.style.setProperty('--people-background', `url("${background.mobileImagePath || background.pcImagePath}")`);
  }
  const character = document.createElement('span');
  character.className = 'character-effect-wrap people-card__character';
  const image = document.createElement('img');
  image.className = 'character-effect-character';
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('load', () => fitCardCharacter(image));
  image.addEventListener('error', () => { image.src = './images/characters/cucumber.png'; }, {once: true});
  image.src = getAvatarSrc(item.character_image_url, './images/characters/cucumber.png');
  character.append(image);
  const effect = getCharacterEffectRenderMeta(item.effect_item_id, 'profile');
  if (effect) character.insertAdjacentHTML('beforeend', renderCharacterEffectHtml(effect));
  scene.append(backdrop, character);
  const frame = getProfileFrameByItemId(item.frame_item_id);
  if (frame) {
    scene.classList.add('has-frame');
    const cardStyle = {
      'BF-01': 'has-frame--rainbow',
      'BF-02': 'has-frame--shiny',
      'BF-03': 'has-frame--leaf',
      'BF-04': 'has-frame--christmas',
    }[item.frame_item_id];
    if (cardStyle) scene.classList.add(cardStyle);
    scene.style.setProperty('--people-frame', `url("${frame.cardImagePath || frame.pcImagePath}")`);
    scene.style.setProperty('--people-frame-mobile', `url("${frame.mobileImagePath || frame.pcImagePath}")`);
  }
  return scene;
}

function updateDisplayButtons(state) {
  state.root.querySelectorAll('[data-people-display]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.peopleDisplay === state.display));
  });
  state.root.querySelectorAll('[data-people-tab]').forEach(tab => {
    tab.href = pageHref({view: tab.dataset.peopleTab, display: state.display});
  });
}

function renderPeople(state, items, grid = state.grid) {
  if (grid === state.grid) {
    cleanupCharacterEffects(grid);
    state.message.hidden = true;
  }
  grid.replaceChildren();
  grid.dataset.display = state.display;
  for (const item of items) {
    const userId = String(item.user_id || '').trim();
    if (!userId) continue;
    const name = String(item.nickname || '').trim() || '회원';
    const card = document.createElement('div');
    card.className = 'people-card';
    card.setAttribute('role', 'listitem');
    const link = document.createElement('a');
    link.className = 'people-card__link';
    link.href = `./profile.html?user=${encodeURIComponent(userId)}`;
    link.setAttribute('aria-label', `${name} 프로필 보기`);
    const avatar = document.createElement('img');
    avatar.className = 'people-card__avatar';
    avatar.alt = '';
    avatar.width = 80;
    avatar.height = 80;
    avatar.loading = 'lazy';
    avatar.decoding = 'async';
    const src = getAvatarSrc(item.avatar_url);
    avatar.src = src;
    if (src === DEFAULT_AVATAR) avatar.classList.add('is-default');
    avatar.addEventListener('error', () => {
      avatar.classList.add('is-default');
      avatar.src = DEFAULT_AVATAR;
    }, { once: true });
    const nickname = document.createElement('h2');
    nickname.className = 'people-card__name';
    nickname.textContent = name;
    const cta = document.createElement('span');
    cta.className = 'people-card__cta';
    cta.textContent = '프로필 보기';
    const arrow = document.createElement('span');
    arrow.className = 'people-card__arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';
    cta.append(arrow);
    const level = document.createElement('span');
    level.className = 'people-card__level';
    level.textContent = `Lv. ${item.level || 1}`;
    const xp = document.createElement('span');
    xp.className = 'people-card__xp';
    xp.textContent = `${Number(item.total_xp || 0).toLocaleString('ko-KR')} XP`;
    const progress = document.createElement('progress');
    progress.className = 'people-card__progress';
    progress.max = item.next_level_xp || 100;
    progress.value = item.level_xp || 0;
    progress.setAttribute('aria-label', `${name} 다음 레벨 경험치 ${progress.value} / ${progress.max}`);
    xp.title = `다음 레벨까지 ${progress.max - progress.value} XP`;
    link.append(state.display === 'photo' ? avatar : renderScene(item), nickname, level, xp, progress, cta);
    card.append(link);
    grid.append(card);
  }
  if (grid === state.grid && state.display !== 'photo') prepareCharacterEffects(grid);
}

function renderPagination(state, total) {
  const disabled = state.busy;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  renderListPagination(state.pagination, {
    page: state.page,
    totalPages,
    disabled,
    hrefForPage: (page) => pageHref({
      view: state.view,
      display: state.display,
      search: state.search,
      page,
    }),
  });
  syncListSwipe(state.grid, {
    page: state.page,
    totalPages,
    disabled,
    onPageChange: (page) => loadPage(state, { page, swipe: true }),
    renderPreview(page, pane) {
      const items = state.previewPages?.get(page);
      if (items?.length) renderPeople(state, items, pane);
    },
  });
}

function renderSummary(state, data) {
  const total = Math.max(0, Number(data.total) || 0);
  const hasCount = Number.isFinite(Number(state.view === 'today' ? data.todayVisitCount : data.memberCount));
  const count = state.view === 'today' ? data.todayVisitCount : data.memberCount;
  state.totalLabel.textContent = hasCount ? (state.view === 'today' ? '금일 방문' : '회원') : (state.search ? '검색 결과' : state.view === 'today' ? '방문 회원' : '회원');
  state.total.textContent = Math.max(0, hasCount ? Number(count) : total).toLocaleString('ko-KR');
  const guests = Math.max(0, Number(data.guestCount) || 0);
  state.guestNote.hidden = state.view !== 'today';
  if (state.view === 'today') {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(data.date || '')) ? `${data.date.replaceAll('-', '.')} · ` : '';
    state.guestNote.textContent = `${date}한국 시간 기준이야. 비로그인 방문은 위 회원 수에 포함하지 않아.${Number.isFinite(Number(data.guestCount)) ? ` 비로그인 방문 ${guests.toLocaleString('ko-KR')}명.` : ''}`;
  }
  return total;
}

function clearSummary(state) {
  state.totalLabel.textContent = state.view === 'today' ? '금일 방문' : '회원';
  state.total.textContent = '—';
  state.guestNote.hidden = true;
}

async function loadPage(state, { page = state.page, swipe = false } = {}) {
  if (!isActive(state)) return;
  const request = ++state.request;
  const oldPage = state.page;
  const oldItems = state.items;
  const hasPreviousPreview = swipe && page - 1 === oldPage;
  const isCurrent = () => isActive(state) && request === state.request;
  setBusy(state, true);
  state.status.textContent = `${state.view === 'today' ? '오늘 방문한 회원' : '회원'} 목록을 불러오는 중이야.`;
  if (swipe) renderPagination(state, state.itemsTotal);
  else setMessage(state, '잠시만 기다려줘. 이웃들을 불러오고 있어.');

  const { view, search } = state;
  function fetchWindow(first, limit = 2 * PAGE_SIZE) {
    return loadSitePeople({ view, search, offset: (first - 1) * PAGE_SIZE, limit });
  }

  try {
    // Request the current page and a neighboring preview in one authorized read.
    let first = !hasPreviousPreview && page > 1 ? page - 1 : page;
    let data = await fetchWindow(first);
    if (!isCurrent()) return;
    let validPage = Math.min(page, Math.max(1, Math.ceil((Number(data.total) || 0) / PAGE_SIZE)));
    if (data.access === 'allowed' && validPage < first) {
      first = Math.max(1, validPage - 1);
      data = await fetchWindow(first);
      if (!isCurrent()) return;
      validPage = Math.min(page, Math.max(1, Math.ceil((Number(data.total) || 0) / PAGE_SIZE)));
    }

    state.form.hidden = false;
    if (data.access === 'login_required') {
      clearSummary(state);
      state.form.hidden = true;
      state.status.textContent = '오늘 방문한 회원 목록은 로그인한 회원에게 공개돼.';
      setMessage(state, '로그인하면 오늘 다녀간 이웃들의 닉네임과 아바타를 볼 수 있어.', { actionText: '로그인하기', href: './login.html' });
      return;
    }
    if (data.access === 'admin_required') {
      clearSummary(state);
      state.form.hidden = true;
      state.status.textContent = '이 목록은 관리자만 확인할 수 있어.';
      setMessage(state, '목록을 확인할 수 있는 권한이 없어.');
      return;
    }

    const total = renderSummary(state, data);
    state.itemsTotal = total;
    state.page = validPage;
    const href = () => pageHref({ view: state.view, display: state.display, search: state.search, page: validPage });
    if (swipe && validPage !== oldPage) history.pushState({ pjax: true }, '', href());
    else if (validPage !== page) history.replaceState(history.state, '', href());

    state.status.textContent = state.search
      ? `‘${state.search}’ 검색 결과 ${total.toLocaleString('ko-KR')}명`
      : `${state.view === 'today' ? '오늘 방문한 회원' : '함께하는 회원'} ${total.toLocaleString('ko-KR')}명 · 프로필을 눌러 이웃을 만나봐.`;
    const allItems = Array.isArray(data.items) ? data.items : [];
    const pages = new Map();
    if (swipe && Math.abs(validPage - oldPage) === 1 && oldItems?.length) {
      pages.set(oldPage, oldItems);
    }
    for (let offset = 0; offset < allItems.length; offset += PAGE_SIZE) {
      pages.set(first + offset / PAGE_SIZE, allItems.slice(offset, offset + PAGE_SIZE));
    }
    const items = pages.get(validPage) ?? [];
    if (!items.length) {
      setMessage(state, state.search ? '일치하는 닉네임이 없어. 다른 닉네임으로 찾아봐.' : state.view === 'today' ? '아직 오늘 방문한 회원이 없어.' : '표시할 회원이 아직 없어.');
      return;
    }
    state.items = items;
    state.previewPages = pages;
    renderPeople(state, items);

    const next = validPage + 1;
    if (next <= Math.ceil(total / PAGE_SIZE) && !pages.has(next)) {
      void fetchWindow(next, PAGE_SIZE).then((preview) => {
        if (isCurrent() && preview.access === 'allowed') pages.set(next, preview.items);
      }).catch(() => {});
    }
  } catch (error) {
    if (!isCurrent()) return;
    console.warn('[community-members] list load failed:', error?.message || error);
    state.status.textContent = '목록을 불러오지 못했어.';
    if (!swipe) {
      clearSummary(state);
      setMessage(state, '잠시 후 다시 시도해줘.', { actionText: '다시 불러오기', retry: true });
    }
  } finally {
    if (isCurrent()) {
      setBusy(state, false);
      if (state.items.length && state.message.hidden) renderPagination(state, state.itemsTotal);
    }
  }
}

export async function initCommunityMembers() {
  if (document.body?.dataset?.page !== 'community-members') return;
  const root = document.querySelector('[data-community-members]');
  if (!root) return;
  const existing = states.get(root);
  if (existing) return loadPage(existing);
  const query = new URL(window.location.href).searchParams;
  const state = {
    root,
    display: query.get('cards') === 'photo' ? 'photo' : 'character', items: [],
    view: getView(), search: String(query.get('q') || '').trim().slice(0, 80),
    page: Math.max(1, Math.min(10000, Math.floor(Number(query.get('page')) || 1))), request: 0,
    grid: root.querySelector('#peopleGrid'), status: root.querySelector('#peopleStatus'),
    message: root.querySelector('#peopleState'), pagination: root.querySelector('#peoplePagination'),
    form: root.querySelector('#peopleSearchForm'), input: root.querySelector('#peopleSearch'),
    submit: root.querySelector('#peopleSearchForm button[type="submit"]'), refresh: root.querySelector('#peopleRefresh'),
    totalLabel: root.querySelector('#peopleTotalLabel'), total: root.querySelector('#peopleTotal'),
    guestNote: root.querySelector('#peopleGuestNote'),
  };
  if (Object.values(state).some(value => value === null)) return;
  states.set(root, state);
  const today = state.view === 'today';
  root.querySelector('#peopleTitle').textContent = today ? '오늘 다녀간 이웃' : '함께하는 회원';
  root.querySelector('#peopleDescription').textContent = today ? '오늘 말린오이닷컴을 찾아온 회원들을 만나봐.' : '말린오이닷컴에서 함께 기록하는 이웃들을 만나봐.';
  root.querySelector('.people-directory').setAttribute('aria-label', today ? '오늘 방문한 회원 목록' : '회원 목록');
  root.querySelector('#peopleGrid').setAttribute('aria-label', today ? '오늘 방문한 회원 프로필' : '회원 프로필');
  root.querySelectorAll('[data-people-tab]').forEach(tab => {
    if (tab.dataset.peopleTab === state.view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  updateDisplayButtons(state);
  root.querySelectorAll('[data-people-display]').forEach(button => {
    button.addEventListener('click', () => {
      state.display = button.dataset.peopleDisplay === 'photo' ? 'photo' : 'character';
      updateDisplayButtons(state);
      history.replaceState(history.state, '', pageHref({view: state.view, display: state.display, search: state.search, page: state.page}));
      if (state.items.length && !state.message.hidden) return;
      if (state.items.length) {
        renderPeople(state, state.items);
        renderPagination(state, state.itemsTotal);
      }
    });
  });
  state.input.value = state.search;
  const applySearch = (search) => {
    state.search = search;
    state.page = 1;
    history.replaceState(history.state, '', pageHref({ view: state.view, display: state.display, search: state.search }));
    void loadPage(state);
  };
  state.form.addEventListener('submit', event => {
    event.preventDefault();
    applySearch(state.input.value.trim().slice(0, 80));
  });
  state.form.addEventListener('reset', event => {
    event.preventDefault();
    state.input.value = '';
    applySearch('');
  });
  state.refresh.addEventListener('click', () => void loadPage(state));
  if (!lifecycleBound) {
    lifecycleBound = true;
    supabase.auth.onAuthStateChange((event) => {
      const activeRoot = document.querySelector('[data-community-members]');
      const activeState = activeRoot && states.get(activeRoot);
      if (!activeState || activeState.view !== 'today') return;
      if (event === 'SIGNED_OUT') {
        activeState.request += 1;
        clearSummary(activeState);
        setBusy(activeState, false);
        activeState.form.hidden = true;
        activeState.status.textContent = '오늘 방문한 회원 목록은 로그인한 회원에게 공개돼.';
        setMessage(activeState, '로그인하면 오늘 다녀간 이웃들의 닉네임과 아바타를 볼 수 있어.', { actionText: '로그인하기', href: './login.html' });
      } else if (event === 'SIGNED_IN') {
        window.setTimeout(() => void loadPage(activeState), 0);
      }
    });
    window.addEventListener('auth-changed', () => {
      const activeRoot = document.querySelector('[data-community-members]');
      const activeState = activeRoot && states.get(activeRoot);
      if (activeState) void loadPage(activeState);
    });
  }
  await loadPage(state);
}
