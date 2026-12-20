export const MAX_VIDEO_POSTER_DATA_URL_LENGTH = 64_000;
const POSTER_MAX_DIMENSION = 480;
const POSTER_TIMEOUT_MS = 2500;
const JPEG_QUALITIES = [0.75, 0.55, 0.35];
const JPEG_DATA_PREFIX = 'data:image/jpeg;base64,';

export function isVideoPosterDataUrl(value) {
  return typeof value === 'string' &&
    value.length <= MAX_VIDEO_POSTER_DATA_URL_LENGTH &&
    (value.length - JPEG_DATA_PREFIX.length) % 4 === 0 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}(?![\s\S])/.test(value);
}

function drawVideoPoster(video) {
  const scale = Math.min(1, POSTER_MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return '';

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  for (const quality of JPEG_QUALITIES) {
    const poster = canvas.toDataURL('image/jpeg', quality);
    if (isVideoPosterDataUrl(poster)) return poster;
  }

  return '';
}

export function captureVideoPoster(file) {
  return new Promise((resolve) => {
    let video;
    let objectUrl;
    let timer;
    let finished = false;

    const finish = (poster = '') => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (video) {
        video.onloadedmetadata = null;
        video.onloadeddata = null;
        video.onseeked = null;
        video.oncanplay = null;
        video.onerror = null;
        try {
          video.removeAttribute('src');
          video.load();
        } catch { /* The preview is optional even if media cleanup fails. */ }
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(poster);
    };

    try {
      video = document.createElement('video');
      objectUrl = URL.createObjectURL(file);
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;

      const capture = () => {
        if (finished || video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
        try {
          finish(drawVideoPoster(video));
        } catch {
          finish();
        }
      };

      video.onloadedmetadata = () => {
        try {
          // Decode just beyond a possible empty opening edit in a phone recording.
          const time = Number.isFinite(video.duration) ? Math.min(0.033, video.duration / 2) : 0.033;
          if (time > 0) video.currentTime = time;
          else capture();
        } catch {
          capture();
        }
      };
      video.onloadeddata = capture;
      video.onseeked = capture;
      video.oncanplay = capture;
      video.onerror = () => finish();
      timer = setTimeout(finish, POSTER_TIMEOUT_MS);
      video.src = objectUrl;
    } catch {
      finish();
    }
  });
}
