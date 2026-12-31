import { mediaProgress } from './community-media.js';
import { initChatAlbums } from './chat-album.js?v=20261228-02';
import { initChatGallery, releaseGalleryFiles } from './chat-gallery.js?v=20261227-10';
import { bindChatComposer, CHAT_MESSAGE_LIMIT } from './chat-composer.js?v=20261230-12';
import { selectChatEmoticonPack, showChatEmoticons } from './chat-emoticons.js?v=20261231-09';
import {
  acceptedFiles,
  typeOf,
  fileError,
  addAttachments,
  downloadFile,
  sendFile,
} from './chat-files.js?v=20261227-10';
import { addPage, discardExpired, formatBytes } from './chat-history.js';
import { bindChatRowSwipe } from './chat-row-swipe.js?v=20261227-05';
import { getCurrentUser, getNicknameValue, loginHref, saveRedirect } from './auth-store.js';
import { withAssetVersion } from './site-version.js';
import { supabase } from './supabase-client.js';
import { contact, control, escape, roomName, roomRow, shell, timeline } from './chat-view.js?v=20261230-08';
import { initChatSheet } from './chat-sheet.js?v=20261228-04';
import { acknowledgeRelatedPage } from './notification-visit.js';

const CHAT_MEDIA_WAIT_MS = 10_000;

