import { icon, control } from './chat-view.js?v=20261227-08';
import { CHAT_ALBUM_LIMIT, fileError, typeOf } from './chat-files.js?v=20261227-07';

const categories = [
  ['recent', '최근 항목', 'photos'],
  ['favorites', '즐겨찾기', 'heart'],
  ['videos', '비디오', 'video'],
];

function reselectError() {
  return Object.assign(Error('사진이나 동영상을 다시 선택해줘.'), { reselect: true });
}

function isVideo(file) {
  return typeOf(file).startsWith('video/');
}

// The native picker returns opaque handles only for the items confirmed by
// the user. Avoid costs of large JSON data URLs and simultaneous video loads.
export function nativeItems(bridge, files) {
  return files.map(({ id, name, type, size }) => ({
    name,
    size,
    type,
    async read(signal, progress) {
      let offset = 0;
      const parts = [];
      while (offset < size) {
        signal.throwIfAborted();
        let chunk;
        try {
          chunk = await bridge.postMessage({ action: 'chatGalleryRead', id, offset });
        } catch {
          signal.throwIfAborted();
          throw reselectError();
        }
        signal.throwIfAborted();
        const binary = atob(chunk);
        if (!binary.length || binary.length > size - offset) throw reselectError();
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        parts.push(new Blob([bytes]));
        offset += bytes.length;
        progress(null, '가져오는 중 ' + Math.round((offset * 100) / size) + '%');
      }
      return new File(parts, name, { type });
    },
    release() {
      void bridge.postMessage({ action: 'chatGalleryRelease', id }).catch(() => {});
    },
  }));
}

export function releaseGalleryFiles(files) {
  if (Array.isArray(files)) for (const file of files) file.release?.();
}

function selectionError(files) {
  if (files.length > CHAT_ALBUM_LIMIT) return '한 번에 10개까지 선택할 수 있어.';
  for (const file of files) {
    const error = fileError(file);
    if (error) return error;
    if (!/^(image|video)\//.test(typeOf(file))) return '사진과 동영상을 선택해줘.';
  }
  return '';
}

function makeSheet(root, label) {
  const modal = document.createElement('dialog');
  modal.className = 'ct-gallery-sheet';
  modal.setAttribute('aria-label', label);
  root.append(modal);
  modal.onclose = () => modal.remove();
  modal.onclick = (event) => {
    if (event.target === modal && event.clientY < modal.getBoundingClientRect().top) modal.close();
  };
  return modal;
}

function bindHandle(modal) {
  const handle = modal.querySelector('.ct-grip');
  let drag;
  function expand(value) {
    modal.classList.toggle('is-expanded', value);
    handle.setAttribute('aria-expanded', String(value));
    handle.setAttribute('aria-label', value ? '사진창 줄이기' : '사진창 펼치기');
  }
  handle.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    drag = { y: event.clientY, size: modal.offsetHeight };
  };
  handle.onpointermove = (event) => {
    if (!drag || !event.isPrimary) return;
    const height = drag.size + drag.y - event.clientY;
    modal.style.height = Math.max(180, height) + 'px';
    modal.classList.add('is-dragging');
  };
  handle.onpointerup = (event) => {
    if (!drag || !event.isPrimary) return;
    const delta = drag.y - event.clientY;
    const expanded = modal.classList.contains('is-expanded');
    if (delta < -95 && !expanded) modal.close();
    else if (Math.abs(delta) > 20) expand(delta > 0);
    else if (Math.abs(delta) < 6) expand(!expanded);
    handle.onpointercancel();
  };
  handle.onpointercancel = () => {
    drag = null;
    modal.classList.remove('is-dragging');
    modal.style.removeProperty('height');
  };
  handle.onclick = (e) => {
    if (!e.detail) expand(!modal.classList.contains('is-expanded'));
  };
  return expand;
}

