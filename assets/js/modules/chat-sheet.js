import { exportChat } from './chat-files.js';
import { formatBytes, seoulTime } from './chat-history.js';
import { mountCommunityActions } from './community-safety.js';
import { escape, icon, control, search, memberRow, roomName } from './chat-view.js';

export function initChatSheet(dialog, { userId, request, refresh, leave, blocked, cleared }) {
  function open(title, content) {
    dialog.innerHTML = `<div class="ct-title"><h2 id="ctSheetTitle">${title}</h2>
      ${control('close', 'close', '닫기')}</div>${content}<p role="alert"></p>`;
    dialog.querySelector('[data-cmd="close"]').onclick = () => dialog.close();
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

  async function manage(room) {
    open('대화 관리', `<div class="ct-storage"><p class="ct-hint">용량을 확인하고 있어.</p></div>`);
    const box = dialog.querySelector('.ct-storage');
    const error = dialog.querySelector('[role=alert]');
    try {
      const data = await request('chat_storage', { p_room_id: room.id });
      if (!box.isConnected || !dialog.open) return;
      const count = Number(data.message_count);
      const old = Number(data.older_90_count);
      const name = escape(roomName(room, userId));
      const files = Number(data.attachment_bytes);
      const rows = data.monthly
        .map(
          (m) =>
            `<tr><td>${escape(m.month)}</td><td>${m.message_count.toLocaleString()}개</td><td>${formatBytes(m.body_bytes)}</td><td>${formatBytes(m.attachment_bytes)}</td></tr>`,
        )
        .join('');
      box.innerHTML = `<h3>${name}</h3>
        <strong>${count.toLocaleString()}개 · ${formatBytes(Number(data.body_bytes) + files)}</strong>
        <div class="ct-hint">메시지와 이모티콘은 1년, 첨부파일은 30일간 보관해. 기간이 지나면 바로 볼 수 없게 돼. 메시지는 매일 새벽 4시(한국 시간)에, 첨부파일은 15분마다 자동으로 정리해.</div>
        ${data.expiring_count ? `<div class="ct-deadline">30일 안에 메시지 ${data.expiring_count.toLocaleString()}개가 삭제돼.<br>첫 삭제 예정일 · ${seoulTime(data.next_expiry_at)}</div>` : ''}
        <p>메시지 본문 <b>${formatBytes(data.body_bytes)}</b></p>
        <p>첨부파일 ${data.attachment_count.toLocaleString()}개 <b>${formatBytes(files)}</b></p>
        ${files ? `<p>첫 파일 만료 <b>${seoulTime(data.earliest_attachment_expiry)}</b></p>` : ''}
        ${
          rows
            ? `<details><summary>월별 대화 용량</summary>
        <table><thead><tr><th>월</th><th>메시지</th><th>본문</th><th>첨부</th></tr></thead><tbody>${rows}</tbody></table></details>`
            : ''
        }
        <button class="ct-export" ${count ? '' : 'disabled'}>대화 내보내기 (.txt)</button>
        <div class="ct-hint">내가 볼 수 있는 대화만 저장해. 이모티콘은 코드로 표시돼. 첨부파일은 대화에서 따로 받아줘.</div>
        <p>90일 지난 메시지 <b>${old.toLocaleString()}개 · ${formatBytes(data.older_90_bytes)}</b></p>
        <button data-days="90" ${old ? '' : 'disabled'}>90일 지난 메시지 비우기</button>
        <button data-days="0" ${count ? '' : 'disabled'}>전체 메시지 비우기</button>
        <div class="ct-hint">내 계정에서만 사라지고 상대방의 대화는 그대로 남아. 비운 메시지는 복구할 수 없어.</div>
        <button class="ct-return">채팅방 정보로 돌아가기</button>`;
      box.querySelector('.ct-return').onclick = () => info(room);
      const download = box.querySelector('.ct-export');
      download.onclick = async () => {
        error.textContent = '';
        download.disabled = true;
        download.textContent = '대화를 모으고 있어…';
        try {
          await exportChat(request, room, data, () => download.isConnected && dialog.open);
        } catch {
          if (download.isConnected)
            error.textContent = '대화를 저장하지 못했어. 대화 관리를 다시 열어줘.';
        } finally {
          download.disabled = false;
          download.textContent = '대화 내보내기 (.txt)';
        }
      };
      for (const button of box.querySelectorAll('[data-days]')) {
        button.onclick = () => {
          const days = Number(button.dataset.days);
          const description = days ? '90일 지난 메시지' : '전체 메시지';
          const amount = (days ? old : count).toLocaleString();
          box.innerHTML = `<h3>${name}</h3>
            <strong>${description} ${amount}개를 비울까?</strong>
            <div class="ct-hint">내 모든 기기에서 이 대화 기록을 다시 볼 수 없어. 다른 참여자의 기록과 지금부터 도착하는 새 메시지는 남아.</div>
            <div class="ct-confirm"><button class="ct-cancel">취소</button><button class="ct-erase">내 대화 비우기</button></div>`;
          const cancel = box.querySelector('.ct-cancel');
          const erase = box.querySelector('.ct-erase');
          cancel.focus();
          cancel.onclick = () => manage(room);
          erase.onclick = async () => {
            erase.disabled = cancel.disabled = true;
            try {
              const removed = await request('chat_clear', {
                p_room_id: room.id,
                p_through_id: days ? data.older_90_through_id : data.through_id,
                p_days: days,
              });
              if (box.isConnected) dialog.close();
              cleared(room.id, Number(removed));
            } catch {
              error.textContent = '정리하지 못했어. 대화 관리에서 다시 확인해줘.';
              cancel.disabled = false;
            }
          };
        };
      }
    } catch {
      if (box.isConnected) box.textContent = '대화 용량을 확인할 수 없어. 잠시 후 다시 시도해줘.';
    }
  }

  function info(room) {
    const isGroup = room.kind === 'group';
    open(
      '채팅방 정보',
      `<p class="ct-hint">${isGroup ? '참여자 ' + room.members.length + '명' : '두 사람만 볼 수 있는 1:1 대화야.'}</p>
      ${isGroup && room.members.length < 30 ? `<button class="ct-add">${icon('invite')} 참여자 초대</button>` : ''}
      <button class="ct-manage">대화 관리 <span>보관 기간 · 내보내기 · 비우기</span></button>
      <ul class="ct-people">${room.members.map((p) => memberRow(p, p.id === userId)).join('')}</ul>
      <p class="ct-hint">회원을 차단하면 서로의 메시지가 보이지 않아.</p>
      ${isGroup ? '<button class="ct-leave">채팅방 나가기</button>' : ''}`,
    );
    dialog.querySelector('.ct-manage').onclick = () => manage(room);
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
    for (const target of dialog.querySelectorAll('[data-member]')) {
      const id = target.dataset.member;
      if (id !== userId)
        void mountCommunityActions(target, {
          authorId: id,
          kind: 'member',
          id,
          onBlock: () => {
            dialog.close();
            blocked();
          },
        });
    }
  }
  return { choose, info, manage, admin };
}
