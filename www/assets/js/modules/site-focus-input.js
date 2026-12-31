function trackSiteFocusInput() {
  const root = document.documentElement;
  const storageKey = 'mallin-site-focus-input';
  const navigationKeys = new Set([
    'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ', 'Escape',
  ]);

  // Wait for keyboard input before showing a ring on automatically focused buttons.
  root.dataset.siteFocusInput = 'pointer';

  // Preserve the tab's last interaction when a link loads a new document.
  try {
    if (sessionStorage.getItem(storageKey) === 'keyboard') root.dataset.siteFocusInput = 'keyboard';
  } catch {
    // Storage may be unavailable. Focus still follows input in this document.
  }

  function setFocusInput(input) {
    if (root.dataset.siteFocusInput === input) return;
    root.dataset.siteFocusInput = input;
    try {
      sessionStorage.setItem(storageKey, input);
    } catch {
      // The current document already has the correct input type.
    }
  }

  // WebKit can carry :focus-visible to a dialog's initial focus after a tap.
  document.addEventListener('pointerdown', () => setFocusInput('pointer'), {
    capture: true,
    passive: true,
  });
  document.addEventListener('keydown', (event) => {
    if (!event.altKey && !event.ctrlKey && !event.metaKey && navigationKeys.has(event.key)) {
      setFocusInput('keyboard');
    }
  }, { capture: true });
}

if (!document.body?.matches('[data-page^="calendar-"], [data-app-mode="calendar"]')) {
  trackSiteFocusInput();
}
