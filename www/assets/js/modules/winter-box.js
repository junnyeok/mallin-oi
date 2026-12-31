import { isBgmPlaybackForeground } from './bgm-audio-session.js';

// The local demo derives its balance and ownership from one draw history.
export function createWinterDraw(item, savedCodes = []) {
  const rewards = item.previewImages;
  const known = new Set(rewards.map(({ code }) => code));
  const owned = new Set(Array.isArray(savedCodes) ? savedCodes.filter(code => known.has(code)) : []);
  return {
    get codes() { return [...owned]; },
    get balance() { return (rewards.length - owned.size) * item.price; },
    draw() {
      const remaining = rewards.filter(({ code }) => !owned.has(code));
      if (!remaining.length) return null;
      const reward = remaining[Math.floor(Math.random() * remaining.length)];
      owned.add(reward.code);
      return reward;
    },
    reset() { owned.clear(); },
  };
}

const storageKey = 'store:preview:winter-edition-box:v1';

function loadDraws() {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey));
  } catch {
    return [];
  }
}

function pickles(amount) {
  return `${amount.toLocaleString('ko-KR')} 피클`;
}

// Unlock audio in the confirmation gesture. The lid animation cues playback.
function prepareRewardSound(path) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !path) return null;
  let context;
  try {
    context = new AudioContext();
  } catch {
    return null;
  }
  const controller = new AbortController();
  const { signal } = controller;
  let triggered = false;
  let source = null;
  let bgmPlayer = null;
  let bgmHandle = null;

  function stop() {
    if (signal.aborted) return;
    controller.abort();
    if (source) {
      source.onended = null;
      source.disconnect();
    }
    void context.close().catch(() => {});
    if (bgmHandle) {
      void bgmPlayer.restoreBgmAfterExternalAudio(bgmHandle, { resumeCurrentTrack: true })
        .catch(error => console.warn('[winter-box] BGM resume failed:', error));
    }
  }
  for (const event of ['pagehide', 'mallin:before-pjax-swap', 'mallin:app-backgrounded']) {
    window.addEventListener(event, stop, { signal });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  }, { signal });

  const version = encodeURIComponent(String(window.__SITE_VERSION__ || 'dev').trim());
  const ready = Promise.all([
    context.resume(),
    fetch(path, { signal }).then(response => response.arrayBuffer())
      .then(bytes => context.decodeAudioData(bytes)),
    import(`./bgm-player.js?v=${version}`).catch(error => {
      console.warn('[winter-box] BGM module unavailable:', error);
      return null;
    }),
  ]).catch(stop);

  async function play() {
    if (triggered || signal.aborted) return;
    triggered = true;
    const prepared = await ready;
    if (!prepared || signal.aborted || !isBgmPlaybackForeground()) return stop();
    const [, buffer, player] = prepared;
    bgmPlayer = player;
    try {
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = stop;
      if (bgmPlayer) {
        const { isPlaying, isStarting } = bgmPlayer.getBgmPlaybackState();
        if (isPlaying || isStarting) bgmHandle = bgmPlayer.pauseBgmForExternalAudio('winter-box-reward');
        window.addEventListener(bgmPlayer.PERSONAL_BGM_PLAY_EVENT, stop, { signal });
      }
      source.start();
    } catch {
      stop();
    }
  }
  return { play, stop };
}

const purchaseErrors = {
  NOT_ENOUGH_PICKLES: '피클이 부족해. 상자를 열려면 1,000피클이 필요해.',
  ALL_COLLECTED: '겨울 스킨을 모두 모았어!',
  MFA_REQUIRED: '2차 인증을 마친 뒤 다시 열어줘.',
  AUTH_REQUIRED: '로그인한 다음 다시 열어줘.',
  PROFILE_NOT_FOUND: '보유 피클을 확인하지 못했어. 잠시 후 다시 열어줘.',
  REQUEST_ID_REQUIRED: '구매 정보를 확인하지 못했어. 다시 시도해줘.',
};

