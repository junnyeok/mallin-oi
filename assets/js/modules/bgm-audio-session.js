export function configureBgmPlaybackSession(windowRef = window) {
  try {
    const session = windowRef?.navigator?.audioSession;
    if (!session) return false;

    // The WebKit audio session belongs to the document, so it may still be ambient
    // after a profile has played its representative BGM automatically.
    if (session.type !== 'playback') session.type = 'playback';
    return true;
  } catch {
    // Audio Session API support is optional; keep normal media playback available.
    return false;
  }
}

export function isBgmPlaybackForeground(windowRef = window, documentRef = document) {
  return documentRef.visibilityState !== 'hidden' &&
    windowRef.__MALLINOI_SITE_BACKGROUND__ !== true;
}
