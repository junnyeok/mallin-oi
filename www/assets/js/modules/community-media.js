import { supabase } from './supabase-client.js';

// Never persist signed URLs, room identifiers or upload tickets in web storage.
// A retry with the same file in the same composer can resume an interrupted transfer.
const sessions = new WeakMap();
const cachedVideos = new WeakMap();

export async function prepareClip(file, onProgress, signal) {
  const cached = cachedVideos.get(file);
  if (cached) return cached;
  const { prepareVideo, getPreparedDuration } = await import('./video-prepare.js');
  const prepared = await prepareVideo(file, { signal, onProgress });
  const result = { file: prepared, duration: getPreparedDuration(prepared) };
  cachedVideos.set(file, result);
  cachedVideos.set(prepared, result);
  return result;
}

function fail(message, status = 0) {
  return Object.assign(new Error(message), { status, media: true });
}

async function call(body, signal) {
  signal?.throwIfAborted();
  const { data, error } = await supabase.functions.invoke('community-media', { body, signal });
  signal?.throwIfAborted();
  if (!error && data) return data;
  const status = error?.context?.status || 0;
  let message = '';
  try {
    message = (await error.context.json()).message;
  } catch {}
  if (status === 401) throw fail('다시 로그인한 뒤 시도해줘.', status);
  if (status === 429) throw fail('시간당 업로드 한도에 도달했어. 잠시 후 다시 시도해줘.', status);
  throw fail(
    message && /[가-힣]/.test(message)
      ? message
      : '파일을 전송할 수 없어. 연결을 확인하고 다시 시도해줘.',
    status,
  );
}

function checkedUrl(raw) {
  const url = new URL(raw);
  if (
    url.hostname === '127.0.0.1' &&
    url.origin === globalThis.location?.origin &&
    url.pathname.startsWith('/preview-media/')
  )
    return url.href;
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.r2.cloudflarestorage.com') ||
    url.username ||
    url.password ||
    url.port
  )
    throw fail('저장 주소를 확인할 수 없어.', 400);
  return url.href;
}

export async function readMedia(params, signal) {
  const { url } = await call({ action: 'read', ...params }, signal);
  return checkedUrl(url);
}

function partPut(part, blob, report, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('PUT', checkedUrl(part.url));
    req.timeout = 180000;
    for (const [name, value] of Object.entries(part.headers || {})) {
      if (name.toLowerCase() === 'content-type') req.setRequestHeader(name, value);
    }
    req.upload.onprogress = (ev) => report(ev.loaded);
    req.onerror = req.ontimeout = () => reject(fail('업로드가 중단됐어. 다시 보내면 이어서 전송할게.'));
    req.onload = () =>
      req.status >= 200 && req.status < 300
        ? resolve()
        : reject(fail('파일 업로드에 실패했어.', req.status === 403 ? 0 : req.status));
    const abort = () => req.abort();
    req.onabort = () => reject(new DOMException('전송 취소', 'AbortError'));
    req.onloadend = () => signal?.removeEventListener('abort', abort);
    signal?.addEventListener('abort', abort, { once: true });
    req.send(blob);
  });
}

function retryWait(ms, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

// Use small batches of signed URLs. The server checks uploaded part sizes and
// retrieves ETags directly, including when the browser never received the reply.
export async function uploadMedia({
  file,
  scope,
  roomId = null,
  userId,
  contentType,
  duration,
  onProgress = () => {},
  signal,
}) {
  const sessionKey = [scope, userId, roomId].join('/');
  let state = sessions.get(file);
  if (state?.key !== sessionKey) state = null;
  let attempt = 0,
    maxDone = 0;
  try {
    while (true) {
      try {
        let uploaded = new Set();
        if (!state) {
          onProgress(0, '전송 준비 중');
          const { ticket, partSize } = await call(
            { action: 'begin', scope, roomId, size: file.size, contentType, name: file.name, duration },
            signal,
          );
          if (!ticket || !Number.isSafeInteger(partSize) || partSize < 5 * 1024 ** 2)
            throw fail('업로드 정보를 확인할 수 없어.', 400);
          state = { ticket, partSize, key: sessionKey };
          sessions.set(file, state);
        } else if (!state.finishing) {
          const resume = await call({ action: 'status', ticket: state.ticket }, signal);
          uploaded = new Set(resume.uploaded);
        }
        const { ticket, partSize } = state;
        const total = Math.ceil(file.size / partSize);
        const pending = [];
        let done = 0;
        if (!state.finishing) {
          for (let n = 1; n <= total; n++) {
            if (uploaded.has(n)) done += Math.min(partSize, file.size - (n - 1) * partSize);
            else pending.push(n);
          }
        }
        const progress = (loaded) =>
          onProgress(Math.min(0.99, (done + loaded) / file.size), '업로드 중');
        while (pending.length) {
          const numbers = pending.splice(0, 6);
          const { parts } = await call({ action: 'parts', ticket, numbers }, signal);
          for (const number of numbers) {
            const part = parts?.find((p) => p.number === number);
            if (!part) throw fail('파일 전송 정보를 확인할 수 없어.', 400);
            const chunk = file.slice((number - 1) * partSize, number * partSize);
            progress(0);
            await partPut(part, chunk, progress, signal);
            done += chunk.size;
            if (done > maxDone) {
              maxDone = done;
              attempt = 0;
            }
          }
        }
        state.finishing = true;
        onProgress(0.99, '파일 확인 중');
        const result = await call({ action: 'complete', ticket }, signal);
        if (
          !result?.path ||
          !result.path.startsWith((scope === 'post' ? 'posts' : scope) + '/' + userId + '/')
        )
          throw fail('전송한 파일을 확인할 수 없어.', 400);
        sessions.delete(file);
        onProgress(1, '전송 완료');
        return result;
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        if (error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status)) {
          sessions.delete(file);
          if (state) void call({ action: 'abort', ticket: state.ticket }).catch(() => {});
          throw error;
        }
        if (error.status === 409 && state) state.finishing = false;
        if (!state || ++attempt > 3) throw error;
        onProgress(null, `다시 연결 중 (${attempt}/3)`);
        await retryWait(900 * 2 ** (attempt - 1), signal);
      }
    }
  } catch (error) {
    if (state && (signal?.aborted || error.name === 'AbortError')) {
      sessions.delete(file);
      void call({ action: 'abort', ticket: state.ticket }).catch(() => {});
    }
    throw error;
  }
}

export function mediaProgress(line, percent, label) {
  if (!line) return;
  line.textContent =
    percent === null || label.includes('%') ? label : `${label} · ${Math.round(percent * 100)}%`;
  const meter = line.parentElement?.querySelector('progress[data-media-progress]');
  if (meter) {
    meter.hidden = false;
    meter.setAttribute('aria-label', label);
    if (percent === null) meter.removeAttribute('value');
    else meter.value = percent;
  }
}
