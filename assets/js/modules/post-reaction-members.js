import { publicProfileHref } from './auth-store.js';
import { cleanupCharacterEffects, prepareCharacterEffects } from './character-effects.js';
import { getAvatarSrc, renderScene } from './community-members.js';
import { getReactionPostSecret, rememberReactionPostSecret } from './post-reaction-access.js';
import { loadPostById } from './posts-repo.js';
import { supabase } from './supabase-client.js';

const PAGE_SIZE = 24;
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

export async function initPostReactionMembers() {
  if (document.body.dataset.page !== 'post-reaction-members') return;
  const list = document.getElementById('postReactionMembersList');
  const title = document.getElementById('postReactionMembersTitle');
  const status = document.getElementById('postReactionMembersStatus');
  const back = document.getElementById('postReactionMembersBack');
  const more = document.getElementById('postReactionMembersMore');
  const unlock = document.getElementById('postReactionMembersUnlock');
  const password = document.getElementById('postReactionMembersPassword');
  if (!list || !title || !status || !back || !more || !unlock || !password) return;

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
  more.hidden = true;
  unlock.hidden = true;
  if (!validId) {
    status.textContent = '게시물을 찾을 수 없어.';
    return;
  }

  const events = new AbortController();
  const { signal } = events;
  const seen = new Set();
  let offset = 0;
  let generation = 0;
  let loading = false;
  const isCurrent = (request) => !signal.aborted && list.isConnected && request === generation;
  const clearMembers = () => {
    cleanupCharacterEffects(list);
    list.replaceChildren();
    seen.clear();
    offset = 0;
  };

  async function load(secret = getReactionPostSecret(id), submitted = false) {
    if (loading || signal.aborted) return;
    loading = true;
    const request = ++generation;
    const focusNextCard = offset > 0 && document.activeElement === more;
    more.disabled = true;
    list.setAttribute('aria-busy', 'true');
    status.textContent = '반응한 회원을 불러오는 중이야.';
    try {
      const { data, error } = await supabase.rpc('get_post_reaction_members', {
        p_post_id: Number(id),
        p_secret_password: secret || null,
        p_reaction_type: type === 'all' ? null : type,
        p_offset: offset,
        p_limit: PAGE_SIZE + 1,
      }).abortSignal(signal);
      if (!isCurrent(request)) return;
      if (error?.code === '42501') {
        clearMembers();
        more.hidden = true;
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
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error('Invalid reaction member list');
      if (submitted) rememberReactionPostSecret(id, secret);
      password.value = '';
      unlock.hidden = true;
      const page = data.slice(0, PAGE_SIZE);
      const cards = [];
      for (const row of page) {
        if (!row?.id || seen.has(row.id) || !REACTION_LABELS.has(row.reaction_type)) continue;
        seen.add(row.id);
        cards.push(memberCard(row));
      }
      list.append(...cards);
      cards.forEach(prepareCharacterEffects);
      offset += page.length;
      more.hidden = data.length <= PAGE_SIZE;
      more.textContent = '더 보기';
      status.textContent = seen.size
        ? `${seen.size.toLocaleString('ko-KR')}명의 회원을 표시했어.`
        : (type === 'all' ? '아직 반응한 회원이 없어.' : `아직 ‘${REACTION_LABELS.get(type)}’를 누른 회원이 없어.`);
      if (focusNextCard) cards[0]?.querySelector('a')?.focus();
    } catch {
      if (!isCurrent(request)) return;
      status.textContent = '회원 목록을 불러오지 못했어. 잠시 후 다시 시도해줘.';
      more.hidden = !unlock.hidden;
      more.textContent = '다시 시도';
    } finally {
      if (isCurrent(request)) {
        loading = false;
        more.disabled = false;
        list.setAttribute('aria-busy', 'false');
      }
    }
  }

  more.addEventListener('click', () => void load(), { signal });
  unlock.addEventListener('submit', (event) => {
    event.preventDefault();
    const secret = password.value.trim();
    if (!secret || loading) return;
    void load(secret, true);
  }, { signal });

  let viewerId;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    const nextId = session?.user?.id || null;
    if (viewerId !== undefined && viewerId !== nextId && !signal.aborted) {
      generation += 1;
      loading = false;
      clearMembers();
      more.hidden = true;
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
