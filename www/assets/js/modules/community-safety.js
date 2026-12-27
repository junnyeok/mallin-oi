import { supabase } from './supabase-client.js';
import { getCurrentUser, requireLogin } from './auth-store.js';

const reportReasons = new Map([
  ['abuse', '괴롭힘·혐오·폭력 또는 부적절한 내용'],
  ['spam', '스팸·사기'],
  ['child-safety', '아동 안전을 위협하는 내용'],
  ['other', '그 외 운영 기준 위반'],
]);
const labels = {
  post: '게시글',
  comment: '댓글',
  member: '회원',
  suggestion: '건의사항',
  'suggestion-reply': '건의사항 답변',
  qna: '질문',
  'qna-reply': '질문 답변',
};

let blockCache = null;

export async function getBlockedMemberIds() {
  const user = await getCurrentUser();
  if (!user) return new Set();
  if (blockCache?.userId === user.id) return blockCache.result;

  const result = (async () => {
    const { data, error } = await supabase.from('community_member_blocks').select('blocked_id');
    if (error) {
      blockCache = null;
      console.warn('[community] could not load blocked members:', error.code);
      return new Set();
    }
    return new Set(data.map(({ blocked_id }) => blocked_id));
  })();
  blockCache = { userId: user.id, result };
  return result;
}

export async function withoutBlockedMembers(rows, authorId = (row) => row.author_id) {
  const blocked = await getBlockedMemberIds();
  return rows.filter((row) => !blocked.has(authorId(row)));
}

export async function setCommunityMemberBlocked(memberId, blocked) {
  const { error } = blocked
    ? await supabase.from('community_member_blocks').insert({ blocked_id: memberId })
    : await supabase.from('community_member_blocks').delete().eq('blocked_id', memberId);
  if (error && error.code !== '23505') throw error;
  blockCache = null;
}

function element(tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function button(label, action) {
  const node = element('button', label);
  node.type = 'button';
  node.className = 'community-safety__button';
  node.addEventListener('click', action);
  return node;
}

export async function showCommunityReport({ kind, id, secretPassword = null }) {
  if (!(await requireLogin())) return;

  const dialog = element('dialog');
  dialog.className = 'community-safety__dialog';
  dialog.setAttribute('aria-labelledby', 'community-report-title');
  const title = element('h2', labels[kind] + ' 신고');
  title.id = 'community-report-title';
  const form = element('form');
  const label = element('label', '신고 사유');
  const reason = element('select');
  reason.required = true;
  reason.append(new Option('사유 선택', ''));
  for (const [value, text] of reportReasons) reason.append(new Option(text, value));
  label.append(reason);
  const status = element('p');
  status.setAttribute('role', 'status');
  const actions = element('div');
  actions.className = 'community-safety__actions';
  const submit = element('button', '신고 제출');
  submit.className = 'community-safety__button';
  submit.type = 'submit';
  actions.append(button('닫기', () => dialog.close()), submit);
  const notice = element('p', '신고 대상과 사유는 운영자가 검토할 수 있어요.');
  form.append(notice, label, status, actions);
  dialog.append(title, form);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const { error } = await supabase.rpc('report_community_content', {
      p_target_kind: kind,
      p_target_id: String(id),
      p_reason: reason.value,
      p_secret_password: secretPassword || null,
    });
    status.textContent = error
      ? (error.code === '54000' ? '오늘 신고 횟수를 모두 사용했어요.' : '신고를 접수하지 못했어요.')
      : '신고를 접수했어요. 운영자가 확인할게요.';
    if (error) submit.disabled = false;
    else reason.disabled = true;
  });
  document.body.append(dialog);
  dialog.showModal();
}