export function renderWinterBox(root, item, storeHref, connect = null) {
  const demo = !connect;
  const draw = demo ? createWinterDraw(item, loadDraws()) : null;
  const rewards = item.previewImages;
  const total = rewards.length;
  const price = pickles(item.price);
  let accountState = { status: 'checking' };
  const pendingRequests = new Map();
  root.innerHTML = `
    <article class="winter-box">
      <a class="winter-box__back" href="${storeHref}">← 상점으로</a>
      <div class="winter-box__product">
        <div class="winter-box__scene" aria-hidden="true">
          <img src="${rewards[0].imagePath}" alt="" loading="eager" />
          <img class="winter-box__gift" src="${item.thumbImagePath}" alt="" loading="eager" />
          <img src="${rewards[1].imagePath}" alt="" loading="eager" />
        </div>
        <div class="winter-box__info">
          <div class="winter-box__tag">겨울 스킨 · 총 ${total}종</div>
          <h1>${item.name}</h1>
          <p>${item.detailDescription}</p>
          <div class="winter-box__wallet">
            <span>${demo ? '체험용 피클' : '내 보유 피클'}</span>
            <strong data-balance aria-live="polite"></strong>
          </div>
          <button type="button" class="winter-box__action" data-open data-keep-disabled aria-haspopup="dialog"></button>
          <small>${demo ? '실제 피클은 차감되지 않아.' : '스킨은 인벤토리에서 해당 캐릭터를 장착한 뒤 입을 수 있어.'}</small>
        </div>
      </div>
      <section class="winter-box__collection">
        <div class="winter-box__heading">
          <h2>겨울 스킨 미리보기</h2>
          <span aria-live="polite" data-count></span>
        </div>
        <p data-odds></p>
        <div class="winter-box__grid">
          ${rewards.map(skin => `
            <button type="button" class="winter-box__skin" data-code="${skin.code}" aria-haspopup="dialog">
              <span class="winter-box__portrait">
                <img src="${skin.imagePath}" alt="" loading="eager" />
                <span class="winter-box__owned" hidden>✓ 획득</span>
              </span>
              <strong>${skin.character}</strong>
            </button>`).join('')}
        </div>
      </section>
      <div class="winter-box__records" hidden>
        <details>
          <summary>체험 내역</summary>
          <ol></ol>
        </details>
        <button type="button" data-reset>체험 초기화</button>
      </div>
      <dialog class="winter-box__dialog" aria-labelledby="winterBoxTitle" aria-describedby="winterBoxMessage">
        <div class="winter-box__tag"></div>
        <img class="winter-box__confirm-gift" src="${item.thumbImagePath}" alt="" />
        <div class="winter-box__stage" aria-hidden="true">
          <div class="winter-box__parcel">
            <div class="winter-box__light"></div>
            <img class="winter-box__base" src="${item.thumbImagePath}" alt="" />
            <img class="winter-box__lid" src="${item.thumbImagePath}" alt="" />
          </div>
          <img class="winter-box__reward" alt="" loading="eager" />
          <div class="winter-box__sparkles">
            ${Array.from({ length: 12 }, (_, i) =>
              `<span style="--angle:${i * 30 + 15}deg">${['✦', '❄︎', '★'][i % 3]}</span>`,
            ).join('')}
          </div>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 id="winterBoxTitle" tabindex="-1"></h2>
          <p id="winterBoxMessage"></p>
        </div>
        <div class="winter-box__choices">
          <button type="button" class="winter-box__action" data-no>아니요</button>
          <button type="button" class="winter-box__action" data-yes>예</button>
        </div>
        <button type="button" class="winter-box__action" data-close>확인</button>
      </dialog>
    </article>`;

  const find = selector => root.querySelector(selector);
  const open = find('[data-open]');
  const dialog = find('dialog');
  const cards = root.querySelectorAll('[data-code]');
  const records = find('.winter-box__records');

  function getPending(userId) {
    try {
      return sessionStorage.getItem(`store:winter-box:pending:${userId}`) || pendingRequests.get(userId);
    } catch {
      return pendingRequests.get(userId);
    }
  }

  function setPending(userId, requestId) {
    if (requestId) pendingRequests.set(userId, requestId);
    else pendingRequests.delete(userId);
    try {
      const key = `store:winter-box:pending:${userId}`;
      if (requestId) sessionStorage.setItem(key, requestId);
      else sessionStorage.removeItem(key);
    } catch {
      // Recover a lost response within the current page when storage is blocked.
    }
  }

  function refresh() {
    const { status, user } = accountState;
    const codes = draw?.codes ?? accountState.codes ?? [];
    const balance = draw?.balance ?? accountState.balance;
    const hasBalance = demo || status === 'ready';
    const pending = user?.id && getPending(user.id);
    const left = total - codes.length;
    find('[data-balance]').textContent = hasBalance
      ? pickles(balance)
      : { checking: '확인 중', anonymous: '로그인 필요', unavailable: '확인 지연' }[status];
    find('[data-count]').textContent = hasBalance ? `${codes.length} / ${total} 획득` : '';
    const odds = left ? (1 / left).toLocaleString('ko-KR', { style: 'percent', maximumFractionDigits: 2 }) : '';
    find('[data-odds]').textContent = left > 1
      ? `남은 ${left}종의 당첨 확률은 각각 ${10000 % left ? '약 ' : ''}${odds}야.`
      : left ? '다음 상자에서 마지막 한 벌이 나와!' : '겨울 스킨을 모두 모았어!';
    if (hasBalance) {
      open.disabled = !pending && (!left || balance < item.price);
      if (pending) open.textContent = '구매 결과 다시 확인';
      else if (!left) open.textContent = '모두 모았어!';
      else if (balance < item.price) open.textContent = '피클이 부족해';
      else open.textContent = `${price}로 상자 열기`;
    } else {
      open.disabled = status === 'checking';
      open.textContent = {
        checking: '확인 중',
        anonymous: '로그인 후 열기',
        unavailable: '피클 다시 확인',
      }[status];
    }
    for (const card of cards) {
      card.querySelector('.winter-box__owned').hidden = !codes.includes(card.dataset.code);
    }
    records.hidden = !demo || !codes.length;
    if (!demo) return;
    records.querySelector('ol').innerHTML = codes.slice().reverse().map(code => `
      <li><span>${rewards.find(skin => skin.code === code).label}</span><strong>−${price}</strong></li>
    `).join('');
  }

  function save() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draw.codes));
    } catch {
      // Storage may be disabled. Keep the current page usable in memory.
    }
  }

  const rewardImage = find('.winter-box__reward');
  const stage = find('.winter-box__stage');
  let sound = null;
  let confirmingUserId = null;
  let pageScroll = null;
  find('.winter-box__lid').addEventListener('animationstart', event => {
    if (event.animationName === 'winter-pop' && dialog.dataset.view === 'opening') {
      void sound?.play();
    }
  });
  function lockPageScroll(trigger) {
    if (!pageScroll) {
      pageScroll = { x: window.scrollX, y: window.scrollY, trigger };
      document.documentElement.classList.add('winter-box-modal-open');
      window.addEventListener('mallin:before-pjax-swap', closeForNavigation);
      window.addEventListener('pagehide', closeForNavigation);
    } else {
      pageScroll.trigger = trigger;
    }
  }

  function unlockPageScroll({ restoreFocus = true } = {}) {
    if (!pageScroll) return;
    const { x, y, trigger } = pageScroll;
    pageScroll = null;
    window.removeEventListener('mallin:before-pjax-swap', closeForNavigation);
    window.removeEventListener('pagehide', closeForNavigation);
    document.documentElement.classList.remove('winter-box-modal-open');
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
  }

  function closeForNavigation() {
    if (dialog.open) dialog.close();
    unlockPageScroll({ restoreFocus: false });
  }

  function show(view, tag, title, message, trigger) {
    dialog.dataset.view = view;
    dialog.querySelector('.winter-box__tag').textContent = tag;
    const heading = find('#winterBoxTitle');
    heading.textContent = title;
    find('#winterBoxMessage').textContent = message;
    if (!dialog.open) {
      // Lock the root before WebKit transfers focus, keeping the body in its scroll container.
      lockPageScroll(trigger);
      dialog.showModal();
    }
    if (view === 'opening' || view === 'processing') dialog.focus({ preventScroll: true });
    else if (view === 'confirm') heading.focus({ preventScroll: true });
    else find('[data-close]').focus({ preventScroll: true });
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) unlockPageScroll();
  });
  dialog.addEventListener('touchmove', event => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    // WebKit may send touches on the backdrop to the dialog itself.
    if (dialog.scrollHeight <= dialog.clientHeight || touch.clientX < left ||
        touch.clientX > right || touch.clientY < top || touch.clientY > bottom) {
      event.preventDefault();
    }
  }, { passive: false });
  find('[data-no]').addEventListener('click', () => dialog.close());
  find('[data-close]').addEventListener('click', () => dialog.close());
  cards.forEach((card, index) => {
    card.addEventListener('click', () => {
      const skin = rewards[index];
      rewardImage.src = skin.imagePath;
      show('preview', '착용 미리보기', skin.label, `${skin.character} 전용 스킨이야.`, card);
    });
  });
  open.addEventListener('click', () => {
    if (dialog.open || open.disabled) return;
    if (accountState.status === 'anonymous') {
      const loginUrl = new URL(accountState.account.loginHref(), window.location.href);
      loginUrl.searchParams.set('redirect', window.location.pathname + window.location.search);
      window.location.href = loginUrl.href;
      return;
    }
    if (accountState.status === 'unavailable') {
      void binding?.refresh();
      return;
    }
    confirmingUserId = accountState.user?.id;
    show('confirm', item.name, '정말 구매할까요?',
      !demo && getPending(confirmingUserId)
        ? '이전에 요청한 구매 결과를 확인해요.'
        : `${demo ? '체험용 ' : ''}${price}로 겨울 스킨 한 벌을 뽑아요.`, open);
  });
  dialog.addEventListener('cancel', event => {
    if (dialog.dataset.view === 'processing') event.preventDefault();
    // Once confirmed, Escape skips the animation and keeps the result visible.
    if (dialog.dataset.view !== 'opening') return;
    event.preventDefault();
    stage.getAnimations({ subtree: true }).forEach(animation => animation.finish());
  });
  find('[data-yes]').addEventListener('click', async () => {
    if (!dialog.open || dialog.dataset.view !== 'confirm') return;
    const snapshot = accountState;
    if (!demo && (snapshot.status !== 'ready' || snapshot.user.id !== confirmingUserId)) {
      dialog.close();
      return;
    }
    sound?.stop();
    sound = prepareRewardSound(item.rewardSoundPath);
    let skin;
    if (demo) {
      skin = draw.draw();
      if (!skin) {
        sound?.stop();
        dialog.close();
        return;
      }
      save();
    } else {
      show('processing', item.name, '상자를 준비하고 있어', '');
      const userId = snapshot.user.id;
      const timeout = AbortSignal.timeout(15000);
      try {
        const user = await snapshot.account.getCurrentUser();
        if (!root.isConnected || user?.id !== userId || accountState.status !== 'ready' ||
            accountState.user.id !== userId) {
          sound?.stop();
          dialog.close();
          return;
        }
        const requestId = getPending(userId) || crypto.randomUUID();
        setPending(userId, requestId);
        const { data, error } = await snapshot.account.supabase.rpc('purchase_winter_box', {
          p_request_id: requestId,
        }).abortSignal(timeout).single();
        if (error) throw error;
        skin = rewards.find(reward => reward.code === data?.reward_code);
        if (!skin || !Number.isSafeInteger(data.balance) || !Array.isArray(data.owned_codes)) {
          throw new Error('INVALID_PURCHASE_RESULT');
        }
        if (!root.isConnected || accountState.user?.id !== userId) {
          sound?.stop();
          dialog.close();
          return;
        }
        setPending(userId, null);
        accountState = { ...snapshot, balance: data.balance, codes: data.owned_codes };
      } catch (error) {
        sound?.stop();
        const message = Object.hasOwn(purchaseErrors, error?.message) ? purchaseErrors[error.message] : null;
        if (message) setPending(userId, null);
        if (dialog.isConnected && dialog.open) {
          show('error', item.name, '구매 결과를 확인해줘', message ||
            '응답을 받지 못했어. 상점에서 구매 결과를 다시 확인할 수 있어.');
          void binding?.refresh();
        }
        return;
      }
    }
    rewardImage.src = skin.imagePath;
    show('opening', item.name, '어떤 스킨이 나올까?', '두근두근');
    const animations = stage.getAnimations({ subtree: true });
    await Promise.allSettled(animations.map(animation => animation.finished));
    refresh();
    if (dialog.open && dialog.isConnected && dialog.dataset.view === 'opening') {
      // Reduced motion or skipping the reveal goes straight to the prize.
      void sound?.play();
      const balance = draw?.balance ?? accountState.balance;
      show('won', '새 겨울 스킨을 뽑았어!', skin.label, `−${price}  ·  ${demo ? '체험 잔액' : '남은 피클'} ${pickles(balance)}`);
      if (!demo) window.dispatchEvent(new Event('pickle-balance-changed'));
    }
  });
  find('[data-reset]').addEventListener('click', () => {
    sound?.stop();
    draw.reset();
    save();
    refresh();
    open.focus();
  });
  const binding = connect?.(state => {
    accountState = state;
    if (confirmingUserId && (state.status === 'anonymous' ||
        (state.status === 'ready' && state.user.id !== confirmingUserId))) {
      sound?.stop();
      dialog.close();
    }
    refresh();
  });
  refresh();
}
