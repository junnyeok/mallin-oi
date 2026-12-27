import { legacyFile, downloadFile } from './chat-files.js?v=20261227-07';
import { readMedia } from './community-media.js';
import { icon } from './chat-view.js?v=20261227-08';
import { seoulTime } from './chat-history.js';

const video = (file) => file.type.startsWith('video/');
const sequence = (file) => file.items || [file];

function waitForVideoFrame(media, signal) {
  if (media.readyState >= 2 || media.error || signal.aborted) return;
  return new Promise((resolve) => {
    function finish() {
      media.removeEventListener('loadeddata', finish);
      media.removeEventListener('error', finish);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    media.addEventListener('loadeddata', finish);
    media.addEventListener('error', finish);
    signal.addEventListener('abort', finish);
  });
}

// Keep signed URLs in the open conversation only. A feed refresh should neither
// flash empty photos nor re-request every full-size file in the history.
export function initChatAlbums(root, feed, request) {
  const cache = new Map();
  const cardRequests = new WeakMap();
  let openViewer, observer, owner;
  let ownerController;
  const valid = (view, message) =>
    view === owner &&
    message.attachment &&
    view.messages.some(
      (m) =>
        m.id === message.id && m.attachment && m.attachment.expires_at === message.attachment.expires_at,
    );

  function forget(key) {
    const entry = cache.get(key);
    if (entry?.blob) URL.revokeObjectURL(entry.blob);
    entry?.cancel.abort();
    cache.delete(key);
  }
  function clear() {
    owner = null;
    ownerController?.abort();
    observer?.disconnect();
    openViewer?.close();
    for (const key of cache.keys()) forget(key);
  }

  function fitCard(box, width, height) {
    if (!box.isConnected || !width || !height) return;
    const button = box.parentElement;
    const wasLatest = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 4;
    const rect = button.getBoundingClientRect();
    const above = rect.bottom <= feed.getBoundingClientRect().top;
    button.style.setProperty('--photo-ratio', Math.min(2, Math.max(0.46, width / height)));
    if (wasLatest) feed.scrollTop = feed.scrollHeight;
    else if (above) feed.scrollTop += button.getBoundingClientRect().height - rect.height;
  }

  function source(view, message, index) {
    const key = message.id + ':' + index;
    const cached = cache.get(key);
    if (cached && cached.until > Date.now()) return cached.promise;
    if (cached) forget(key);
    const file = sequence(message.attachment)[index];
    const entry = { message, cancel: new AbortController(), until: Date.now() + 90000 };
    cache.set(key, entry);
    entry.promise = (async () => {
      if (file.storage === 'r2') {
        return readMedia(
          {
            roomId: view.room.id,
            messageId: message.id,
            download: false,
            index,
          },
          entry.cancel.signal,
        );
      }
      const { blob } = await legacyFile(request, view.room.id, message.id);
      entry.cancel.signal.throwIfAborted();
      entry.blob = URL.createObjectURL(blob);
      return entry.blob;
    })().catch((error) => {
      if (cache.get(key) === entry) forget(key);
      throw error;
    });
    return entry.promise;
  }

  async function fill(view, message, index, box, mode) {
    if (!box?.isConnected || !valid(view, message) || box.dataset.loaded) return;
    const item = sequence(message.attachment)[index];
    box.dataset.loaded = 'true';
    const signal = ownerController.signal;
    const movie = video(item);
    if (movie && mode === 'thumb') return;
    function failed() {
      if (!box.isConnected || !valid(view, message)) return;
      forget(message.id + ':' + index);
      box.classList.add('is-unavailable');
      box.textContent = mode === 'thumb' ? '·' : '다시 열어줘';
    }
    try {
      const url = await source(view, message, index);
      if (!box.isConnected || !valid(view, message)) return;
      const media = document.createElement(movie ? 'video' : 'img');
      if (movie) {
        media.playsInline = true;
        media.controls = mode === 'viewer';
        media.muted = !media.controls;
        media.preload = 'metadata';
      } else {
        media.alt = mode === 'viewer' ? '사진 ' + (index + 1) : '';
        media.decoding = 'async';
        media.referrerPolicy = 'no-referrer';
        media.draggable = false;
      }
      if (mode === 'card' && !index && movie)
        media.onloadedmetadata = () => fitCard(box, media.videoWidth, media.videoHeight);
      media.onerror = failed;
      media.src = url + (movie && mode === 'card' ? '#t=0.01' : '');
      box.prepend(media);
      if (movie && mode === 'viewer' && !message.attachment.items) void media.play().catch(() => {});
      if (mode === 'card') {
        if (movie) await waitForVideoFrame(media, signal);
        else {
          await media.decode();
          if (!index) fitCard(box, media.naturalWidth, media.naturalHeight);
        }
      }
    } catch {
      if (!box.classList.contains('is-unavailable')) failed();
    }
  }

  function loadCards(view, button) {
    const message = view.messages.find((m) => m.id === Number(button.dataset.album));
    if (!message?.attachment || !button.isConnected) return [];
    return Array.from(button.querySelectorAll('[data-item]'), (card) => {
      if (!cardRequests.has(card)) {
        cardRequests.set(card, fill(view, message, Number(card.dataset.item), card, 'card'));
      }
      return cardRequests.get(card);
    });
  }

  function prepareMedia(view, inspected) {
    const { top, bottom } = feed.getBoundingClientRect();
    const requests = [];
    for (const node of feed.querySelectorAll('[data-album], img.ct-sticker')) {
      if (inspected.has(node)) continue;
      const bounds = node.getBoundingClientRect();
      if (bounds.bottom <= top || bounds.top >= bottom) continue;
      inspected.add(node);
      if (node.matches('[data-album]')) {
        requests.push(...loadCards(view, node));
      } else {
        node.loading = 'eager';
        requests.push(node.decode());
      }
    }
    return requests;
  }

  function render(view, container, html) {
    if (view !== owner) {
      clear();
      owner = view;
      ownerController = new AbortController();
    }
    if (openViewer && !valid(view, openViewer.message)) openViewer.close();
    for (const [key, entry] of cache) if (!valid(view, entry.message)) forget(key);
    observer?.disconnect();
    // R2 uses no-store. Reuse already loaded elements for immutable messages
    // instead of downloading an entire album again when another text arrives.
    const prior = new Map();
    for (const button of container.querySelectorAll('[data-album]')) {
      if (!button.querySelector('.is-unavailable')) prior.set(button.dataset.album, button);
    }
    container.innerHTML = html;
    if (window.IntersectionObserver) {
      observer = new IntersectionObserver(
        (changes) => {
          for (const { target, isIntersecting } of changes) {
            if (!isIntersecting) continue;
            observer.unobserve(target);
            loadCards(view, target);
          }
        },
        { root: feed, rootMargin: '240px 0px' },
      );
    }
    feed.querySelectorAll('[data-album]').forEach((button) => {
      const existing = prior.get(button.dataset.album);
      if (existing) {
        button.replaceWith(existing);
        button = existing;
      }
      if (observer) observer.observe(button);
      else loadCards(view, button);
    });
  }

  function show(view, id) {
    const message = view.messages.find((m) => m.id === Number(id));
    if (!message?.attachment || openViewer?.open || !valid(view, message)) return;
    const items = sequence(message.attachment);
    const modal = document.createElement('dialog');
    openViewer = modal;
    modal.message = message;
    modal.className = 'ct-viewer';
    modal.setAttribute('aria-label', '첨부 사진과 동영상');
    modal.innerHTML = `<div class="ct-viewer-head" tabindex="-1" autofocus>
        <button class="ct-icon ct-viewer-close" aria-label="닫기">${icon('close')}</button>
        <strong aria-live="polite"></strong>
        <button class="ct-icon" aria-label="현재 항목 다운로드">${icon('download')}</button>
      </div>
      <div class="ct-slides">${items.map(() => '<div class="ct-slide"></div>').join('')}</div>
      <button class="ct-prev" aria-label="이전 항목" hidden>${icon('back')}</button>
      <button class="ct-next" aria-label="다음 항목" ${items.length === 1 ? 'hidden' : ''}>${icon('back')}</button>
      <div class="ct-thumbnails" ${items.length === 1 ? 'hidden' : ''}>${items
        .map(
          (item, i) =>
            `<button aria-label="${i + 1}번째 항목" data-index="${i}">${video(item) ? icon('play') : ''}</button>`,
        )
        .join('')}</div>
      <div class="ct-media-expiry">${seoulTime(items[0].expires_at)} 만료 (한국 시간)</div>`;
    root.append(modal);
    const track = modal.querySelector('.ct-slides');
    const rail = modal.querySelector('.ct-thumbnails');
    const previous = modal.querySelector('.ct-prev'),
      next = modal.querySelector('.ct-next');
    const [close, download] = modal.querySelectorAll('.ct-icon');
    let selected = 0;
    function update(index) {
      if (index < 0 || index >= items.length) return;
      if (selected !== index) track.children[selected].querySelector('video')?.pause();
      selected = index;
      modal.querySelector('strong').textContent =
        items.length === 1 ? (video(items[0]) ? '동영상' : '사진') : index + 1 + ' / ' + items.length;
      previous.hidden = !index;
      next.hidden = index === items.length - 1;
      for (const thumb of rail.children)
        thumb.setAttribute('aria-current', String(+thumb.dataset.index === index));
      const active = rail.children[index];
      rail.scrollLeft = active.offsetLeft - (rail.clientWidth - active.offsetWidth) / 2;
      for (let i = Math.max(0, index - 1); i <= Math.min(items.length - 1, index + 1); i++) {
        if (i === index || !video(items[i])) void fill(view, message, i, track.children[i], 'viewer');
      }
    }
    function go(index) {
      if (index < 0 || index >= items.length) return;
      track.scrollTo({ left: track.clientWidth * index, behavior: 'instant' });
      update(index);
    }
    previous.onclick = () => go(selected - 1);
    next.onclick = () => go(selected + 1);
    close.onclick = () => modal.close();
    modal.onkeydown = (event) => {
      if (event.target.tagName === 'VIDEO') return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        go(selected + (event.key === 'ArrowRight' ? 1 : -1));
      }
    };
    rail.onclick = (event) => {
      const thumb = event.target.closest('[data-index]');
      if (thumb) go(+thumb.dataset.index);
    };
    track.onscroll = () => {
      const index = Math.round(track.scrollLeft / track.clientWidth);
      if (index !== selected && track.clientWidth) update(index);
    };
    download.onclick = async () => {
      const index = selected;
      const item = items[index];
      download.disabled = true;
      try {
        await downloadFile(
          request,
          view.room.id,
          message.id,
          item,
          () => modal.open && valid(view, message),
          index,
        );
      } catch {
        modal.querySelector('.ct-media-expiry').textContent =
          '다운로드할 수 없어. 연결 상태를 확인해줘.';
      } finally {
        download.disabled = false;
      }
    };
    const serverNow = Date.parse(view.room.as_of);
    const remaining =
      Date.parse(items[0].expires_at) - (Number.isFinite(serverNow) ? serverNow : Date.now());
    const expiry =
      remaining <= 2147483647 ? setTimeout(() => modal.close(), Math.max(0, remaining)) : null;
    modal.onclose = () => {
      clearTimeout(expiry);
      modal.querySelectorAll('video').forEach((player) => {
        player.onerror = null;
        player.pause();
        player.removeAttribute('src');
        player.load();
      });
      modal.remove();
      if (openViewer === modal) openViewer = null;
    };
    modal.showModal();
    update(0);
    if (items.length > 1) {
      for (let i = 0; i < items.length; i++) void fill(view, message, i, rail.children[i], 'thumb');
    }
  }

  return { render, show, clear, prepareMedia };
}