function compactActions(actions) {
  const details = element('details');
  details.className = 'community-safety__menu';
  details.name = 'comment-safety';
  const trigger = element('summary');
  trigger.className = 'community-safety__trigger';
  trigger.setAttribute('aria-label', '신고 및 차단');
  trigger.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4M2 9a10 10 0 0 1 2-6m18 6a10 10 0 0 0-2-6" />
  </svg>`;

  const panel = element('div');
  panel.className = 'community-safety__menu-panel';
  panel.append(...actions);
  panel.addEventListener('click', (event) => {
    if (!event.target.closest('button')) return;
    details.open = false;
    trigger.focus();
  });
  details.addEventListener('keydown', (event) => {
    if (!details.open || event.key !== 'Escape') return;
    event.stopPropagation();
    details.open = false;
    trigger.focus();
  });
  details.append(trigger, panel);
  return details;
}

document.addEventListener('click', (event) => {
  for (const menu of document.querySelectorAll('.community-safety__menu[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});

export async function mountCommunityActions(container, { authorId, kind, id, secretPassword = null, onBlock, compact = false }) {
  if (!container) return;
  container.replaceChildren();
  const user = await getCurrentUser();
  if (user?.id === authorId) return;
  const blocked = await getBlockedMemberIds();
  const actions = [];
  if (!blocked.has(authorId) && id) {
    actions.push(button(labels[kind] + ' 신고', () =>
      showCommunityReport({ kind, id, secretPassword })));
  }
  if (authorId) {
    const isBlocked = blocked.has(authorId);
    const change = button(isBlocked ? '차단 해제' : '회원 차단', async () => {
      if (!(await requireLogin())) return;
      if (!isBlocked && !confirm('이 회원의 글과 댓글을 숨길까요?')) return;
      change.disabled = true;
      try {
        await setCommunityMemberBlocked(authorId, !isBlocked);
      } catch {
        alert('차단 상태를 변경하지 못했어요.');
        change.disabled = false;
        return;
      }
      onBlock?.(isBlocked);
    });
    actions.push(change);
  }
  if (actions.length) container.append(...(compact ? [compactActions(actions)] : actions));
}

export async function mountCommunitySettings(container, isAdmin) {
  if (!container) return;
  const panels = container.querySelector('[data-community-panels]');
  if (!panels) return;
  const blocked = await getBlockedMemberIds();
  const { details, summary, list } = settingsPanel('차단한 회원');
  const count = element('span', `${blocked.size}명`);
  count.className = 'community-settings__count';
  summary.append(count);
  if (!blocked.size) list.append(settingsMessage('차단한 회원이 없어요.'));
  else {
    const { data } = await supabase.from('public_profiles').select('id,nickname').in('id', [...blocked]);
    for (const id of blocked) {
      const row = element('div');
      row.className = 'community-settings__row';
      const link = element('a', data?.find((member) => member.id === id)?.nickname || '차단한 회원');
      link.href = './profile.html?user=' + encodeURIComponent(id);
      row.append(link, button('차단 해제', async (event) => {
        const control = event.currentTarget;
        control.disabled = true;
        const { error } = await supabase.from('community_member_blocks').delete().eq('blocked_id', id);
        if (error) {
          control.disabled = false;
          alert('차단을 해제하지 못했어요.');
          return;
        }
        blockCache = null;
        if (row.contains(document.activeElement)) summary.focus();
        row.remove();
        blocked.delete(id);
        count.textContent = `${blocked.size}명`;
        if (!blocked.size) list.append(settingsMessage('차단한 회원이 없어요.'));
      }));
      list.append(row);
    }
  }
  panels.replaceChildren(details);
  if (isAdmin) {
    mountReportQueue(panels);
    const storage = element('a', '서버 저장 공간');
    storage.href = './chat.html?storage=1';
    const row = element('div');
    row.className = 'community-settings__row';
    row.append(storage);
    panels.append(row);
  }
}

function settingsPanel(title) {
  const details = element('details');
  details.className = 'community-settings__panel';
  const summary = element('summary', title);
  const list = element('div');
  list.className = 'community-settings__list';
  details.append(summary, list);
  return { details, summary, list };
}

function settingsMessage(text) {
  const message = element('p', text);
  message.className = 'community-settings__message';
  message.setAttribute('role', 'status');
  return message;
}

function mountReportQueue(container) {
  const { details, summary, list } = settingsPanel('신고 관리');
  container.append(details);
  let loadId = 0;
  details.addEventListener('toggle', async () => {
    const request = ++loadId;
    if (!details.open) return;
    list.replaceChildren(settingsMessage('신고를 불러오는 중이에요.'));
    const { data, error } = await supabase
      .from('community_reports')
      .select('id,target_kind,target_id,post_id,inquiry_thread_id,reason,created_at')
      .eq('resolved', false)
      .order('created_at', { ascending: true })
      .limit(100);
    if (request !== loadId || !details.open || !details.isConnected) return;
    list.replaceChildren();
    if (error || !data?.length) {
      list.append(settingsMessage(error ? '신고를 불러오지 못했어요.' : '처리 대기 중인 신고가 없어요.'));
      return;
    }
    for (const item of data) {
      const row = element('div');
      row.className = 'community-settings__row';
      const target = element('a', labels[item.target_kind] + ' #' + item.target_id);
      if (item.inquiry_thread_id) {
        const board = item.target_kind.startsWith('qna') ? 'qna' : 'suggestion';
        const base = window.Capacitor?.isNativePlatform?.() ? 'https://mallin-oi.com/' : window.location.href;
        const url = new URL(board + '.html', base);
        url.searchParams.set('thread', item.inquiry_thread_id);
        target.href = url.href;
      } else if (item.target_kind === 'member') {
        target.href = './profile.html?user=' + encodeURIComponent(item.target_id);
      } else {
        target.href = './post.html?id=' + encodeURIComponent(item.post_id) +
          (item.target_kind === 'comment' ? '&comment=' + encodeURIComponent(item.target_id) : '');
      }
      const info = element('div');
      info.className = 'community-settings__report';
      const date = element('time', new Date(item.created_at).toLocaleDateString('ko-KR'));
      date.dateTime = item.created_at;
      info.append(target, element('p', reportReasons.get(item.reason)), date);
      const resolve = button('검토 완료', async (event) => {
        const control = event.currentTarget;
        control.disabled = true;
        const { error } = await supabase.from('community_reports').update({ resolved: true }).eq('id', item.id);
        if (error) {
          control.disabled = false;
          alert('신고를 처리하지 못했어요.');
          return;
        }
        if (row.contains(document.activeElement)) summary.focus();
        row.remove();
        if (!list.childElementCount) list.append(settingsMessage('목록을 다시 열어 남은 신고를 확인하세요.'));
      });
      resolve.classList.add('community-settings__resolve');
      row.append(info, resolve);
      if (item.target_kind !== 'member') {
        const preview = element('details');
        preview.className = 'community-settings__preview';
        const body = element('p');
        preview.append(element('summary', '내용 확인'), body);
        preview.addEventListener('toggle', async () => {
          if (!preview.open) return;
          body.textContent = '내용을 불러오는 중이에요.';
          const { data, error } = await supabase.rpc('read_community_report_content', {
            p_report_id: item.id,
          });
          body.textContent = error ? '내용을 읽지 못했어요.' : data || '현재 확인할 본문이 없어요.';
        });
        row.append(preview);
      }
      list.append(row);
    }
  });
}
