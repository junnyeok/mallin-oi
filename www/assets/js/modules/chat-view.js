import { seoulTime, formatBytes } from './chat-history.js';
import { publicProfileHref } from './auth-store.js';
import { renderTextWithEmoticons } from './emoticons.js';

export function escape(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  );
}

const shapes = {
  photo: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="2"/><path d="m3 17 4-4 3 3 5-5 6 6"/>',
  photos: '<rect x="7" y="3" width="14" height="14" rx="3"/><path d="M3 7v11a3 3 0 0 0 3 3h11M8 14l4-4 2 2 2-2 5 5"/><path d="M16 7h.1"/>',
  heart: '<path d="M12 21C7 17 2 13 2 8a5 5 0 0 1 10-1A5 5 0 0 1 22 8c0 5-5 9-10 13Z"/>',
  video: '<circle cx="12" cy="12" r="9.2"/><path d="m10 8 6 4-6 4Z" fill="currentColor"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-12 5h8m-8 4h6"/>',
  clip: '<path d="M19.5 11.5 11 20a6 6 0 0 1-8.5-8.5L12.2 2a4.15 4.15 0 0 1 5.9 5.9l-9.6 9.6a2.25 2.25 0 0 1-3.2-3.2L14 5.6" transform="translate(1 0.8) scale(.94)"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  compose:
    '<path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6"/><path d="m9 15 1-4 8.5-8.5a2.1 2.1 0 0 1 3 3L13 14Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.1"/><path d="m16 16 5 5"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  send: '<path d="M12 20V4m-7 7 7-7 7 7" stroke-width="2.5"/>',
  more: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  options: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="19" cy="12" r="2.1"/></g>',
  profile: '<circle cx="12" cy="7.5" r="4.25"/><path d="M4 21a8 7 0 0 1 16 0Z"/>',
  report: '<path d="M4 22V3m0 1c2-2 4-2 7 0s5 2 9 0v11c-4 2-6 2-9 0s-5-2-7 0"/>',
  block: '<circle cx="12" cy="12" r="8"/><path d="m6.35 6.35 11.3 11.3"/>',
  bell: '<path d="M10 20a2.2 2.2 0 0 0 4 0M4 17h16c-3-3-2-7-3-10a5.4 5.4 0 0 0-10 0c-1 3 0 7-3 10Z"/>',
  muted:
    '<path d="m3 3 18 18M10 20a2.2 2.2 0 0 0 4 0M6 8c0 4-1 7-2 9h13M9 4a5.4 5.4 0 0 1 8 3c.6 2 .5 4 1 6"/>',
  smile: '<circle cx="12" cy="12" r="9.25"/><path d="M8.5 14.5q3.5 4 7 0M9 9.5v.4m6-.4v.4"/>',
  invite: '<circle cx="9" cy="7" r="3.5"/><path d="M2 20v-1a7 6 0 0 1 14 0v1m3-13v6m-3-3h6"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  leave: '<path d="M10 5H5v14h5m2-7h8m-4-4 4 4-4 4"/>',
};
export const icon = (name) =>
  `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;
export const control = (action, image, label) =>
  `<button class="ct-icon" type="button" data-cmd="${action}" aria-label="${label}" title="${label}">${icon(image)}</button>`;
const nickname = (person) => person?.nickname || '말린오이 회원';
const tones = ['#e5f4cd', '#ffe6d8', '#f0ebff', '#fff0c9', '#daf3f3', '#fce2ee'];

function avatar(person) {
  const name = nickname(person);
  const tone = tones[[...name].reduce((hash, c) => hash + c.codePointAt(0), 0) % tones.length];
  const src = person?.profile_image_url || '';
  const safe = /^(?:https:\/\/|\/(?!\/)|\.?\/?images\/)/i.test(src) && !src.includes('\\');
  return `<span class="ct-avatar" data-initial="${escape([...name][0])}" style="background:${tone}" aria-hidden="true">${
    safe ? `<img alt="" referrerpolicy="no-referrer" src="${escape(src)}">` : escape([...name][0])
  }</span>`;
}

function memberProfileLink(person, content, className) {
  return `<a class="${className}" href="${escape(publicProfileHref(person.id))}"
    aria-label="${escape(nickname(person))} 프로필로 이동">${content}</a>`;
}

const others = (room, userId) => room.members.filter((p) => p.id !== userId);
const selfChatName = '나와의 채팅';
export const defaultRoomName = (room, userId) =>
  room.kind === 'self' ? selfChatName : room.title || others(room, userId).map(nickname).join(', ') || '단체 채팅';
export const roomName = (room, userId) => room.personal_title || defaultRoomName(room, userId);
function roomImage(room, userId) {
  if (room.kind === 'self') return avatar(room.members.find((p) => p.id === userId));
  const people = others(room, userId);
  if (room.kind === 'direct') return avatar(people[0]);
  if (people.length < 2) people.push(room.members.find((p) => p.id === userId));
  return `<span class="ct-stack">${people.slice(0, 2).map(avatar).join('')}</span>`;
}
const dayFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
});
const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
function stamp(value) {
  const date = new Date(value);
  const now = new Date();
  if (dayFormat.format(now) === dayFormat.format(date)) {
    const minutes = Math.floor((now - date) / 60000);
    return minutes < 1 ? '방금' : minutes < 60 ? `${minutes}분 전` : clock.format(date);
  }
  now.setDate(now.getDate() - 1);
  return dayFormat.format(now) === dayFormat.format(date)
    ? '어제'
    : `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

