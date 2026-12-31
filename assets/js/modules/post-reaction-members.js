import { publicProfileHref } from './auth-store.js';
import { cleanupCharacterEffects, prepareCharacterEffects } from './character-effects.js';
import { getAvatarSrc, renderScene } from './community-members.js';
import { PAGES_PER_GROUP, renderListPagination } from './list-pagination.js';
import { syncListSwipe } from './list-swipe.js';
import { getReactionPostSecret, rememberReactionPostSecret } from './post-reaction-access.js';
import { loadPostById } from './posts-repo.js';
import { supabase } from './supabase-client.js';
import { acknowledgeRelatedPage } from './notification-visit.js';

const PAGE_SIZE = 24;
const RPC_ROW_LIMIT = 100;
const REACTION_LABELS = new Map([['like', '좋아요'], ['dislike', '참신해요']]);
const DEFAULT_AVATAR = './images/logo-home.png';
let activeView;

function memberCard(row) {
  const name = String(row.nickname || '').trim() || '회원';
  const card = document.createElement('div');
  card.className = 'reaction-member people-card';
  card.setAttribute('role', 'listitem');
  card.dataset.reactionType = row.reaction_type;

  const link = document.createElement('a');
  link.className = 'reaction-member__link people-card__link';
  link.href = publicProfileHref(row.id);
  const reaction = REACTION_LABELS.get(row.reaction_type);
  link.setAttribute('aria-label', `${name} 프로필 보기 · ${reaction}`);
  const scene = renderScene({
    character_image_url: row.equipped_character_image_url,
    effect_item_id: row.equipped_character_effect_item_id,
    background_item_id: row.equipped_profile_background_item_id,
    frame_item_id: row.equipped_profile_frame_item_id,
  });

  const identity = document.createElement('span');
  identity.className = 'reaction-member__identity';
  const avatar = document.createElement('img');
  avatar.className = 'reaction-member__avatar';
  avatar.alt = '';
  avatar.width = 32;
  avatar.height = 32;
  avatar.loading = 'lazy';
  avatar.decoding = 'async';
  avatar.addEventListener('error', () => { avatar.src = DEFAULT_AVATAR; }, { once: true });
  avatar.src = getAvatarSrc(row.profile_image_url, DEFAULT_AVATAR);
  const nickname = document.createElement('span');
  nickname.className = 'reaction-member__name';
  nickname.textContent = name;
  identity.append(avatar, nickname);

  const badge = document.createElement('span');
  badge.className = 'reaction-member__reaction';
  badge.dataset.reactionType = row.reaction_type;
  badge.textContent = reaction;
  link.append(scene, identity, badge);
  card.append(link);
  return card;
}

function memberCards(rows) {
  const seen = new Set();
  const cards = [];
  for (const row of rows) {
    if (!row?.id || seen.has(row.id) || !REACTION_LABELS.has(row.reaction_type)) continue;
    seen.add(row.id);
    cards.push(memberCard(row));
  }
  return cards;
}