export async function initChat() {
  const root = document.getElementById('chatApp');
  const user = await getCurrentUser();
  if (!root?.isConnected) return;
  if (!user) {
    root.innerHTML = `<section class="ct-guest"><img src="./images/heading-icons/related.webp" alt="">
      <h1>채팅</h1><p>로그인하면 내 대화를 볼 수 있어.</p>
      <a href="${escape(loginHref())}" class="ct-primary">로그인</a></section>`;
    root.querySelector('a').onclick = () => saveRedirect(location.href);
    return;
  }
  const loadingScreen = root.querySelector('#chatLoadStatus');
  root.innerHTML = shell();
  if (loadingScreen) root.append(loadingScreen);
  const $ = (selector) => root.querySelector(selector);
  const controller = new AbortController();
  const { signal } = controller;
  const mobile = matchMedia('(max-width: 760px)');
  const feed = $('.ct-feed'),
    input = $('#ctInput'),
    query = $('#ctQuery');
  const form = $('.ct-compose'),
    panel = $('.ct-picker'),
    dialog = $('dialog');
  const sendButton = form.querySelector('[type=submit]');
  const fileInput = $('#ctFile');
  const list = $('#ctRooms');
  const swipe = bindChatRowSwipe(list, { signal });
  fileInput.accept = acceptedFiles;
  const uploads = new Map();
  const drafts = new Map(),
    pending = new Set(),
    retries = new Map();
  let rooms = [],
    filter = 'all',
    active = null,
    readPending = false;
  let revision = 0,
    firstLoad = true,
    syncing = false,
    toastTimer,
    incomingTimer;
  let lastMarkup = '',
    pendingRoomId = '';
  const current = () => root.isConnected && !signal.aborted;
  const albums = initChatAlbums(root, feed, request);
  const gallery = initChatGallery(root, {
    current: () => current() && active,
    notify,
    send(view, files) {
      if (pending.has(view.room.id)) return releaseGalleryFiles(files);
      discardAttachment(view);
      view.file = files;
      form.requestSubmit();
    },
  });
  const atBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 55;
  const showLimit = () => notify('메시지는 2,000자까지 보낼 수 있어.');
  const composer = bindChatComposer(input, {
    signal,
    onChange(text) {
      if (active) drafts.set(active.room.id, text);
      compose();
    },
    onLimit: showLimit,
  });

  function discardAttachment(view) {
    if (!view?.file) return;
    if (!pending.has(view.room.id)) releaseGalleryFiles(view.file);
    view.file = null;
    retries.delete(view.room.id);
  }
  function resetMedia() {
    albums.clear();
    gallery.reset();
    discardAttachment(active);
  }
  function stop() {
    controller.abort();
    resetMedia();
    clearInterval(timer);
    clearTimeout(incomingTimer);
    clearTimeout(toastTimer);
    subscription?.unsubscribe();
    dialog.close();
    root.replaceChildren(...(loadingScreen ? [loadingScreen] : []));
    if (loadingScreen) loadingScreen.hidden = false;
    for (const job of uploads.values()) job.cancel.abort();
    uploads.clear();
    drafts.clear();
    pending.clear();
    retries.clear();
    active = null;
    rooms = [];
  }
  function resetSession() {
    if (!current()) return;
    stop();
    delete root.dataset.ready;
    setTimeout(() => {
      if (root.isConnected) void initChat();
    }, 0);
  }

  async function request(name, args = {}) {
    if (!current()) throw new Error('Inactive view');
    const { data, error } = await supabase.rpc(name, args);
    if (!current()) throw new Error('Inactive view');
    if (error) throw error;
    return data;
  }

  function notify(message) {
    if (!current()) return;
    clearTimeout(toastTimer);
    const line = $('.ct-alert');
    line.textContent = message;
    line.hidden = false;
    toastTimer = setTimeout(() => {
      line.hidden = true;
    }, 3000);
  }
  function inbox() {
    const term = query.value.trim().toLocaleLowerCase();
    const matched = rooms.filter((r) => {
      if (filter === 'unread' && !Number(r.unread_count)) return false;
      if (filter === 'group' && r.kind !== 'group') return false;
      const names = [roomName(r, user.id), r.title, ...r.members.map((m) => m.nickname)];
      return names.some((name) => name?.toLocaleLowerCase().includes(term));
    });
    const markup = matched.map((room) => roomRow(room, user.id, active?.room.id)).join('');
    if (markup !== lastMarkup) {
      const focus = document.activeElement;
      const { room: focusId, leaveRoom: leaveId } = list.contains(focus) ? focus.dataset : {};
      list.innerHTML = markup;
      lastMarkup = markup;
      swipe.restore();
      if (focusId)
        list.querySelector(`[data-room="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
      if (leaveId)
        list.querySelector(`[data-leave-room="${CSS.escape(leaveId)}"]`)?.focus({ preventScroll: true });
    }
    $('#ctEmpty').hidden = !!matched.length;
    $('#ctEmpty').textContent = term
      ? '검색 결과가 없어.'
      : filter === 'unread'
        ? '모든 메시지를 읽었어.'
        : filter === 'group'
          ? '아직 단체 채팅방이 없어.'
          : '새 채팅을 눌러 먼저 인사해 봐!';
    const count = rooms.reduce((n, r) => n + Number(r.unread_count), 0);
    $('#ctUnread').textContent = count ? String(count) : '';
    window.dispatchEvent(new CustomEvent('mallin:chat-count', { detail: { userId: user.id, count } }));
  }

  function updateURL(roomId) {
    const url = new URL(location.href);
    if (roomId) url.searchParams.set('room', roomId);
    else url.searchParams.delete('room');
    if (url.href === location.href) return;
    const push = roomId && mobile.matches && !new URL(location.href).searchParams.has('room');
    if (push) history.pushState({ pjax: true, chatFromList: true }, '', url);
    else if (!roomId && history.state?.chatFromList) history.back();
    else history.replaceState(history.state, '', url);
  }
  function incoming(next) {
    if (!active || firstLoad) return;
    const prior = new Map(rooms.map((room) => [room.id, room.last_message?.id]));
    const button = $('.ct-incoming');
    const message = next.find(
      (r) =>
        !r.muted &&
        r.unread_count &&
        r.id !== active?.room.id &&
        r.last_message?.sender_id !== user.id &&
        r.last_message?.id !== prior.get(r.id),
    );
    if (message && !root.querySelector('dialog[open]')) {
      clearTimeout(incomingTimer);
      button.dataset.target = message.id;
      button.hidden = false;
      incomingTimer = setTimeout(() => {
        button.hidden = true;
      }, 4500);
    } else if (!next.some((r) => r.id === button.dataset.target && r.unread_count && !r.muted)) {
      button.hidden = true;
    }
  }
  function closeRoom() {
    $('.ct-incoming').hidden = true;
    pendingRoomId = '';
    resetMedia();
    active = null;
    setThreadLoading(false);
    fileInput.value = '';
    $('.ct-file-draft').hidden = true;
    $('.ct-file-draft span').textContent = '';
    root.classList.remove('is-chatting');
    $('.ct-thread').hidden = true;
    $('.ct-blank').hidden = false;
    $('#ctMessages').replaceChildren();
    $('.ct-contact').replaceChildren();
    panel.hidden = true;
    dialog.close();
    composer.setText('');
    updateURL(null);
    inbox();
  }
  function header(room) {
    $('.ct-contact').innerHTML = contact(room, user.id);
    $('.ct-top .ct-tools').innerHTML =
      (room.kind === 'self' ? '' : control('mute', room.muted ? 'muted' : 'bell', room.muted ? '알림 켜기' : '알림 끄기')) +
      control('info', 'more', '채팅방 정보');
  }
  function compose() {
    const file = active?.file;
    const busy = !!active && pending.has(active.room.id);
    const job = uploads.get(active?.room.id);
    $('.ct-upload').hidden = !job;
    if (job) mediaProgress($('.ct-upload span'), job.fraction, job.label);
    const strip = $('.ct-file-draft');
    strip.hidden = !file || (Array.isArray(file) && busy);
    strip.querySelector('span').textContent = Array.isArray(file)
      ? `사진·동영상 ${file.length}개 · 다시 보내려면 전송을 눌러줘.`
      : file
      ? `${file.name} · ${formatBytes(file.size)} · 전송 후 30일 보관`
      : '';
    $('[data-cmd=detach]').disabled = $('[data-cmd=attach]').disabled = busy;
    sendButton.disabled =
      !active || (!composer.getText().trim() && !file) || busy;
  }
  function setThreadLoading(loading) {
    if (loadingScreen) loadingScreen.hidden = !loading;
    if (loading) $('#ctMessages').setAttribute('aria-busy', 'true');
    else $('#ctMessages').removeAttribute('aria-busy');
  }

  function openRoom(room, auto = false) {
    if (!room || (active?.room.id === room.id && active.room.history_version === room.history_version))
      return;
    resetMedia();
    swipe.close();
    $('.ct-incoming').hidden = true;
    root.classList.add('is-chatting');
    $('.ct-thread').hidden = false;
    $('.ct-blank').hidden = true;
    panel.hidden = true;
    $('[data-cmd=later]').hidden = $('[data-cmd=earlier]').hidden = $('[data-cmd=jump]').hidden = true;
    $('#ctMessages').replaceChildren();
    setThreadLoading(true);
    active = {
      file: null,
      room,
      messages: [],
      loaded: false,
      more: false,
      auto,
      initialUnread: Number(room.unread_count),
    };
    header(room);
    composer.setText(drafts.get(room.id) || '');
    compose();
    if (!auto) updateURL(room.id);
    inbox();
    void load(active);
  }

  async function markRead() {
    const view = active;
    if (
      !view?.loaded ||
      view.newer ||
      !view.room.unread_count ||
      readPending ||
      document.hidden ||
      !document.hasFocus() ||
      root.querySelector('dialog[open]') ||
      !atBottom()
    )
      return;
    const latest = view.messages.at(-1)?.id;
    if (!latest || latest !== view.room.last_message?.id) return;
    readPending = true;
    try {
      await request('chat_read', { p_room_id: view.room.id, p_message_id: latest });
      if (view.room.last_message?.id === latest) view.room.unread_count = 0;
      inbox();
      window.dispatchEvent(new Event('mallin:chat-read'));
      if (active === view) {
        // An in-flight receipt request may still count this viewer as unread.
        view.receiptRequest = null;
        void syncReceipts(view);
      }
    } catch {
      // Retried on the next synchronization while this thread is visible.
    } finally {
      readPending = false;
    }
  }
  function jump() {
    if (active?.newer) return void load(active, 'latest');
    feed.scrollTop = feed.scrollHeight;
    $('[data-cmd=jump]').hidden = true;
    void markRead();
  }

  function updateJump(view) {
    const button = $('[data-cmd=jump]');
    button.hidden = !view.newer;
    button.querySelector('span').textContent = view.arrived ? '새 메시지' : '최신으로';
  }

  function showReceiptText(image) {
    const receipt = image.parentElement;
    if (receipt) receipt.replaceChildren(receipt.textContent);
  }

  function receiptDigitSource(digit) {
    return withAssetVersion(`./assets/images/chat-receipts/${digit}.webp`);
  }

  async function prepareReceiptDigits(view) {
    if (!view.initialUnread || view.room.kind === 'self') return;
    // Marking the room as read after reveal can change the displayed digits.
    const images = view.receiptDigitImages = new Map();
    await Promise.allSettled(Array.from('0123456789', async (digit) => {
      const image = document.createElement('img');
      image.src = receiptDigitSource(digit);
      await image.decode();
      images.set(digit, image);
    }));
  }

  function paintReceipts(view) {
    for (const receipt of feed.querySelectorAll('[data-receipt-for]')) {
      const count = view.receipts?.[receipt.dataset.receiptFor] || 0;
      const label = count ? String(count) : '';
      if (receipt.textContent === label) continue;
      receipt.hidden = !count;
      receipt.title = count ? `아직 읽지 않은 사람 ${count}명` : '';
      receipt.replaceChildren();
      if (!count) continue;
      if (view.loaded && view.receiptDigitImages &&
          [...label].some((digit) => !view.receiptDigitImages.has(digit))) {
        receipt.append(label);
        continue;
      }

      const accessibleCount = document.createElement('span');
      accessibleCount.className = 'sr-only';
      accessibleCount.textContent = label;
      receipt.append(accessibleCount);
      for (const digit of label) {
        const image = document.createElement('img');
        image.alt = '';
        image.width = 11;
        image.height = 15;
        image.addEventListener('error', () => showReceiptText(image), { once: true });
        image.src = receiptDigitSource(digit);
        receipt.append(image);
      }
    }
  }

  async function syncReceipts(view) {
    if (active !== view || view.room.kind === 'self') return;
    const ids = view.messages.map((message) => message.id);
    if (!ids.length) return;
    const receiptRequest = { key: ids.join(',') };
    if (view.receiptRequest?.key === receiptRequest.key) return;
    view.receiptRequest = receiptRequest;
    try {
      const counts = await request('chat_receipt_counts', {
        p_room_id: view.room.id,
        p_message_ids: ids,
      });
      if (active !== view || view.receiptRequest !== receiptRequest) return;
      view.receipts = counts;
      paintReceipts(view);
    } catch {
      // Keep the last confirmed counts while disconnected.
    } finally {
      if (view.receiptRequest === receiptRequest) view.receiptRequest = null;
    }
  }

  function render(view, bottom = false) {
    // Preserve a visible message's screen position when the opposite page is discarded.
    const edge = feed.getBoundingClientRect().top;
    const anchor =
      !bottom &&
      [...feed.querySelectorAll('[data-mid]')].find((el) => el.getBoundingClientRect().bottom > edge);
    const oldTop = anchor && anchor.getBoundingClientRect().top;
    $('[data-cmd=earlier]').hidden = !view.more;
    $('[data-cmd=later]').hidden = !view.newer;
    updateJump(view);
    albums.render(view, $('#ctMessages'), timeline(view.messages, view.room, user.id, view.boundary));
    paintReceipts(view);
    if (bottom && !view.newer) jump();
    else if (anchor) {
      const match = feed.querySelector(`[data-mid="${anchor.dataset.mid}"]`);
      if (match) feed.scrollTop += match.getBoundingClientRect().top - oldTop;
    }
  }

  async function prepareFirstReceipts(view, deadline) {
    const syncing = syncReceipts(view);
    const pendingRequest = view.receiptRequest;
    const timedOut = await Promise.race([syncing.then(() => false), deadline]);
    if (!current() || active !== view) return;
    if (timedOut) {
      // The timed-out response must not paint badges after this view is revealed.
      if (view.receiptRequest === pendingRequest) view.receiptRequest = null;
      return;
    }

    const pendingImages = new Set(feed.querySelectorAll('.ct-receipt img'));
    await Promise.race([
      Promise.all([...pendingImages].map(async (image) => {
        try {
          await image.decode();
        } catch {
          showReceiptText(image);
        } finally {
          pendingImages.delete(image);
        }
      })),
      deadline,
    ]);
    if (!current() || active !== view) return;
    for (const image of pendingImages) showReceiptText(image);
  }

  async function prepareFirstView(view) {
    const inspected = new Set();
    let timeout;
    const deadline = new Promise((resolve) => {
      timeout = setTimeout(() => resolve(true), CHAT_MEDIA_WAIT_MS);
    });
    try {
      const receipts = prepareFirstReceipts(view, deadline);
      let requests = [receipts, prepareReceiptDigits(view)];
      while (current() && active === view) {
        // Resizing a card can bring an earlier message into view.
        feed.scrollTop = feed.scrollHeight;
        requests.push(...albums.prepareMedia(view, inspected));
        if (!requests.length) return;
        const timedOut = await Promise.race([Promise.allSettled(requests).then(() => false), deadline]);
        if (timedOut) {
          await receipts;
          return;
        }
        requests = [];
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  async function load(view, direction = 'latest') {
    if (view.loading) return;
    view.loading = true;
    const args = { p_room_id: view.room.id };
    if (direction === 'earlier') args.p_before_id = view.messages[0]?.id;
    if (direction === 'later') args.p_after_id = view.messages.at(-1)?.id;
    try {
      const batch = await request(direction === 'later' ? 'chat_messages_after' : 'chat_messages', args);
      if (active !== view) return;
      await addAttachments(request, view.room.id, batch);
      if (active !== view) return;
      if (!view.loaded && view.initialUnread) {
        const mine = view.room.members.find((m) => m.id === user.id);
        view.boundary = batch.find((m) => m.sender_id !== user.id && m.id > mine?.last_read_id)?.id;
      }
      addPage(view, batch, direction);
      if (direction === 'latest') view.sent = false;
      if (!view.newer) view.arrived = false;
      const firstView = !view.loaded;
      if (firstView) setThreadLoading(true);
      render(view, direction === 'latest');
      if (firstView) {
        await prepareFirstView(view);
        if (!current() || active !== view) return;
        view.loaded = true;
        setThreadLoading(false);
        jump();
      } else {
        void syncReceipts(view);
      }
    } catch (error) {
      if (!current() || view !== active) return;
      if (error.code === '42501') {
        closeRoom();
        void refresh();
      } else if (!view.loaded) {
        setThreadLoading(false);
        $('#ctMessages').innerHTML = '<p class="chat-state">대화에 다시 연결하고 있어.</p>';
      }
      notify('대화를 불러오지 못했어.');
    } finally {
      view.loading = false;
    }
  }

  async function refresh(targetId) {
    if (!current() || (!targetId && document.hidden)) return;
    if (targetId) pendingRoomId = targetId;
    syncing = true;
    const version = ++revision;
    try {
      const next = await request('chat_list');
      if (version !== revision) return;
      incoming(next);
      rooms = next;
      root.dataset.ready = 'true';
      const wasFirst = firstLoad;
      firstLoad = false;
      const desired =
        pendingRoomId ||
        (wasFirst && new URL(location.href).searchParams.get('room')) ||
        active?.room.id;
      pendingRoomId = '';
      const room = rooms.find((r) => r.id === desired);
      if (desired && !room) {
        closeRoom();
        notify('이 채팅방에 참여하고 있지 않아.');
      } else if (
        room &&
        (room.id !== active?.room.id || room.history_version !== active?.room.history_version)
      ) {
        openRoom(room);
      } else if (room) {
        const previous = active.room;
        active.room = room;
        const sameProfile = (member, index) => {
          const peer = previous.members[index];
          return (
            member.id === peer.id &&
            member.nickname === peer.nickname &&
            member.profile_image_url === peer.profile_image_url
          );
        };
        const changed =
          room.members.length !== previous.members.length || !room.members.every(sameProfile);
        if (changed || previous.muted !== room.muted || roomName(previous, user.id) !== roomName(room, user.id))
          header(room);
        if (!active.loaded) {
          void load(active);
          inbox();
          return;
        }
        if (discardExpired(active, room.as_of)) render(active, atBottom());
        const behind = room.last_message?.id !== active.messages.at(-1)?.id;
        if (active.sent || (behind && !active.newer && atBottom())) {
          void load(active);
        } else if (behind) {
          active.newer = true;
          if (room.last_message?.id !== previous.last_message?.id) active.arrived = true;
          updateJump(active);
          $('[data-cmd=later]').hidden = false;
        } else if (changed) render(active, atBottom());
        else void markRead();
        if (active.loaded && !active.loading) void syncReceipts(active);
      } else if (wasFirst && !mobile.matches) {
        const readRoom = rooms.find((r) => !r.unread_count && r.last_message);
        if (readRoom) openRoom(readRoom, true);
      }
      if (!active) setThreadLoading(false);
      inbox();
    } catch (error) {
      if (!current() || version !== revision) return;
      if (error.code === '42501') {
        rooms = [];
        closeRoom();
      }
      if (firstLoad || !rooms.length) {
        setThreadLoading(false);
        $('#ctEmpty').hidden = false;
        $('#ctEmpty').textContent = '채팅방에 연결할 수 없어. 잠시 후 다시 시도할게.';
      } else notify('채팅에 다시 연결하고 있어.');
    } finally {
      if (revision === version) syncing = false;
    }
  }
  function leave(id) {
    if (!current()) return;
    uploads.get(id)?.cancel.abort();
    drafts.delete(id);
    retries.delete(id);
    rooms = rooms.filter((r) => r.id !== id);
    if (active?.room.id === id) closeRoom();
    else inbox();
    notify('채팅방에서 나왔어.');
    void refresh();
  }

  const sheet = initChatSheet(dialog, {
    userId: user.id,
    async loadSelfProfile() {
      const { data } = await supabase
        .from('public_profiles')
        .select('nickname,profile_image_url')
        .eq('id', user.id)
        .abortSignal(signal)
        .maybeSingle();
      return {
        id: user.id,
        nickname: data?.nickname || getNicknameValue(user) || '내 계정',
        profile_image_url: data?.profile_image_url,
      };
    },
    request,
    refresh,
    leave,
    blocked() {
      if (!current()) return;
      rooms = [];
      closeRoom();
      void refresh();
    },
  });

  async function send(event) {
    event.preventDefault();
    const view = active;
    // Sending from the gallery must never send or erase unfinished text.
    const file = view?.file;
    const original = Array.isArray(file) ? '' : composer.getText();
    const body = original.trim();
    if (!view || (!body && !file) || pending.has(view.room.id)) return;
    if (body.length > CHAT_MESSAGE_LIMIT) return showLimit();
    const id = view.room.id;
    const prev = retries.get(id);
    const key = prev?.body === body && prev.file === file ? prev.key : crypto.randomUUID();
    const prepared = prev?.file === file && prev?.prepared ? prev.prepared : {};
    if (file) uploads.set(id, {
      cancel: new AbortController(), label: Array.isArray(file) ? '사진·동영상 준비 중' : '파일 준비 중', fraction: 0,
    });
    pending.add(id);
    panel.hidden = true;
    compose();
    try {
      const args = { p_room_id: id, p_body: body, p_client_id: key };
      if (file) {
        const job = uploads.get(id);
        await sendFile(request, args, file, {
          userId: user.id,
          signal: job.cancel.signal,
          prepared,
          onProgress(fraction, label) {
            job.fraction = fraction;
            job.label = label;
            if (current() && active?.room.id === id)
              mediaProgress($('.ct-upload span'), fraction, label);
          },
        });
      } else await request('chat_send', args);
      retries.delete(id);
      if (drafts.get(id) === original) drafts.delete(id);
      if (active?.room.id === id) {
        if (composer.getText() === original) composer.setText('');
        if (active.file === file) active.file = null;
        active.sent = true;
      }
      void refresh();
    } catch (error) {
      if (!current()) return;
      if (!file || active?.file === file) retries.set(id, { body, key, file, prepared });
      if (error.name === 'AbortError' || error.reselect) {
        if (Array.isArray(file) && active?.file === file) discardAttachment(active);
        return notify(error.reselect ? error.message : '전송을 취소했어.');
      }
      if (file && (error.media || (!error.code && /[가-힣]/.test(error.message))))
        return notify(error.message);
      if (error.message?.includes('Chat emoticon unavailable'))
        notify('구매한 이모티콘만 보낼 수 있어.');
      else if (file && error.code === '22023') notify('파일의 형식과 이름, 크기를 확인해줘.');
      else notify('전송하지 못했어. 다시 보내기를 눌러줘.');
    } finally {
      if (active?.file !== file) releaseGalleryFiles(file);
      uploads.delete(id);
      pending.delete(id);
      if (current() && active?.room.id === id) compose();
    }
  }

  function picker() {
    const bottom = atBottom();
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      void showChatEmoticons(panel, user.id);
      input.blur();
    }
    if (current() && !active?.newer && bottom) jump();
  }
  let attachingTo;
  fileInput.onchange = () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || !active || attachingTo !== active || pending.has(active.room.id)) return;
    if (/^(image|video)\//.test(typeOf(file))) return gallery.deliver(active, [file]);
    const problem = fileError(file);
    if (problem) return notify(problem);
    const bottom = atBottom();
    discardAttachment(active);
    active.file = file;
    compose();
    if (bottom && !active.newer) jump();
  };
  async function download(btn) {
    const view = active;
    btn.disabled = true;
    try {
      const id = Number(btn.dataset.download);
      const file = view.messages.find((m) => m.id === id)?.attachment;
      if (!file) return;
      await downloadFile(request, view.room.id, id, file, () => active === view);
    } catch {
      if (active === view) notify('파일을 받을 수 없어. 보관 기간과 연결 상태를 확인해줘.');
    } finally {
      btn.disabled = false;
    }
  }

  async function toggleMute(btn) {
    const view = active;
    const muted = !view.room.muted;
    btn.disabled = true;
    try {
      await request('chat_mute', { p_room_id: view.room.id, p_muted: muted });
      if (view !== active) return;
      view.room.muted = muted;
      header(view.room);
      inbox();
      notify(muted ? '이 채팅방 알림을 껐어.' : '이 채팅방 알림을 켰어.');
    } catch {
      notify('알림을 변경하지 못했어.');
    } finally {
      btn.disabled = false;
    }
  }

  root.addEventListener(
    'click',
    (event) => {
      if (!panel.hidden && event.target.closest('.ct-feed, .ct-top, .ct-incoming')) picker();
      const button = event.target.closest('button');
      if (!button || dialog.contains(button)) return;
      const { cmd, room, leaveRoom, filter: next, emoticonCode, packKey } = button.dataset;
      if (cmd === 'incoming') return openRoom(rooms.find((r) => r.id === button.dataset.target));
      if (room) return openRoom(rooms.find((r) => r.id === room));
      if (leaveRoom) {
        const target = rooms.find((r) => r.id === leaveRoom);
        if (target) sheet.confirmLeave(target);
        return;
      }
      if (next) {
        filter = next;
        root
          .querySelectorAll('[data-filter]')
          .forEach((el) => el.setAttribute('aria-pressed', String(el === button)));
        inbox();
        return;
      }
      if (cmd === 'new') return sheet.choose();
      if (!active) return;
      if (button.dataset.album) return albums.show(active, button.dataset.album);
      if (button.dataset.download) return void download(button);
      if (cmd === 'attach') {
        panel.hidden = true;
        input.blur();
        attachingTo = active;
        gallery.open(active);
        return;
      }
      if (cmd === 'cancel-upload') return uploads.get(active.room.id)?.cancel.abort();
      if (cmd === 'detach') {
        discardAttachment(active);
        compose();
        return;
      }
      if (emoticonCode && panel.contains(button)) {
        const bottom = atBottom();
        if (composer.insertEmoticon(emoticonCode, button.querySelector('img')?.src)) {
          panel.hidden = true;
          if (bottom && !active.newer) jump();
        }
      } else if (packKey && panel.contains(button)) {
        selectChatEmoticonPack(panel, packKey);
      } else if (cmd === 'back') closeRoom();
      else if (cmd === 'earlier' || cmd === 'later') void load(active, cmd);
      else if (cmd === 'mute') void toggleMute(button);
      else if (cmd === 'info') sheet.info(active.room);
      else if (cmd === 'jump') jump();
      else if (cmd === 'smile') picker();
    },
    { signal },
  );
  root.addEventListener(
    'error',
    (e) => {
      if (e.target.matches?.('.ct-avatar img'))
        e.target.replaceWith(e.target.parentNode.dataset.initial);
    },
    { capture: true, signal },
  );
  input.onfocus = () => {
    panel.hidden = true;
  };
  form.onsubmit = send;
  let keepEditingOnSend = false;
  sendButton.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    keepEditingOnSend = document.activeElement === input;
    if (keepEditingOnSend) event.preventDefault();
  }, { signal });
  sendButton.addEventListener('pointercancel', () => { keepEditingOnSend = false; }, { signal });
  sendButton.addEventListener('mousedown', (event) => {
    if (event.button === 0 && document.activeElement === input) event.preventDefault();
  }, { signal });
  sendButton.addEventListener('click', (event) => {
    const restoreFocus = event.detail > 0 && keepEditingOnSend && document.activeElement !== input;
    keepEditingOnSend = false;
    // Restore focus within the tap while iOS still allows the keyboard to open.
    if (restoreFocus) input.focus({ preventScroll: true });
  }, { signal });
  feed.addEventListener('click', () => {
    if (document.activeElement === input) input.blur();
  }, { signal });
  query.oninput = inbox;
  feed.onscroll = () => {
    if (!active?.newer && atBottom()) {
      $('[data-cmd=jump]').hidden = true;
      void markRead();
    }
  };
  const visual = window.visualViewport;
  let viewportFrame = 0;
  let viewportHeight;
  let viewportTop = 0;
  let layoutWidth = window.innerWidth;
  let fullHeight = window.innerHeight;
  let keyboardVisible = false;
  function updateViewport() {
    viewportFrame = 0;
    if (!visual || Math.abs(visual.scale - 1) > 0.01 || visual.height <= 0) return;
    const layoutHeight = window.innerHeight;
    const height = visual.height;
    const choosingMembers = dialog.matches('.ct-choose-sheet[open]');
    const editing = root.contains(document.activeElement) &&
      document.activeElement.matches('input, textarea, [contenteditable="true"]');
    if (Math.abs(window.innerWidth - layoutWidth) > 40) {
      layoutWidth = window.innerWidth;
      fullHeight = layoutHeight;
    }
    // WebKit may pan even when the layout viewport has already shrunk to the
    // keyboard. Its visible top and height are independent measurements.
    keyboardVisible = (editing || keyboardVisible) && Math.max(layoutHeight, fullHeight) - height > 120;
    viewportTop = editing || keyboardVisible || viewportTop > 0 ? Math.max(0, visual.offsetTop) : 0;
    if (!choosingMembers && !editing && !keyboardVisible && !viewportTop) {
      fullHeight = Math.max(layoutHeight, height);
    }
    const bottom = atBottom();
    root.style.setProperty('--ct-height', height + 'px');
    root.style.setProperty('--ct-full-height', fullHeight + 'px');
    root.style.setProperty('--ct-keyboard-top', viewportTop + 'px');
    root.style.setProperty('--ct-viewport-bottom', (layoutHeight - height - viewportTop) + 'px');
    root.classList.toggle('is-keyboard-visible', keyboardVisible);
    if (!choosingMembers && height !== viewportHeight && active && !active.newer && bottom) jump();
    viewportHeight = height;
  }
  function scheduleViewport() {
    if (dialog.open && dialog.classList.contains('ct-choose-sheet')) {
      if (viewportFrame) cancelAnimationFrame(viewportFrame);
      updateViewport();
      return;
    }
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateViewport);
  }
  mobile.addEventListener(
    'change',
    () => {
      if (mobile.matches && active?.auto) closeRoom();
    },
    { signal },
  );
  const sync = () => void refresh();
  visual?.addEventListener('resize', scheduleViewport, { signal });
  visual?.addEventListener('scroll', scheduleViewport, { signal });
  window.addEventListener('resize', scheduleViewport, { signal });
  root.addEventListener('focusin', scheduleViewport, { signal });
  root.addEventListener('focusout', scheduleViewport, { signal });
  signal.addEventListener('abort', () => cancelAnimationFrame(viewportFrame), { once: true });
  document.addEventListener('visibilitychange', sync, { signal });
  window.addEventListener('focus', sync, { signal });
  window.addEventListener('mallin:chat-notified', sync, { signal });
  // Returning to the inbox through history should keep drafts and the list's scroll position.
  const chatPath = location.pathname;
  window.addEventListener(
    'mallin:before-pjax-navigate',
    (event) => {
      const url = new URL(event.detail.to);
      if (
        url.pathname !== chatPath ||
        url.origin !== location.origin ||
        url.href !== location.href ||
        url.searchParams.has('room') ||
        event.detail.options?.softRefresh
      )
        return;
      event.preventDefault();
      if (active) closeRoom();
      else $('.ct-list').scrollTop = 0;
    },
    { signal },
  );
  window.addEventListener('mallin:before-pjax-swap', stop, { once: true, signal });
  window.addEventListener(
    'pagehide',
    (e) => {
      stop();
      if (e.persisted) window.addEventListener('pageshow', () => void initChat(), { once: true });
    },
    { once: true, signal },
  );
  const timer = setInterval(() => {
    if (!syncing) sync();
  }, 4500);
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (session?.user && session.user.id !== user.id))
      queueMicrotask(resetSession);
  });
  updateViewport();
  void refresh();
  // Capacity alerts give administrators a direct link to the report.
  if (new URLSearchParams(location.search).get('storage') === '1') {
    void request('chat_capacity_summary')
      .then((data) => {
        if (!data || !current() || dialog.open) return;
        sheet.admin(data);
        acknowledgeRelatedPage({ page: 'announcement', actionUrl: '/chat.html?storage=1' }, root, current);
      })
      .catch(() => {});
  }
}