export function roomRow(room, userId, active) {
  const group = room.kind === 'group';
  const latest = room.last_message;
  const sender = room.members.find((m) => m.id === latest?.sender_id);
  const prefix = !latest
    ? ''
    : latest.sender_id === userId
      ? '나: '
      : group && sender
        ? nickname(sender) + ': '
        : '';
  const preview = latest
    ? latest.body.replace(/\[emo:[\w-]+\]/gi, '이모티콘')
    : room.kind === 'self' ? '나만 볼 수 있는 메모를 남겨봐.' : '첫 메시지를 보내봐!';
  const unread = Number(room.unread_count);
  const id = escape(room.id);
  const name = escape(roomName(room, userId));
  return `<li class="ct-row-entry"><button type="button" class="ct-row${unread ? ' has-unread' : ''}" aria-current="${room.id === active}" aria-keyshortcuts="ArrowLeft" data-room="${id}">
    ${roomImage(room, userId)}
    <span class="ct-summary">
      <span class="ct-name"><strong>${name}</strong>${group ? `<small>${room.members.length}</small>` : ''}${room.muted ? icon('muted') : ''}</span>
      <span class="ct-preview">${escape(prefix + preview)}</span>
    </span>
    <span class="ct-aside"><time>${stamp(latest?.created_at || room.created_at)}</time>
      ${unread ? `<span class="ct-count" aria-label="안 읽은 메시지 ${unread}개">${unread > 99 ? '99+' : unread}</span>` : ''}
    </span>
  </button><button type="button" class="ct-row-leave" data-leave-room="${id}" aria-label="${name} 채팅방 나가기" inert>${icon('leave')}<span>나가기</span></button></li>`;
}

export function search(id, label) {
  return `<label class="ct-search">${icon('search')}<input type="search" id="${id}" placeholder="${label}" aria-label="${label}" autocomplete="off"></label>`;
}

