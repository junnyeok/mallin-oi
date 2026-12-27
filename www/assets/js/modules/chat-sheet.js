import { formatBytes, seoulTime } from './chat-history.js';
import { requireLogin } from './auth-store.js';
import { getBlockedMemberIds, setCommunityMemberBlocked, showCommunityReport } from './community-safety.js?v=20261227-04';
import { escape, icon, control, search, memberRow } from './chat-view.js?v=20261227-04';

export function initChatSheet(dialog, { userId, request, refresh, leave, blocked }) {
  function open(title, content, back) {
    const heading = `<h2 id="ctSheetTitle">${title}</h2>`;
    dialog.removeAttribute('aria-describedby');
    dialog.innerHTML = `<div class="ct-title">${back
      ? `<div class="ct-sheet-heading">${control('sheet-back', 'back', '뒤로')}${heading}</div>`
      : heading}
      ${control('close', 'close', '닫기')}</div>${content}<p role="alert"></p>`;
    dialog.querySelector('[data-cmd="close"]').onclick = () => dialog.close();
    if (back) dialog.querySelector('[data-cmd="sheet-back"]').onclick = back;
    if (!dialog.open) dialog.showModal();
  }
  dialog.onclose = () => dialog.replaceChildren();
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      dialog.close();
  });

  function choose(room = null) {
    const existing = new Set(room ? room.members.map((person) => person.id) : [userId]);
    const selected = new Map();
    const limit = 30 - existing.size;
    open(
      room ? '참여자 초대' : '새 채팅',
      `
      ${search('ctPeople', '닉네임 검색')}
      <div class="ct-chips"></div>
      <input class="ct-subject" aria-label="단체 채팅방 이름" placeholder="단체 채팅방 이름 (선택)" maxlength="40" hidden>
      <p class="ct-hint">${room ? '새로 초대한 사람은 초대 후 메시지부터 볼 수 있어.' : '두 명 이상 선택하면 단체 채팅이 시작돼.'}</p>
      <ul class="ct-people"></ul>
      <button class="ct-primary" disabled>${room ? '초대하기' : '채팅 시작'}</button>`,
    );
    const list = dialog.querySelector('ul');
    const chips = dialog.querySelector('.ct-chips');
    const input = dialog.querySelector('input');
    const title = dialog.querySelector('.ct-subject');
    const confirm = dialog.querySelector('.ct-primary');
    const error = dialog.querySelector('[role=alert]');
    let people = [],
      timer,
      queryId = 0;

    function update() {
      error.textContent = '';
      title.hidden = !!room || selected.size < 2;
      confirm.textContent =
        (room ? '초대하기' : '채팅 시작') + (selected.size ? ` · ${selected.size}명` : '');
      confirm.disabled = !selected.size;
      chips.innerHTML = [...selected.values()]
        .map(
          (p) =>
            `<button data-person="${escape(p.id)}" aria-label="${escape(p.nickname)} 선택 해제">${escape(p.nickname)} ${icon('close')}</button>`,
        )
        .join('');
      for (const btn of list.querySelectorAll('[data-person]')) {
        const chosen = selected.has(btn.dataset.person);
        btn.setAttribute('aria-pressed', String(chosen));
        btn.disabled = !chosen && selected.size >= limit;
      }
    }
    chips.onclick = list.onclick = (e) => {
      const id = e.target.closest('button')?.dataset.person;
      if (!id) return;
      if (!selected.delete(id) && selected.size < limit)
        selected.set(
          id,
          people.find((p) => p.id === id),
        );
      update();
    };
    async function query() {
      const current = ++queryId;
      list.innerHTML = '<li class="chat-state">검색 중…</li>';
      try {
        const result = await request('chat_people', { p_query: input.value.trim() });
        if (!list.isConnected || current !== queryId) return;
        people = result.filter((person) => !existing.has(person.id));
        list.innerHTML =
          people.map((p) => memberRow(p, false, true)).join('') ||
          '<li class="chat-state">선택할 수 있는 회원이 없어.</li>';
        update();
      } catch {
        if (current === queryId)
          list.innerHTML = '<li class="chat-state">회원 목록을 불러오지 못했어.</li>';
      }
    }
    input.oninput = () => {
      ++queryId;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (input.isConnected) void query();
      }, 200);
    };
    confirm.onclick = async () => {
      const p_member_ids = [...selected.keys()];
      if (!p_member_ids.length) return;
      dialog.inert = true;
      try {
        const id = room
          ? await request('chat_invite', { p_room_id: room.id, p_member_ids })
          : await request('chat_create', {
              p_member_ids,
              p_title: title.hidden ? null : title.value.trim() || null,
            });
        if (!list.isConnected) return;
        dialog.close();
        await refresh(room ? room.id : id);
      } catch {
        error.textContent = '대화를 시작할 수 없어. 참여자와 연결 상태를 확인해줘.';
      } finally {
        dialog.inert = false;
      }
    };
    input.focus();
    void query();
  }

  async function admin(snapshot) {
    open('서버 저장 공간', '<div class="ct-storage"><p>사용량을 확인하고 있어.</p></div>');
    const box = dialog.querySelector('.ct-storage');
    try {
      const data = snapshot || (await request('chat_capacity_summary'));
      if (!box.isConnected || !dialog.open) return;
      if (!data) return dialog.close();
      const current = data.months[0];
      if (!current) {
        box.textContent = '아직 집계된 사용량이 없어.';
        return;
      }
      const quota = Number(data.capacity_bytes);
      const pct = quota ? (current.used_bytes * 100) / quota : null;
      const rows = data.months
        .map((m, i) => {
          const prev = data.months[i + 1];
          const change = prev ? m.chat_bytes - prev.chat_bytes : null;
          const delta =
            change === null
              ? '—'
              : (change > 0 ? '+' : change < 0 ? '−' : '') + formatBytes(Math.abs(change));
          return `<tr><td>${escape(m.month)}</td><td>${formatBytes(m.used_bytes)}</td><td>${formatBytes(m.chat_bytes)}</td><td>${delta}</td></tr>`;
        })
        .join('');
      box.innerHTML = `<h3>데이터베이스 전체</h3>
        <strong>${formatBytes(current.used_bytes)}${quota ? ' / ' + formatBytes(quota) : ''}</strong>
        ${
          quota
            ? `<div class="ct-meter"><span style="width:${Math.min(pct, 100)}%"></span></div>
        <p>사용률 <b>${pct.toFixed(1)}%</b></p>`
            : ''
        }
        <p>채팅 데이터 <b>${formatBytes(current.chat_bytes)}</b></p>
        <div class="ct-hint">${seoulTime(current.sampled_at)} 집계 (한국 시간)<br>${quota ? '사용률이 70%, 85%, 95%를 넘으면 관리자에게 알려줘.' : '용량 한도를 설정하면 관리자에게 사용량을 알려줘.'}</div>
        <h3>월별 저장 공간</h3>
        <table><thead><tr><th>월</th><th>전체</th><th>채팅</th><th>채팅 증감</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="ct-hint">각 달의 마지막 집계 기준이야. 채팅 용량에는 파일과 검색용 데이터도 포함돼.</div>`;
    } catch {
      box.textContent = '저장 공간을 확인할 수 없어.';
    }
  }

  async function applyMemberBlock(button, memberId, nextBlocked) {
    const error = dialog.querySelector('[role=alert]');
    button.disabled = true;
    error.textContent = '';
    try {
      if (!(await requireLogin()) || !button.isConnected) return;
      await setCommunityMemberBlocked(memberId, nextBlocked);
    } catch {
      error.textContent = '차단 상태를 변경하지 못했어. 다시 시도해줘.';
      return;
    } finally {
      button.disabled = false;
    }
    if (button.isConnected) dialog.close();
    blocked();
  }

  function confirmBlock(member, back) {
    open(
      '회원 차단',
      `<p id="ctBlockNotice" class="ct-block-note">회원을 차단하면 서로의 메시지가 보이지 않아. 그래도 차단할까?</p>
      <div class="ct-block-actions">
        <button type="button" data-block-no>아니요</button>
        <button type="button" data-block-yes>예</button>
      </div>`,
      back,
    );
    dialog.setAttribute('aria-describedby', 'ctBlockNotice');
    const no = dialog.querySelector('[data-block-no]');
    const yes = dialog.querySelector('[data-block-yes]');
    no.onclick = back;
    yes.onclick = () => void applyMemberBlock(yes, member.id, true);
    no.focus();
  }

  function memberActions(room, member, isBlocked, focusBlock = false) {
    open(
      escape(member.nickname || '말린오이 회원'),
      `<div class="ct-member-action-list">
        ${isBlocked ? '' : `<button type="button" data-member-report>${icon('report')} 회원 신고</button>`}
        <button type="button" data-member-block>${icon('block')} ${isBlocked ? '차단 해제' : '회원 차단'}</button>
      </div>`,
      () => info(room, member.id),
    );
    const report = dialog.querySelector('[data-member-report]');
    const block = dialog.querySelector('[data-member-block]');
    if (report) report.onclick = () => void showCommunityReport({ kind: 'member', id: member.id });
    block.onclick = () => {
      if (isBlocked) void applyMemberBlock(block, member.id, false);
      else confirmBlock(member, () => memberActions(room, member, isBlocked, true));
    };
    (focusBlock ? block : (report || block)).focus();
  }

  function info(room, focusMemberId) {
    const isGroup = room.kind === 'group';
    open(
      '채팅방 정보',
      `${isGroup ? `<p class="ct-hint">참여자 ${room.members.length}명</p>` : ''}
      ${isGroup && room.members.length < 30 ? `<button class="ct-add">${icon('invite')} 참여자 초대</button>` : ''}
      <ul class="ct-people">${room.members.map((p) => memberRow(p, p.id === userId)).join('')}</ul>
      ${isGroup ? '<button class="ct-leave">채팅방 나가기</button>' : ''}`,
    );
    dialog.querySelector('.ct-add')?.addEventListener('click', () => choose(room));
    dialog.querySelector('.ct-leave')?.addEventListener('click', async (e) => {
      if (!confirm('채팅방을 나갈까? 다시 초대돼도 이전 대화는 볼 수 없어.')) return;
      e.target.disabled = true;
      try {
        await request('chat_leave', { p_room_id: room.id });
        dialog.close();
        leave();
      } catch {
        e.target.disabled = false;
        dialog.querySelector('[role=alert]').textContent = '채팅방 나가기에 실패했어. 다시 시도해줘.';
      }
    });
    for (const trigger of dialog.querySelectorAll('[data-member]')) {
      const member = room.members.find((p) => p.id === trigger.dataset.member);
      if (!member) continue;
      trigger.onclick = async () => {
        trigger.disabled = true;
        try {
          const ids = await getBlockedMemberIds();
          if (trigger.isConnected && dialog.open) memberActions(room, member, ids.has(member.id));
        } catch {
          if (trigger.isConnected)
            dialog.querySelector('[role=alert]').textContent = '회원 메뉴를 열지 못했어. 다시 시도해줘.';
        } finally {
          trigger.disabled = false;
        }
      };
      if (member.id === focusMemberId) trigger.focus();
    }
  }
  return { choose, info, admin };
}
