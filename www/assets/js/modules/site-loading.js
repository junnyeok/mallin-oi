const IMAGE_WAIT_MS = 10_000;

export function showSiteLoadingScreen(href) {
  const screen = document.createElement('div');
  screen.className = 'site-loading-screen';
  screen.setAttribute('role', 'status');
  screen.setAttribute('aria-live', 'polite');

  const mascot = document.createElement('img');
  mascot.alt = '';
  mascot.src = new URL('../../../images/android-chrome-192x192.png', import.meta.url).href;
  mascot.width = 52;
  mascot.height = 52;

  const retry = document.createElement('a');
  retry.className = 'site-loading-retry';
  retry.textContent = '다시 불러오기';
  retry.href = href;
  retry.setAttribute('data-no-pjax', '');

  screen.append('불러오는 중이야', mascot, retry);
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