// Browsers can only offer media explicitly added by the user. No local files
// or favorite flags survive a change of conversation or account.
async function browserPhoto(file, highQuality, signal) {
  const heic = /\.(heic|heif)$/i.test(file.name);
  if (!heic && (highQuality || typeOf(file) !== 'image/jpeg')) return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const scale = Math.min(1, (highQuality ? 4096 : 2048) / Math.max(image.width, image.height));
    if (scale === 1 && !heic) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', highQuality ? 0.95 : 0.88),
    );
    canvas.width = canvas.height = 0;
    if (!blob) throw Error();
    if (!heic && blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' });
  } catch {
    signal.throwIfAborted();
    if (!heic) return file;
    throw Object.assign(Error('이 브라우저에서 HEIC 사진을 열 수 없어. JPEG로 선택해줘.'), {
      reselect: true,
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function initChatGallery(root, { current, send, notify }) {
  const photoInput = root.querySelector('#ctPhotos');
  const fileInput = root.querySelector('#ctFile');
  let sheet,
    owner,
    recent = [],
    favorites = new Set();
  function reset() {
    owner = null;
    sheet?.close();
    sheet = null;
    recent = [];
    favorites.clear();
    photoInput.onchange = null;
    photoInput.value = '';
  }

  function deliver(view, files) {
    if (!files.length) return;
    const error = selectionError(files);
    if (current() !== view || error) {
      releaseGalleryFiles(files);
      if (error && current() === view) notify(error);
      return;
    }
    send(view, files);
  }

  function browse(view) {
    if (current() !== view) return;
    const modal = (sheet = makeSheet(root, '사진과 동영상'));
    modal.classList.add('ct-gallery');
    modal.innerHTML = `<button class="ct-grip" type="button" aria-label="사진창 펼치기" aria-expanded="false"></button>
      <div class="ct-gallery-head">
        ${control('close', 'close', '닫기')}
        <button class="ct-album-title" aria-expanded="false"><span>최근 항목</span>${icon('down')}</button>
        <button class="ct-hd" aria-label="사진 고화질" aria-pressed="false"><b>HD</b></button>
      </div>
      <div class="ct-album-menu" hidden>${categories
        .map(
          ([key, label, image]) =>
            `<button data-category="${key}">${icon(image)}<span>${label}</span>${icon('check')}</button>`,
        )
        .join('')}</div>
      <div class="ct-gallery-body"><div class="ct-photo-grid"></div>
        <div class="ct-gallery-empty"></div></div>
      <div class="ct-selection" role="group" aria-label="선택한 항목" hidden></div>
      <div class="ct-gallery-feedback" role="status"></div>
      <div class="ct-gallery-footer">
        <button class="ct-add-photos">${icon('plus')} 사진 추가</button>
        <button class="ct-gallery-send" disabled>보내기</button>
      </div>`;
    const find = (selector) => modal.querySelector(selector);
    const grid = find('.ct-photo-grid'),
      empty = find('.ct-gallery-empty');
    const feedback = find('.ct-gallery-feedback'),
      confirm = find('.ct-gallery-send');
    const menu = find('.ct-album-menu'),
      title = find('.ct-album-title');
    const hd = find('.ct-hd');
    const tray = find('.ct-selection');
    const urls = new Map();
    const selected = new Set();
    let category = 'recent';
    const expand = bindHandle(modal);
    find('[data-cmd=close]').onclick = () => modal.close();
    function toggleMenu(open) {
      menu.hidden = !open;
      title.setAttribute('aria-expanded', String(open));
    }
    title.onclick = () => toggleMenu(menu.hidden);
    menu.onclick = (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      category = btn.dataset.category;
      toggleMenu(false);
      draw();
      grid.parentElement.scrollTop = 0;
    };
    modal.addEventListener('cancel', (e) => {
      if (!menu.hidden) {
        toggleMenu(false);
        e.preventDefault();
      }
    });
    hd.onclick = () => {
      const active = hd.getAttribute('aria-pressed') !== 'true';
      hd.setAttribute('aria-pressed', String(active));
      feedback.textContent = active ? '사진을 고화질로 보내요.' : '사진을 일반 화질로 보내요.';
    };
    function check() {
      const order = [...selected];
      confirm.disabled = !order.length;
      confirm.textContent = order.length ? order.length + '개 보내기' : '보내기';
      tray.hidden = !order.length;
      tray.replaceChildren();
      order.forEach((file, i) => {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.setAttribute('aria-label', i + 1 + '번째 선택 해제');
        const video = isVideo(file);
        remove.innerHTML =
          (video ? '<video muted playsinline preload="metadata"></video>' : '<img alt="">') +
          icon('close');
        remove.firstElementChild.src = urls.get(file) + (video ? '#t=0.01' : '');
        remove.onclick = () => {
          selected.delete(file);
          feedback.textContent = '';
          check();
        };
        tray.append(remove);
      });
      tray.scrollLeft = tray.scrollWidth;
      for (const tile of grid.children) {
        const index = order.indexOf(recent[Number(tile.dataset.pos)]);
        tile.firstElementChild.setAttribute('aria-pressed', String(index >= 0));
        tile.querySelector('b').textContent = index < 0 ? '' : index + 1;
      }
    }
    function draw() {
      title.querySelector('span').textContent = categories.find(([key]) => category === key)[1];
      for (const button of menu.children)
        button.setAttribute('aria-pressed', String(category === button.dataset.category));
      grid.replaceChildren();
      recent.forEach((file, pos) => {
        if (category === 'favorites' && !favorites.has(file)) return;
        if (category === 'videos' && !isVideo(file)) return;
        if (!urls.has(file)) urls.set(file, URL.createObjectURL(file));
        const tile = document.createElement('div');
        tile.dataset.pos = pos;
        const video = isVideo(file);
        tile.innerHTML = `<button class="ct-select-photo" aria-label="${video ? '동영상' : '사진'} ${pos + 1} 선택">
          ${video ? '<video muted playsinline preload="metadata"></video>' + icon('play') : '<img alt="" loading="lazy">'}<b></b></button>
          <button class="ct-favorite" aria-label="즐겨찾기" aria-pressed="${favorites.has(file)}">${icon('heart')}</button>`;
        const media = tile.querySelector('img, video');
        media.src = urls.get(file) + (video ? '#t=0.01' : '');
        tile.firstElementChild.onclick = () => {
          feedback.textContent = '';
          if (!selected.delete(file)) {
            if (selected.size >= CHAT_ALBUM_LIMIT) {
              feedback.textContent = '한 번에 10개까지 선택할 수 있어.';
              return;
            }
            selected.add(file);
          }
          check();
        };
        tile.lastElementChild.onclick = () => {
          if (!favorites.delete(file)) favorites.add(file);
          if (category === 'favorites') draw();
          else tile.lastElementChild.setAttribute('aria-pressed', String(favorites.has(file)));
        };
        grid.append(tile);
      });
      empty.hidden = !!grid.children.length;
      if (!empty.hidden) {
        empty.innerHTML = `<span>${icon(category === 'favorites' ? 'heart' : category === 'videos' ? 'video' : 'photo')}</span>`;
        if (category === 'favorites') empty.append('사진의 하트를 눌러 즐겨찾기에 담아봐.');
        else {
          empty.insertAdjacentHTML(
            'beforeend',
            `<button>${category === 'videos' ? '비디오' : '사진과 동영상'} 불러오기</button>`,
          );
          empty.querySelector('button').onclick = add;
        }
      }
      check();
    }
    function add() {
      toggleMenu(false);
      photoInput.accept = category === 'videos' ? 'video/*' : 'image/*,video/*';
      photoInput.click();
    }
    find('.ct-add-photos').onclick = add;
    photoInput.onchange = () => {
      const files = Array.from(photoInput.files);
      photoInput.value = '';
      if (current() !== view || !modal.open || !files.length) return;
      feedback.textContent = '';
      const added = [];
      for (const file of files) {
        const heic = /\.(heif|heic)$/i.test(file.name);
        const problem = heic
          ? fileError({ name: 'photo.jpg', size: file.size })
          : selectionError([file]);
        if (problem) {
          feedback.textContent = problem;
          continue;
        }
        if (added.length + recent.length >= 60) {
          feedback.textContent = '한 채팅방에서 최대 60개까지 불러올 수 있어.';
          break;
        }
        added.push(file);
      }
      recent = [...added, ...recent];
      if (added.length) {
        category = 'recent';
        if (added.length <= CHAT_ALBUM_LIMIT - selected.size)
          added.forEach((item) => selected.add(item));
        else feedback.textContent = '보낼 항목을 10개까지 체크해줘.';
        draw();
        grid.parentElement.scrollTop = 0;
      }
    };
    confirm.onclick = () => {
      const quality = hd.getAttribute('aria-pressed') === 'true';
      const chosen = Array.from(selected, (file) => {
        if (isVideo(file)) return file;
        const name = file.name.replace(/\.(heic|heif)$/i, '.jpg');
        return { name, size: file.size, read: (signal) => browserPhoto(file, quality, signal) };
      });
      modal.close();
      deliver(view, chosen);
    };
    modal.addEventListener(
      'close',
      () => {
        if (sheet === modal) {
          sheet = null;
          photoInput.onchange = null;
        }
        urls.forEach((url) => URL.revokeObjectURL(url));
        urls.clear();
        selected.clear();
        modal.replaceChildren();
        if (owner !== view) return;
        // Bound retained references even when selecting large videos.
        let bytes = 0;
        recent = recent.filter((f, i) => {
          if (i >= 32 || bytes + f.size > 128 * 1024 ** 2) return false;
          bytes += f.size;
          return true;
        });
        favorites = new Set(recent.filter((f) => favorites.has(f)));
      },
      { once: true },
    );
    draw();
    expand(false);
    modal.showModal();
  }

  async function photos(view) {
    const bridge = window.webkit?.messageHandlers?.mallinoiSite;
    if (window.__MALLINOI_CHAT_GALLERY__ && bridge) {
      try {
        const result = await bridge.postMessage({ action: 'chatGallery' });
        if (!result?.fallback) return deliver(view, nativeItems(bridge, result?.files || []));
      } catch (error) {
        if (current() === view)
          notify(/[가-힣]/.test(error.message) ? error.message : '사진첩을 열 수 없어. 다시 시도해줘.');
        return;
      }
    }
    if (window.__MALLINOI_ANDROID_CHAT_GALLERY__) {
      photoInput.accept = 'image/*,video/*';
      photoInput.onchange = () => {
        const files = Array.from(photoInput.files);
        photoInput.value = '';
        photoInput.onchange = null;
        // A gallery provider may lose a URI grant during a filter change.
        // Check each handle as it is opened and offer a fresh selection if needed.
        deliver(
          view,
          files.map((file) => ({
            name: file.name,
            size: file.size,
            async read(signal) {
              signal.throwIfAborted();
              try {
                await file.slice(0, 1).arrayBuffer();
                return file;
              } catch {
                throw reselectError();
              }
            },
          })),
        );
      };
      return photoInput.click();
    }
    browse(view);
  }

  function open(view) {
    if (owner !== view) reset();
    owner = view;
    const modal = (sheet = makeSheet(root, '첨부'));
    modal.addEventListener(
      'close',
      () => {
        if (modal === sheet) sheet = null;
      },
      { once: true },
    );
    modal.innerHTML = `<div class="ct-title"><h2 tabindex="-1" autofocus>첨부</h2>${control('close', 'close', '닫기')}</div>
      <div class="ct-attach-options">
        <button data-media>${icon('photo')}사진 · 동영상</button>
        <button data-document>${icon('file')}파일</button>
      </div>`;
    modal.querySelector('[data-cmd=close]').onclick = () => modal.close();
    modal.querySelector('[data-media]').onclick = () => {
      modal.close();
      void photos(view);
    };
    modal.querySelector('[data-document]').onclick = () => {
      modal.close();
      fileInput.click();
    };
    modal.showModal();
  }
  return { open, reset, deliver };
}