export function shell() {
  return `<section class="ct-inbox" aria-label="채팅 목록">
    <div class="ct-inbox-top">
      <div class="ct-title"><h1><img src="./assets/images/notification-icons/chat.svg" alt="">채팅</h1>
        <div class="ct-tools">${control('new', 'compose', '새 채팅')}</div></div>
      ${search('ctQuery', '채팅방, 이름 검색')}
      <div class="ct-filters" role="group" aria-label="채팅 필터">
        <button data-filter="all" aria-pressed="true">전체</button>
        <button data-filter="unread" aria-pressed="false">안 읽음 <span id="ctUnread"></span></button>
        <button data-filter="group" aria-pressed="false">단체</button>
      </div>
    </div>
    <div class="ct-list"><ul id="ctRooms"></ul><p class="chat-state" id="ctEmpty" hidden></p></div>
  </section>
  <section class="ct-blank">
    <img src="./images/heading-icons/related.webp" alt="">
    <h2>누구와 이야기할까?</h2>
    <button class="ct-primary" data-cmd="new">새 채팅</button>
  </section>
  <section class="ct-thread" aria-label="대화" hidden>
    <div class="ct-top">
      ${control('back', 'back', '채팅 목록으로 돌아가기')}
      <div class="ct-contact"></div>
      <div class="ct-tools"></div>
    </div>
    <button class="ct-incoming" data-cmd="incoming" hidden>새 메시지가 도착했어 <b>보기</b></button>
    <div class="ct-feed" tabindex="0" aria-label="메시지 목록">
      <button type="button" class="ct-earlier" data-cmd="earlier" hidden>이전 메시지 보기</button>
      <div id="ctMessages" role="log" aria-live="polite"></div>
      <button type="button" class="ct-earlier" data-cmd="later" hidden>다음 메시지 보기</button>
    </div>
    <div class="ct-bottom">
      <button type="button" data-cmd="jump" hidden><span>최신으로</span> ${icon('down')}</button>
      <div class="ct-picker" hidden></div>
      <div class="ct-file-draft" hidden><span></span>${control('detach', 'close', '첨부 취소')}</div>
      <div class="ct-upload" hidden><span role="status"></span><progress data-media-progress max="1"></progress><button type="button" data-cmd="cancel-upload">취소</button></div>
      <form class="ct-compose">
        <input type="file" id="ctFile" hidden>
        <input type="file" id="ctPhotos" multiple accept="image/*,video/*" hidden>
        ${control('attach', 'clip', '파일 첨부 (영상 10분·사진 20MB·파일 50MB)')}
        ${control('smile', 'smile', '이모티콘')}
        <div id="ctInput" class="ct-input" contenteditable="true" role="textbox" aria-label="메시지" aria-multiline="true" aria-placeholder="메시지 입력" enterkeyhint="enter" data-empty></div>
        <button type="submit" aria-label="보내기" disabled>${icon('send')}</button>
      </form>
    </div>
  </section>
  <dialog class="ct-sheet" aria-labelledby="ctSheetTitle"></dialog>
  <p class="ct-alert" role="status" hidden></p>`;
}

export function contact(room, userId) {
  const subtitle = room.kind === 'group' ? `단체 채팅 · ${room.members.length}명` : room.kind === 'self' ? '나만 보기' : '1:1 채팅';
  const label = `${roomImage(room, userId)}<div class="ct-contact-name"><h2>${escape(roomName(room, userId))}</h2>
    <span>${subtitle}</span></div>`;
  const member = room.kind === 'self'
    ? room.members.find((person) => person.id === userId)
    : room.kind === 'direct' ? others(room, userId)[0] : null;
  return member ? memberProfileLink(member, label, 'ct-contact-profile') : label;
}

export function memberRow(person, self, select = false) {
  const label = `${avatar(person)}<strong>${escape(nickname(person))}${self ? ' (나)' : ''}</strong>`;
  const id = escape(person.id);
  return select
    ? `<li><button class="ct-person" data-person="${id}" aria-pressed="false">${label}<span>${icon('check')}</span></button></li>`
    : `<li class="ct-person"><a href="${escape(publicProfileHref(person.id))}">${label}</a>
      ${self ? '' : `<button class="ct-icon ct-member-more" type="button" data-member="${id}"
        aria-label="${escape(nickname(person))} 더보기" title="더보기">${icon('options')}</button>`}
    </li>`;
}

function sameRun(a, b) {
  return (
    a &&
    b &&
    a.sender_id === b.sender_id &&
    Math.floor(Date.parse(a.created_at) / 60000) === Math.floor(Date.parse(b.created_at) / 60000)
  );
}

function isVisualMedia(file) {
  return file && ((file.storage === 'r2' && file.type.startsWith('video/')) || /^image\/(jpeg|png|gif|webp)$/.test(file.type));
}

