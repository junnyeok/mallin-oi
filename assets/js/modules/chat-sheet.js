import { formatBytes, seoulTime } from './chat-history.js';
import { publicProfileHref, requireLogin } from './auth-store.js';
import { getBlockedMemberIds, setCommunityMemberBlocked, showCommunityReport } from './community-safety.js?v=20261227-05';
import { escape, icon, control, search, memberRow, defaultRoomName } from './chat-view.js?v=20261228-01';

export function initChatSheet(dialog, { userId, loadSelfProfile, request, refresh, leave, blocked }) {
  function open(title, content, { back, choosePeople = false, focusHeading = choosePeople } = {}) {
    const heading = `<h2 id="ctSheetTitle"${focusHeading ? ' tabindex="-1" autofocus' : ''}>${title}</h2>`;
    dialog.removeAttribute('aria-describedby');
    dialog.classList.toggle('ct-choose-sheet', choosePeople);
    dialog.innerHTML = `<div class="ct-title">${back
      ? `<div class="ct-sheet-heading">${control('sheet-back', 'back', '뒤로')}${heading}</div>`
      : heading}
      ${control('close', 'close', '닫기')}</div>${content}<p role="alert"></p>`;
    dialog.querySelector('[data-cmd="close"]').onclick = () => dialog.close();
    if (back) dialog.querySelector('[data-cmd="sheet-back"]').onclick = back;
    if (!dialog.open) dialog.showModal();
    if (focusHeading) dialog.querySelector('#ctSheetTitle').focus({ preventScroll: true });
  }
  dialog.onclose = () => {
    dialog.classList.remove('ct-choose-sheet');
    dialog.replaceChildren();
  };
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog || dialog.getAttribute('aria-busy') === 'true') return;
    const rect = dialog.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (dialog.getAttribute('aria-busy') === 'true') event.preventDefault();
  });

  function choose(room = null) {
    const existing = new Set(room ? room.members.map((person) => person.id) : [userId]);
    const directPeer = room?.kind === 'direct' ? room.members.find((person) => person.id !== userId) : null;
    const selected = new Map();
    const limit = 30 - existing.size;
    const hint = directPeer
      ? '초대하면 새 단체 채팅방이 열려. 기존 1:1 대화는 원래 방에 남아.'
      : room ? '새로 초대한 사람은 초대 후 메시지부터 볼 수 있어.' : '내 닉네임만 선택하면 나와의 채팅이 열려.';
    open(
      room ? '참여자 초대' : '새 채팅',
      `
      ${search('ctPeople', '닉네임 검색')}
      <div class="ct-choose-content">
        <div class="ct-chips"></div>
        <input class="ct-subject" aria-label="단체 채팅방 이름" placeholder="단체 채팅방 이름 (선택)" maxlength="40" hidden>
        <p class="ct-hint">${hint}</p>
        <ul class="ct-people" aria-label="회원 목록"></ul>
      </div>
      <button class="ct-primary" disabled>${room ? '초대하기' : '채팅 시작'}</button>`,
      { choosePeople: true },
    );
    const list = dialog.querySelector('ul');
    const chips = dialog.querySelector('.ct-chips');
    const input = dialog.querySelector('input');
    const title = dialog.querySelector('.ct-subject');
    const confirm = dialog.querySelector('.ct-primary');
    const error = dialog.querySelector('[role=alert]');
    input.closest('.ct-search').onmousedown = (event) => {
      if (event.button !== 0 || document.activeElement === input) return;
      // Avoid the native scroll-to-input before the keyboard is visible.
      event.preventDefault();
      input.focus({ preventScroll: true });
    };
    input.enterKeyHint = 'search';
    input.onkeydown = (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      input.blur();
      if (timer) {
        clearTimeout(timer);
        timer = null;
        void query();
      }
    };
    const selfProfile = room ? null : loadSelfProfile();
    const selectedOthers = () => [...selected.keys()].filter((id) => id !== userId);
    let people = [],
      timer,
      queryId = 0;

    function update() {
      error.textContent = '';
      const otherCount = selectedOthers().length;
      const selfOnly = !otherCount && selected.has(userId);
      title.hidden = !!room || otherCount < 2;
      confirm.textContent =
        (room ? '초대하기' : selfOnly ? '나와의 채팅 시작' : '채팅 시작') +
        (otherCount ? ` · ${otherCount}명` : '');
      confirm.disabled = !selected.size;
      chips.innerHTML = [...selected.values()]
        .map(
          (p) =>
            `<button data-person="${escape(p.id)}" aria-label="${escape(p.nickname)} 선택 해제">${escape(p.nickname)} ${icon('close')}</button>`,
        )
        .join('');
      for (const btn of list.querySelectorAll('[data-person]')) {
        const id = btn.dataset.person;
        const chosen = selected.has(id);
        btn.setAttribute('aria-pressed', String(chosen));
        btn.disabled = !chosen && id !== userId && otherCount >= limit;
      }
    }
    chips.onclick = list.onclick = (e) => {
      const id = e.target.closest('button')?.dataset.person;
      if (!id) return;
      if (!selected.delete(id) && (id === userId || selectedOthers().length < limit)) {
        const person = people.find((p) => p.id === id);
        if (person) selected.set(id, person);
      }
      update();
    };
    async function query() {
      const current = ++queryId;
      const value = input.value.trim();
      list.innerHTML = '<li class="chat-state">검색 중…</li>';
      const [result, own] = await Promise.allSettled([
        request('chat_people', { p_query: value }),
        selfProfile,
      ]);
      if (!list.isConnected || current !== queryId) return;
      people = result.status === 'fulfilled' ? result.value.filter((person) => !existing.has(person.id)) : [];
      const me = own.status === 'fulfilled' ? own.value : null;
      if (me?.nickname.toLowerCase().includes(value.toLowerCase())) people.unshift(me);
      const rows = people.map((person) => memberRow(person, person.id === userId, true)).join('');
      list.innerHTML =
        result.status === 'rejected'
          ? rows + '<li class="chat-state">회원 목록을 불러오지 못했어.</li>'
          : rows || '<li class="chat-state">선택할 수 있는 회원이 없어.</li>';
      update();
    }
    input.oninput = () => {
      ++queryId;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (input.isConnected) void query();
      }, 200);
    };
    confirm.onclick = async () => {
      if (!selected.size || dialog.inert) return;
      const p_member_ids = selectedOthers();
      const selfOnly = !p_member_ids.length;
      dialog.inert = true;
      try {
        let id;
        if (room && !directPeer) {
          await request('chat_invite', { p_room_id: room.id, p_member_ids });
          id = room.id;
        } else if (selfOnly) {
          id = await request('chat_create_self');
        } else {
          id = await request('chat_create', {
            p_member_ids: directPeer ? [directPeer.id, ...p_member_ids] : p_member_ids,
            p_title: title.hidden ? null : title.value.trim() || null,
          });
        }
        if (!list.isConnected) return;
        dialog.close();
        await refresh(id);
      } catch {
        error.textContent = selfOnly
          ? '나와의 채팅을 열지 못했어. 다시 시도해줘.'
          : '대화를 시작할 수 없어. 참여자와 연결 상태를 확인해줘.';
      } finally {
        dialog.inert = false;
      }
    };
    void query();
  }

  function admin(data) {
    open('서버 저장 공간', '<div class="ct-storage"></div>');
    const box = dialog.querySelector('.ct-storage');
    try {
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
      `<p id="ctBlockNotice" class="ct-sheet-note">회원을 차단하면 서로의 메시지가 보이지 않아. 그래도 차단할까?</p>
      <div class="ct-sheet-actions">
        <button type="button" data-block-no>아니요</button>
        <button type="button" data-block-yes>예</button>
      </div>`,
      { back },
    );
    dialog.setAttribute('aria-describedby', 'ctBlockNotice');
    const no = dialog.querySelector('[data-block-no]');
    const yes = dialog.querySelector('[data-block-yes]');
    no.onclick = back;
    yes.onclick = () => void applyMemberBlock(yes, member.id, true);
    no.focus();
  }

  function confirmLeave(room, back) {
    const notice = room.kind === 'self'
      ? '나가면 이전 메시지와 첨부파일을 다시 볼 수 없어.'
      : '나가면 내 채팅 목록에서 이 방이 사라지고 이전 메시지와 첨부파일을 다시 볼 수 없어. 다른 참여자의 대화와 첨부파일은 그대로 남아.';
    open(
      '채팅방 나가기',
      `<p id="ctLeaveNotice" class="ct-sheet-note">${notice}</p>
      <div class="ct-sheet-actions">
        <button type="button" data-leave-no>취소</button>
        <button type="button" data-leave-yes>나가기</button>
      </div>`,
      { back },
    );
    dialog.setAttribute('aria-describedby', 'ctLeaveNotice');
    const cancel = dialog.querySelector('[data-leave-no]');
    const confirm = dialog.querySelector('[data-leave-yes]');
    const error = dialog.querySelector('[role=alert]');
    const buttons = dialog.querySelectorAll('button');
    cancel.onclick = back || (() => dialog.close());
    cancel.focus({ preventScroll: true });
    confirm.onclick = async () => {
      dialog.setAttribute('aria-busy', 'true');
      buttons.forEach((button) => { button.disabled = true; });
      error.textContent = '';
      try {
        await request('chat_leave', { p_room_id: room.id });
        dialog.close();
        leave(room.id);
      } catch {
        error.textContent = '채팅방에서 나가지 못했어. 다시 시도해줘.';
      } finally {
        dialog.removeAttribute('aria-busy');
        buttons.forEach((button) => { button.disabled = false; });
        if (dialog.open && confirm.isConnected) confirm.focus({ preventScroll: true });
      }
    };
  }

  function memberActions(room, member, isBlocked, focusBlock = false) {
    open(
      escape(member.nickname || '말린오이 회원'),
      `<div class="ct-member-action-list">
        <a href="${escape(publicProfileHref(member.id))}" data-member-profile>${icon('profile')} 프로필 방문</a>
        ${isBlocked ? '' : `<button type="button" data-member-report>${icon('report')} 회원 신고</button>`}
        <button type="button" data-member-block>${icon('block')} ${isBlocked ? '차단 해제' : '회원 차단'}</button>
      </div>`,
      { back: () => info(room, member.id) },
    );
    const report = dialog.querySelector('[data-member-report]');
    const block = dialog.querySelector('[data-member-block]');
    if (report) report.onclick = () => void showCommunityReport({ kind: 'member', id: member.id });
    block.onclick = () => {
      if (isBlocked) void applyMemberBlock(block, member.id, false);
      else confirmBlock(member, () => memberActions(room, member, isBlocked, true));
    };
    (focusBlock ? block : dialog.querySelector('[data-member-profile]')).focus({ preventScroll: true });
  }

  function bindRoomTitle(room) {
    const form = dialog.querySelector('.ct-room-title');
    const input = form.querySelector('input');
    const save = form.querySelector('button');
    const error = form.querySelector('[role=alert]');
    const original = room.personal_title || '';
    input.placeholder = defaultRoomName(room, userId);
    input.value = original || room.title || '';
    input.oninput = () => {
      error.textContent = '';
      const next = input.value.trim();
      save.disabled = next === original || (!original && next === room.title);
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const value = input.value.trim();
      input.blur();
      input.readOnly = save.disabled = true;
      error.textContent = '';
      try {
        await request('chat_set_title', { p_room_id: room.id, p_title: value });
        if (form.isConnected && dialog.open) dialog.close();
        await refresh();
      } catch {
        input.readOnly = save.disabled = false;
        error.textContent = '제목을 저장하지 못했어. 다시 시도해줘.';
      }
    };
  }

  function info(room, focusMemberId) {
    const isGroup = room.kind === 'group';
    const canInvite = room.members.length < 30 &&
      (isGroup || (room.kind === 'direct' && room.members.length === 2 && room.members.some((p) => p.id === userId)));
    open(
      '채팅방 정보',
      `<form class="ct-room-title">
        <label for="ctRoomTitle">채팅방 제목</label>
        <span id="ctTitleNote">나에게만 보여</span>
        <input id="ctRoomTitle" class="ct-subject" aria-describedby="ctTitleNote" enterkeyhint="done" maxlength="40" autocomplete="off">
        <button type="submit" data-title-save disabled>저장</button>
        <p role="alert"></p>
      </form>
      ${isGroup ? `<p class="ct-hint">참여자 ${room.members.length}명</p>` : ''}
      ${canInvite ? `<button class="ct-add">${icon('invite')} 참여자 초대</button>` : ''}
      <ul class="ct-people">${room.members.map((p) => memberRow(p, p.id === userId)).join('')}</ul>
      ${isGroup || room.kind === 'self' ? '<button class="ct-leave">채팅방 나가기</button>' : ''}`,
      { focusHeading: !focusMemberId },
    );
    bindRoomTitle(room);
    dialog.querySelector('.ct-add')?.addEventListener('click', () => choose(room));
    dialog.querySelector('.ct-leave')?.addEventListener('click', () => confirmLeave(room, () => info(room)));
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
            dialog.querySelector(':scope > [role=alert]').textContent = '회원 메뉴를 열지 못했어. 다시 시도해줘.';
        } finally {
          trigger.disabled = false;
        }
      };
      if (member.id === focusMemberId) trigger.focus();
    }
  }
  return { choose, info, admin, confirmLeave };
}
