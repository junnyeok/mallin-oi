import { prepareClip, uploadMedia, readMedia } from './community-media.js';
import { seoulTime } from './chat-history.js';

const types = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
  zip: 'application/zip',
  hwp: 'application/x-hwp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  txt: 'text/plain',
};
export const acceptedFiles = Object.keys(types)
  .map((ext) => '.' + ext)
  .join(',');
function typeOf(file) {
  const ext = file.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  return Object.hasOwn(types, ext) ? types[ext] : '';
}

export function fileError(file) {
  if (!file.size) return '빈 파일은 보낼 수 없어.';
  const mime = typeOf(file);
  const video = mime.startsWith('video/'),
    image = mime.startsWith('image/');
  if (file.size > (video ? 1024 : image ? 20 : 50) * 1024 ** 2)
    return video
      ? '동영상은 최대 10분, 원본 1GB까지 선택할 수 있어.'
      : image
        ? '사진은 20MB까지 보낼 수 있어.'
        : '파일은 50MB까지 보낼 수 있어.';
  if ([...file.name].length > 200 || /[\x00-\x1f\x7f/\\:\u202a-\u202e\u2066-\u2069]/.test(file.name))
    return '파일 이름을 짧고 간단하게 바꿔줘.';
  if (!mime) return '사진, 동영상, PDF, 한글, 오피스 문서, TXT, ZIP 파일을 보낼 수 있어.';
  return '';
}

export async function sendFile(request, args, source, { userId, onProgress, signal, prepared }) {
  const problem = fileError(source);
  if (problem) throw Error(problem);
  const kind = typeOf(source);
  const { file, duration } = kind.startsWith('video/')
    ? await prepareClip(source, onProgress, signal)
    : { file: source };
  const roomId = args.p_room_id;
  if (!prepared.path) {
    const media = await uploadMedia({
      file,
      duration,
      scope: 'chat',
      roomId,
      userId,
      signal,
      onProgress,
      contentType: duration ? file.type : kind,
    });
    prepared.path = media.path;
  }
  signal.throwIfAborted();
  return request('chat_send_media', { ...args, p_name: file.name, p_path: prepared.path });
}

export async function openChatFile(roomId, messageId, file, dialog, isCurrent) {
  const video = file.type.startsWith('video/');
  const url = await readMedia({ roomId, messageId, download: !video });
  if (!isCurrent()) return;
  if (!video) {
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return;
  }
  if (dialog.open) return;
  dialog.innerHTML =
    '<div class="ct-title"><h2 id="ctSheetTitle">동영상</h2><button class="ct-icon" type="button" aria-label="닫기">✕</button></div><video class="ct-movie" controls playsinline preload="metadata"></video><p class="ct-hint"></p>';
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.querySelector('p').textContent = file.name + ' · ' + seoulTime(file.expires_at) + ' 만료';
  const player = dialog.querySelector('video');
  const timer = setTimeout(
    () => dialog.close(),
    Math.max(0, Math.min(24 * 3600000, Date.parse(file.expires_at) - Date.now())),
  );
  dialog.addEventListener(
    'close',
    () => {
      clearTimeout(timer);
      player.pause();
      player.removeAttribute('src');
      player.load();
    },
    { once: true },
  );
  player.onerror = () => {
    if (player.isConnected)
      dialog.querySelector('p').textContent = '이 기기에서 재생할 수 없어. 창을 닫고 다시 열어줘.';
  };
  dialog.showModal();
  player.src = url;
  void player.play().catch(() => {});
}

// Fetch only names and expiry times for one visible page. File bytes are opt-in.
export async function addAttachments(request, roomId, messages) {
  const files = messages.filter((m) => m.has_attachment);
  if (!files.length) return;
  const rows = await request('chat_attachments', {
    p_room_id: roomId,
    p_message_ids: files.map((m) => m.id),
  });
  const lookup = new Map(rows.map((file) => [file.message_id, file]));
  for (const m of files) m.attachment = lookup.get(m.id);
}

function save(blob, name) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(blob);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function downloadFile(request, roomId, messageId, isCurrent) {
  const file = await request('chat_download', { p_room_id: roomId, p_message_id: messageId });
  if (!isCurrent()) return;
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  save(new Blob([bytes], { type: 'application/octet-stream' }), file.name);
}

// Export visible messages in bounded pages, without changing read state or
// downloading attachments. Refuse a partial file after a leave/clear/block.
export async function exportChat(request, room, data, isCurrent) {
  const names = new Map(room.members.map((m) => [m.id, m.nickname]));
  const chunks = [];
  let before = Number(data.through_id) + 1;
  let count = 0;
  while (isCurrent() && count < data.message_count) {
    const page = await request('chat_messages', { p_room_id: room.id, p_before_id: before });
    if (!isCurrent()) return;
    if (!page.length || page[0].id >= before) throw Error('Chat changed');
    await addAttachments(request, room.id, page);
    before = page[0].id;
    count += page.length;
    chunks.push(
      new Blob([
        page
          .map((m) => {
            const extra = m.attachment
              ? ' [첨부파일 · ' + m.attachment.name + ']'
              : m.has_attachment
                ? ' [첨부파일 만료]'
                : '';
            return `[${seoulTime(m.created_at)}] ${names.get(m.sender_id) || '이전 참여자'}  ${m.body}${extra}\r\n`;
          })
          .join(''),
      ]),
    );
  }
  if (!isCurrent()) return;
  const current = (await request('chat_list')).find((r) => r.id === room.id);
  if (
    !current ||
    current.history_version !== room.history_version ||
    count !== Number(data.message_count)
  )
    throw Error('Chat changed');
  if (isCurrent())
    save(
      new Blob(['\uFEFF말린오이닷컴 채팅 (한국 시간)\r\n\r\n', ...chunks.reverse()], {
        type: 'text/plain;charset=utf-8',
      }),
      '말린오이-대화.txt',
    );
}