function albumButton(message) {
  const items = message.attachment.items || [message.attachment];
  const stack = items.length > 1;
  const count = stack ? `<span class="ct-photo-count">${icon('photos')}${items.length}</span>` : '';
  const cards = items.slice(0, 3).map((item, index) =>
    `<span class="ct-photo-card" data-item="${index}">${item.type.startsWith('video/') ? icon('play') : ''}</span>`
  ).reverse().join('');
  return `<button type="button" class="ct-photo${stack ? ' is-album' : ''}" data-album="${escape(message.id)}"
    aria-label="${stack ? '묶음 ' + items.length + '개 보기' : items[0].type.startsWith('video/') ? '동영상 재생' : '사진 보기'}">${cards}${count}</button>`;
}

function messageBody(message) {
  const file = message.attachment;
  const caption =
    message.has_attachment && message.body === '첨부파일'
      ? ''
      : renderTextWithEmoticons(message.body, { imageClass: 'ct-sticker' });
  if (!message.has_attachment) return caption;
  if (!file) return caption + '<span class="ct-file-expired">보관 기간이 지난 첨부파일이야.</span>';
  if (isVisualMedia(file))
    return albumButton(message) + (caption ? `<div class="ct-photo-caption">${caption}</div>` : '');
  return (
    caption +
    `<button type="button" class="ct-file" data-download="${escape(message.id)}">
    <strong>${icon('download')}${escape(file.name)}</strong><small>${formatBytes(file.size_bytes)} · 다운로드</small>
    <small>${seoulTime(file.expires_at)} 만료 (한국 시간)</small></button>`
  );
}

export function timeline(messages, room, userId, boundary) {
  if (!messages.length) return '<p class="chat-state">아직 메시지가 없어. 먼저 인사를 건네봐!</p>';
  const members = new Map(room.members.map((person) => [person.id, person]));
  const showReceipts = room.kind !== 'self';
  return messages
    .map((message, i) => {
      const prev = messages[i - 1],
        next = messages[i + 1];
      const own = message.sender_id === userId;
      const sticker = !message.has_attachment && /^\[emo:[a-z0-9-]+\]$/i.test(message.body);
      const sender = members.get(message.sender_id);
      const date = dayFormat.format(new Date(message.created_at));
      const newDay = !prev || date !== dayFormat.format(new Date(prev.created_at));
      const start = message.id === boundary;
      const joined = sameRun(prev, message) && !start;
      const end = !sameRun(message, next) || next?.id === boundary;
      const receipt = showReceipts
        ? `<span class="ct-receipt" data-receipt-for="${escape(message.id)}" hidden></span>`
        : '';
      const timestamp = end ? `<time>${clock.format(new Date(message.created_at))}</time>` : '';
      const showSender = !own && !joined;
      let senderAvatar = '';
      let senderName = '';
      if (showSender) {
        senderAvatar = sender ? memberProfileLink(sender, avatar(sender), 'ct-sender-avatar') : avatar();
        if (room.kind === 'group') {
          senderName = sender
            ? memberProfileLink(sender, escape(nickname(sender)), 'ct-sender-name')
            : '이전 참여자';
        }
      }
      return `${newDay ? `<div class="ct-date">${date}</div>` : ''}
      ${start ? '<div class="ct-boundary">여기부터 안 읽은 메시지</div>' : ''}
      <div data-mid="${escape(message.id)}" class="ct-line${own ? ' is-mine' : ''}${joined ? ' is-joined' : ''}">
        ${senderAvatar}
        <div class="ct-content">
          ${senderName ? `<strong>${senderName}</strong>` : ''}
          <div class="ct-bubble${sticker ? ' is-sticker' : isVisualMedia(message.attachment) ? ' is-photo' : ''}">${messageBody(message)}</div>
        </div>
        ${receipt || timestamp ? `<div class="ct-message-meta">
          ${own ? receipt + timestamp : timestamp + receipt}
        </div>` : ''}
      </div>`;
    })
    .join('');
}
