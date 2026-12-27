import { prepareClip, uploadMedia, readMedia } from './community-media.js';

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
// Media types here make iOS ask for a camera or photo source before opening Files.
export const acceptedFiles = Object.keys(types)
  .filter((ext) => !/^(image|video)\//.test(types[ext]))
  .map((ext) => '.' + ext)
  .join(',');
export function typeOf(file) {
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

export const CHAT_ALBUM_LIMIT = 10;

async function uploadOne(source, { userId, roomId, onProgress, signal }) {
  signal.throwIfAborted();
  // Read a selected native file only when its turn comes, never the whole album.
  if (source.read) source = await source.read(signal, onProgress);
  const kind = typeOf(source);
  const { file, duration } = kind.startsWith('video/')
    ? await prepareClip(source, onProgress, signal)
    : { file: source };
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
  return { name: file.name, path: media.path };
}

export async function sendFile(request, args, source, { userId, onProgress, signal, prepared }) {
  const files = Array.isArray(source) ? source : [source];
  if (!files.length || files.length > CHAT_ALBUM_LIMIT) throw Error('한 번에 10개까지 보낼 수 있어.');
  for (const item of files) {
    const problem = fileError(item);
    if (problem) throw Error(problem);
    if (files.length > 1 && !/^(image|video)\//.test(typeOf(item)))
      throw Error('사진과 동영상만 묶어서 보낼 수 있어.');
  }
  // Commit the message once, after all transfers succeed. Keep completed uploads
  // for this draft so a failed transfer or RPC can be retried without duplicates.
  const done = (prepared.files ??= []);
  for (let i = 0; i < files.length; i++) {
    if (done[i]) continue;
    done[i] = await uploadOne(files[i], {
      userId,
      roomId: args.p_room_id,
      signal,
      onProgress(value, label) {
        const prefix = files.length > 1 ? `${i + 1}/${files.length} · ` : '';
        onProgress?.(value === null ? null : (i + value) / files.length, prefix + label);
      },
    });
  }
  signal.throwIfAborted();
  if (done.length > 1) return request('chat_send_album', { ...args, p_files: done });
  return request('chat_send_media', { ...args, p_name: done[0].name, p_path: done[0].path });
}

// Fetch metadata for one page. Images are resolved separately near the viewport.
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

export async function legacyFile(request, roomId, messageId) {
  const file = await request('chat_download', { p_room_id: roomId, p_message_id: messageId });
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  const type = /^image\/(jpeg|png|gif|webp)$/.test(file.type) ? file.type : 'application/octet-stream';
  return { blob: new Blob([bytes], { type }), name: file.name };
}

export async function downloadFile(request, roomId, messageId, file, isCurrent, index = 0) {
  const cloud = file.storage === 'r2';
  const url = cloud
    ? await readMedia({ roomId, messageId, index, download: true })
    : URL.createObjectURL((await legacyFile(request, roomId, messageId)).blob);
  if (!cloud) setTimeout(() => URL.revokeObjectURL(url), 30000);
  if (!isCurrent()) return;
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}
