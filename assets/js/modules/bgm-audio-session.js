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

// Discard the document's system media session after its audio and video sources
// have been released. The next explicit in-app play configures audio again.
export function releaseSiteMediaSession(windowRef = window) {
  const media = windowRef?.navigator?.mediaSession;
  if (media) {
    try { media.metadata = null; } catch {}
    try { media.setPositionState?.(); } catch {}
    try { media.playbackState = 'none'; } catch {}
    for (const action of ['play', 'pause', 'stop', 'seekbackward', 'seekforward',
      'seekto', 'previoustrack', 'nexttrack', 'skipad']) {
      try { media.setActionHandler?.(action, null); } catch {}
    }
  }
  try {
    const session = windowRef?.navigator?.audioSession;
    if (session && session.type !== 'auto') session.type = 'auto';
  } catch {}
}
