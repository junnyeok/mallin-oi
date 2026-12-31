const IMAGE_WAIT_MS = 10_000;
const COVER_SELECTOR = '.site-loading-screen';
const UPDATED_STICKER_VERSION = '20261230-15';
const UPDATED_STICKERS = new Set(['activity', 'check-id-broccoli', 'social-broccoli', 'friends']);

// While a transition is pending the current document still belongs to the
// previous page. Resolve the message and sticker from the destination together.
function loadingScene(href) {
  const url = new URL(href, window.location.href);
  const page = url.pathname.split('/').pop().replace(/\.html$/i, '') || 'index';
  switch (page) {
    case 'index':
      return ['말린오이닷컴에 온 걸 환영해', 'welcome'];
    case 'career':
    case 'event':
    case 'study':
    case 'work':
    case 'posts-all':
      return url.searchParams.get('q')?.trim()
        ? ['오이가 돋보기로 글을 찾고 있어', 'search-cucumber']
        : ['오이가 게시물들을 모아오고 있어', 'posts-cucumber-collecting'];
    case 'post':
      return ['오이가 게시물을 살짝 펼치고 있어', 'post'];
    case 'write':
      return Number(url.searchParams.get('edit')) > 0
        ? ['아보카도가 빨간 펜을 꺼냈어', 'edit']
        : ['아보카도가 펜을 쥐고 있어', 'write'];
    case 'community-members':
      return url.searchParams.get('view') === 'today'
        ? ['파프리카걸이 오늘 온 친구들을 세고 있어', 'visitors']
        : ['파프리카걸이 친구들을 부르고 있어', 'members'];
    case 'post-reaction-members':
      return ['파프리카걸이 친구들의 마음을 모으고 있어', 'reactions'];
    case 'profile':
      return ['오이소녀가 배경을 칠하고 테두리를 달고 있어', 'decorate-cucumbergirl'];
    case 'profile-setting':
      return ['방울토마토리토가 신분증을 만들고 있어', 'profile'];
    case 'saved-articles':
      return ['가지소년이 저장한 글을 찾아주고 있어', 'saved'];
    case 'profile-history':
      return ['브로콜리 알바생이 영수증을 확인하고 있어', 'activity'];
    case 'store':
      return ['오이소녀와 함께 쇼핑하러 가는 중이야', 'shop'];
    case 'store-item':
      return ['오이소녀가 선물 상자를 열어보고 있어', 'gift'];
    case 'inventory':
      return ['구운계란 형님이 가방에서 아이템을 꺼내고 있어', 'inventory'];
    case 'mallin-plus':
      return ['오이소년이 말오닷플러스를 즐기는 중이야', 'plus'];
    case 'suggestion':
      return ['테토당근이 화를 내는 중이야', 'suggestion-teto-carrot-protest'];
    case 'qna':
      return ['알감자 교수님이 강의하는 중이야', 'qna'];
    case 'chat':
      return ['말오닷 캐릭터들이 수다를 떠는 중이야', 'chat-paprika-conversation'];
    case 'notifications':
      return ['오이가 새 소식을 방울방울 모으고 있어', 'notifications'];
    case 'mypage':
      return ['방울토마토리토가 내 서랍을 열고 있어', 'mypage'];
    case 'login':
      return ['테토당근이 대문을 활짝 열어주고 있어', 'login-carrot'];
    case 'signup':
      return ['파프리카걸이 꽃목걸이를 들고 마중 나왔어', 'signup'];
    case 'find-password':
      return ['가지소년이 가방에서 열쇠를 찾았어', 'find-password'];
    case 'reset-password':
      return ['아보카도가 새 열쇠를 준비했어', 'reset-password'];
    case 'prev-mypage':
      return ['브로콜리 알바생이 회원증을 살펴보고 있어', 'check-id-broccoli'];
    case 'mfa':
      return ['구운계란 형님이 입구를 든든히 지키고 있어', 'mfa-grilled-egg'];
    case 'verify':
      return ['오이소년이 우체통에서 인증 편지를 꺼내고 있어', 'verify-cucumberboy'];
    case 'social-callback':
      return ['브로콜리 알바생이 로그인 퍼즐을 맞추고 있어', 'social-broccoli'];
    case 'privacy':
      return ['구운계란 형님이 소중한 정보를 금고에 넣고 있어', 'privacy-grilled-egg'];
    case 'community-guidelines':
      return ['알감자 교수님이 말오닷 약속을 짚어주고 있어', 'guidelines'];
    default:
      return ['말오닷 친구들이 마중 나왔어', 'friends'];
  }
}

export function bindSiteLoadingSurface() {
  const body = document.body;
  if (!body) return;

  function drivesLoadingSurface(node) {
    return node instanceof Element &&
      (node.matches(COVER_SELECTOR) || node.querySelector(COVER_SELECTOR));
  }

  function sync() {
    const covers = document.querySelectorAll(COVER_SELECTOR);
    const visible = [...covers].some(cover =>
      cover.getClientRects().length > 0 && getComputedStyle(cover).visibility === 'visible');
    document.documentElement.classList.toggle('is-site-loading', visible);
  }

  const observer = new MutationObserver((changes) => {
    if (changes.some(change => change.type === 'attributes'
      ? drivesLoadingSurface(change.target)
      : [...change.addedNodes, ...change.removedNodes].some(drivesLoadingSurface))) sync();
  });
  observer.observe(body, { subtree: true, childList: true, attributeFilter: ['hidden'] });
  sync();
}

export function showSiteLoadingScreen(href) {
  const [message, sticker] = loadingScene(href);
  const screen = document.createElement('div');
  screen.className = 'site-loading-screen';
  screen.setAttribute('role', 'status');
  screen.setAttribute('aria-live', 'polite');

  const mascot = document.createElement('img');
  mascot.alt = '';
  mascot.fetchPriority = 'high';
  const artwork = new URL(`../../../images/loading/${sticker}.webp`, import.meta.url);
  if (UPDATED_STICKERS.has(sticker)) artwork.searchParams.set('v', UPDATED_STICKER_VERSION);
  mascot.src = artwork.href;
  mascot.width = 64;
  mascot.height = 64;

  const retry = document.createElement('a');
  retry.className = 'site-loading-retry';
  retry.textContent = '다시 불러오기';
  retry.href = href;
  retry.setAttribute('data-no-pjax', '');

  screen.append(message, mascot, retry);
  document.body.append(screen);
  return screen;
}

export async function waitForSiteImages(main) {
  if (!main?.isConnected) return;
  const images = Array.from(main.querySelectorAll('img[src]')).filter((image) => {
    if (image.closest('.site-loading-screen')) return false;
    const rect = image.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight &&
      rect.right > 0 && rect.left < window.innerWidth &&
      image.getClientRects().length !== 0;
  });
  if (!images.length) return;

  let deadline;
  try {
    await Promise.race([
      Promise.allSettled(images.map(async (image) => {
        if (!image.complete) image.loading = 'eager';
        await image.decode();
      })),
      new Promise((resolve) => { deadline = window.setTimeout(resolve, IMAGE_WAIT_MS); }),
    ]);
  } finally {
    window.clearTimeout(deadline);
  }
}
