// Shared by the post editor and chat. Load the codec library only for a video.
const MAX_SECONDS = 600;
const MAX_BYTES = 1024 ** 3;
const VIDEO_BITRATE = 2_200_000;
const AUDIO_BITRATE = 128_000;
const CHUNK = 2 * 1024 ** 2;
const durations = new WeakMap();

// The upload reservation uses seconds, including fractions for very short clips.
export function getPreparedDuration(file) {
  return durations.get(file);
}

function checkSignal(signal) {
  if (signal?.aborted) throw new DOMException('동영상 준비를 취소했어.', 'AbortError');
}

function openVideo(media, file) {
  return new media.Input({
    source: new media.BlobSource(file),
    // Only local, single-file containers. Never follow external playlist URLs.
    formats: [media.MP4, media.QTFF, media.WEBM],
  });
}

async function inspect(input) {
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('Missing video track');
  const audio = await input.getAudioTracks();
  const [seconds, videoEnd, width, height, audioEnd] = await Promise.all([
    input.computeDuration(),
    video.computeDuration(),
    video.getDisplayWidth(),
    video.getDisplayHeight(),
    audio[0]?.computeDuration(),
  ]);
  if (![seconds, videoEnd, width, height].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error('Invalid video metadata');
  }
  // A final partial video frame or padded AAC packet may extend past 10:00.
  return { video, audio, seconds, width, height, videoEnd, audioEnd };
}

function filename(file, ext) {
  const name = file.name.replace(/\.[^./\\]+$/, '');
  return `${name || 'video'}.${ext}`;
}

function originalFile(file, format) {
  const ext =
    format.mimeType === 'video/quicktime' ? 'mov' : format.mimeType === 'video/webm' ? 'webm' : 'mp4';
  if (file.type === format.mimeType && file.name.toLowerCase().endsWith('.' + ext)) return file;
  return new File([file], filename(file, ext), {
    type: format.mimeType,
    lastModified: file.lastModified,
  });
}

// Keep encoded chunks as immutable browser Blobs instead of making a second
// full-size ArrayBuffer on mobile. Fast-start MP4 writes the header last.
function videoSink(media, file) {
  const parts = [];
  const stream = new WritableStream({
    write({ data, position }) {
      if (position + data.byteLength >= file.size) throw new Error('Original is smaller');
      const index = Math.floor(position / CHUNK);
      const offset = position % CHUNK;
      const old = parts[index] || new Blob();
      if (offset > old.size || offset + data.byteLength > CHUNK)
        throw new Error('Invalid output offset');
      parts[index] = new Blob([old.slice(0, offset), data, old.slice(offset + data.byteLength)]);
    },
  });
  return {
    target: new media.StreamTarget(stream, { chunked: true, chunkSize: CHUNK }),
    finish: () =>
      new File(parts, filename(file, 'mp4'), { type: 'video/mp4', lastModified: file.lastModified }),
  };
}

async function compress(media, input, info, file, onProgress, signal) {
  const { width, height, video, audio } = info;
  if (audio.length > 1 || !globalThis.VideoEncoder || !globalThis.VideoDecoder) return null;
  const scale = Math.min(1, 1280 / Math.max(width, height), 720 / Math.min(width, height));
  const even = (n) => 2 * Math.max(1, Math.round((n * scale) / 2));
  const stats = await video.computePacketStats(90);
  const sink = videoSink(media, file);
  const output = new media.Output({
    format: new media.Mp4OutputFormat({ fastStart: 'reserve' }),
    target: sink.target,
  });
  // Copy AAC unchanged so iOS/Android browsers without AudioEncoder keep sound.
  const alreadyAac = (await audio[0]?.getCodec()) === 'aac';
  checkSignal(signal);
  const conversion = await media.Conversion.init({
    input,
    output,
    tracks: 'primary',
    showWarnings: false,
    tags: {},
    video: {
      codec: 'avc',
      width: even(width),
      height: even(height),
      fit: 'contain',
      allowTransformationMetadata: false,
      bitrate: VIDEO_BITRATE,
      ...(stats.averagePacketRate > 30 ? { frameRate: 30 } : {}),
    },
    audio: alreadyAac ? { codec: 'aac' } : { codec: 'aac', bitrate: AUDIO_BITRATE },
  });
  if (!conversion.isValid || conversion.discardedTracks.length || signal?.aborted) {
    await conversion.cancel();
    return null;
  }
  const cancel = () => {
    void conversion.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  let lastPercent = -1;
  conversion.onProgress = (fraction) => {
    const percent = Math.min(99, Math.max(0, Math.floor(fraction * 100)));
    if (percent > lastPercent) {
      lastPercent = percent;
      onProgress(percent / 100, `동영상 압축 중 · ${percent}%`);
    }
  };
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  checkSignal(signal);
  const result = sink.finish();
  if (!result.size || result.size >= file.size) return null;
  const check = openVideo(media, result);
  try {
    const after = await inspect(check);
    if (
      after.seconds > MAX_SECONDS + 0.25 ||
      Math.abs(after.videoEnd - info.videoEnd) > 0.25 ||
      after.audio.length !== audio.length ||
      (audio.length && (!after.audioEnd || Math.abs(after.audioEnd - info.audioEnd) > 0.25)) ||
      after.width !== even(width) ||
      after.height !== even(height)
    )
      return null;
    return { file: result, seconds: after.seconds };
  } finally {
    check.dispose();
  }
}

export async function prepareVideo(file, { onProgress = () => {}, signal } = {}) {
  checkSignal(signal);
  if (!file?.size) throw new Error('빈 동영상은 올릴 수 없어.');
  if (file.size > MAX_BYTES) throw new Error('원본 동영상은 1GB까지 선택할 수 있어.');
  onProgress(0, '동영상 길이를 확인하고 있어.');
  const media = await import('../../vendor/mediabunny-1.66.8/mediabunny.min.js').catch(() => {
    throw new Error('동영상 도구를 불러오지 못했어. 연결을 확인하고 다시 시도해줘.');
  });
  checkSignal(signal);
  const input = openVideo(media, file);
  try {
    const info = await inspect(input).catch(() => {
      checkSignal(signal);
      throw new Error('동영상 길이를 확인하지 못했어. MP4, MOV, WebM 파일을 확인해줘.');
    });
    checkSignal(signal);
    if (info.seconds > MAX_SECONDS + 0.25) throw new Error('동영상은 10분까지 올릴 수 있어.');
    const original = originalFile(file, await input.getFormat());
    const substantial = file.size > 8 * 1024 ** 2 || info.seconds >= 90;
    const target = VIDEO_BITRATE + (info.audio.length ? AUDIO_BITRATE : 0);
    let result;
    let message = '동영상 준비 완료';
    if (substantial && file.size * 8 > info.seconds * target) {
      try {
        result = await compress(media, input, info, file, onProgress, signal);
      } catch {
        // A browser may lack an encoder for this particular codec. Never
        // substitute a truncated, silent, or unverified result for the source.
        checkSignal(signal);
      }
      message = result ? '동영상 압축 완료' : '화질과 소리를 유지하기 위해 원본으로 보낼게.';
    }
    checkSignal(signal);
    const prepared = result?.file ?? original;
    durations.set(prepared, Math.min(MAX_SECONDS, result?.seconds ?? info.seconds));
    onProgress(1, message);
    return prepared;
  } finally {
    input.dispose();
  }
}