export async function initPostReactionMembers() {
  if (document.body.dataset.page !== 'post-reaction-members') return;
  const list = document.getElementById('postReactionMembersList');
  const title = document.getElementById('postReactionMembersTitle');
  const status = document.getElementById('postReactionMembersStatus');
  const back = document.getElementById('postReactionMembersBack');
  const pager = document.getElementById('postReactionMembersPager');
  const retry = document.getElementById('postReactionMembersRetry');
  const unlock = document.getElementById('postReactionMembersUnlock');
  const password = document.getElementById('postReactionMembersPassword');
  if (!list || !title || !status || !back || !pager || !retry || !unlock || !password) return;

  const query = new URL(window.location.href).searchParams;
  const id = query.get('id') || '';
  const type = REACTION_LABELS.has(query.get('type')) ? query.get('type') : 'all';
  if (activeView?.list === list && activeView.id === id && activeView.type === type) return;
  activeView?.dispose();
  const filters = document.querySelectorAll('[data-reaction-members-filter]');
  const validId = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  back.href = validId ? `./post.html?id=${id}` : './posts-all.html';
  title.textContent = type === 'all' ? '게시물에 반응한 회원' : `‘${REACTION_LABELS.get(type)}’를 누른 회원`;
  for (const filter of filters) {
    const value = filter.dataset.reactionMembersFilter;
    if (validId) filter.href = `./post-reaction-members.html?id=${id}&type=${value}`;
    else filter.removeAttribute('href');
    if (value === type) filter.setAttribute('aria-current', 'page');
    else filter.removeAttribute('aria-current');
  }
  pager.hidden = true;
  retry.hidden = true;
  unlock.hidden = true;
  if (!validId) {
    status.textContent = '게시물을 찾을 수 없어.';
    return;
  }

  const events = new AbortController();
  const { signal } = events;
  let page = 1;
  let totalPages = 1;
  let retryPage = 1;
  let generation = 0;
  let loading = false;
  let currentRows = [];
  let previewPages = new Map();
  const isCurrent = (request) => !signal.aborted && list.isConnected && request === generation;

  function renderPager(disabled = false) {
    renderListPagination(pager, {
      page,
      totalPages,
      disabled,
      onPageChange: (nextPage) => void load(nextPage),
    });
    syncListSwipe(list, {
      page,
      totalPages,
      disabled,
      onPageChange: (nextPage) => load(nextPage),
      renderPreview(nextPage, pane) {
        const rows = previewPages.get(nextPage);
        if (rows?.length) pane.replaceChildren(...memberCards(rows));
      },
    });
  }

  function resetMembers() {
    cleanupCharacterEffects(list);
    list.replaceChildren();
    page = 1;
    totalPages = 1;
    retryPage = 1;
    currentRows = [];
    previewPages.clear();
    renderPager();
  }

  function requestRows(secret, offset, limit) {
    return supabase.rpc('get_post_reaction_members', {
      p_post_id: Number(id),
      p_secret_password: secret || null,
      p_reaction_type: type === 'all' ? null : type,
      p_offset: offset,
      p_limit: limit,
    }).abortSignal(signal);
  }

  async function fetchPage(targetPage, secret, request) {
    const offset = (targetPage - 1) * PAGE_SIZE;
    const groupEnd = Math.ceil(targetPage / PAGES_PER_GROUP) * PAGES_PER_GROUP;
    const nextGroupOffset = groupEnd * PAGE_SIZE;
    const limit = Math.min(RPC_ROW_LIMIT, nextGroupOffset - offset + PAGE_SIZE);
    const result = await requestRows(secret, offset, limit);
    if (!isCurrent(request) || result.error) return result;
    if (!Array.isArray(result.data)) throw new Error('Invalid reaction member list');
    if (!result.data.length && targetPage > 1) return fetchPage(1, secret, request);

    let availablePages = Math.max(1, Math.ceil((offset + result.data.length) / PAGE_SIZE));
    if (result.data.length === limit && offset + limit <= nextGroupOffset) {
      // The RPC limit can end inside the last page of the current group.
      const nextGroup = await requestRows(secret, nextGroupOffset, 1);
      if (!isCurrent(request) || nextGroup.error) return nextGroup;
      if (!Array.isArray(nextGroup.data)) throw new Error('Invalid reaction member list');
      if (nextGroup.data.length) availablePages = groupEnd + 1;
    }
    return {
      rows: result.data.slice(0, PAGE_SIZE),
      nextRows: result.data.slice(PAGE_SIZE, PAGE_SIZE * 2),
      page: targetPage,
      totalPages: availablePages,
    };
  }

  async function load(targetPage = 1, secret = getReactionPostSecret(id), submitted = false) {
    if (loading || signal.aborted) return;
    loading = true;
    const request = ++generation;
    const focusedControl = document.activeElement;
    const restoreFocus = pager.contains(focusedControl) || focusedControl === retry;
    retryPage = targetPage;
    retry.disabled = true;
    renderPager(true);
    list.setAttribute('aria-busy', 'true');
    status.textContent = '반응한 회원을 불러오는 중이야.';
    try {
      const result = await fetchPage(targetPage, secret, request);
      if (!isCurrent(request)) return;
      if (result.error?.code === '42501') {
        resetMembers();
        retry.hidden = true;
        const post = await loadPostById(id, null, { includeCommentCount: false });
        if (!isCurrent(request)) return;
        const canUnlock = Boolean(post?.isPrivate && !post.isUnlocked);
        unlock.hidden = !canUnlock;
        status.textContent = canUnlock
          ? (submitted ? '비밀번호를 다시 확인해줘.' : '게시물 비밀번호를 입력하면 반응한 회원을 볼 수 있어.')
          : '이 게시물의 반응 목록을 볼 수 없어.';
        if (submitted && canUnlock) password.focus();
        return;
      }
      if (result.error) throw result.error;
      if (submitted) rememberReactionPostSecret(id, secret);
      password.value = '';
      unlock.hidden = true;
      retry.hidden = true;
      const previousRows = result.page === page + 1 ? currentRows : previewPages.get(result.page - 1);
      page = result.page;
      totalPages = result.totalPages;
      currentRows = result.rows;
      previewPages = new Map([
        [page - 1, previousRows],
        [page + 1, result.nextRows],
      ]);

      const cards = memberCards(currentRows);
      cleanupCharacterEffects(list);
      list.replaceChildren(...cards);
      cards.forEach(prepareCharacterEffects);
      status.textContent = cards.length
        ? `${cards.length.toLocaleString('ko-KR')}명의 회원을 표시했어.`
        : (type === 'all' ? '아직 반응한 회원이 없어.' : `아직 ‘${REACTION_LABELS.get(type)}’를 누른 회원이 없어.`);
      acknowledgeRelatedPage({ page: 'post-reaction-members', id, reaction: type }, list, () => isCurrent(request));
    } catch {
      if (!isCurrent(request)) return;
      status.textContent = '회원 목록을 불러오지 못했어. 잠시 후 다시 시도해줘.';
      retry.hidden = !unlock.hidden;
    } finally {
      if (isCurrent(request)) {
        loading = false;
        retry.disabled = false;
        renderPager();
        list.setAttribute('aria-busy', 'false');
        if (restoreFocus && (document.activeElement === document.body || document.activeElement === focusedControl)) {
          const nextFocus = retry.hidden
            ? pager.querySelector('[aria-current="page"]') || list.querySelector('a')
            : retry;
          nextFocus?.focus({ preventScroll: true });
        }
      }
    }
  }

  retry.addEventListener('click', () => void load(retryPage), { signal });
  unlock.addEventListener('submit', (event) => {
    event.preventDefault();
    const secret = password.value.trim();
    if (!secret || loading) return;
    void load(1, secret, true);
  }, { signal });

  let viewerId;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    const nextId = session?.user?.id || null;
    if (viewerId !== undefined && viewerId !== nextId && !signal.aborted) {
      generation += 1;
      loading = false;
      resetMembers();
      retry.hidden = true;
      unlock.hidden = true;
      password.value = '';
      rememberReactionPostSecret(id, '');
      window.setTimeout(() => void load(), 0);
    }
    viewerId = nextId;
  });
  function dispose() {
    events.abort();
    subscription.unsubscribe();
    cleanupCharacterEffects(list);
    activeView = undefined;
  }
  activeView = { list, id, type, dispose };
  window.addEventListener('mallin:before-pjax-swap', dispose, { once: true, signal });
  await load();
}
