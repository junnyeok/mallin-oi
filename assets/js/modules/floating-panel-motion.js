const activeMotions = new WeakMap();
const CLOSING_CLASS = 'floating-panel--closing';
const openFrame = { transform: 'translateY(0)', opacity: 1 };

// Keep the real hidden/expanded state in sync immediately. Only the closing
// animation is allowed to paint a hidden panel, and its controls stay inert.
export function setFloatingPanelExpanded(panel, button, expanded, {
  offsetY = 42,
  animateOpening = true,
  openDuration = 220,
  openEasing = 'cubic-bezier(.2,.75,.25,1)',
} = {}) {
  if (!panel) return;
  button?.setAttribute('aria-expanded', String(expanded));
  if (panel.hidden === !expanded) return;

  const view = panel.ownerDocument?.defaultView;
  const canAnimate = (!expanded || animateOpening) && typeof panel.animate === 'function' && view &&
    !view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const previous = activeMotions.get(panel);
  const closedFrame = { transform: `translateY(${offsetY}px)`, opacity: 0 };
  let from = expanded ? closedFrame : openFrame;
  if (canAnimate && (previous || !expanded)) {
    const style = view.getComputedStyle(panel);
    from = { transform: style.transform, opacity: style.opacity };
  }
  previous?.();

  panel.inert = !expanded;
  if (canAnimate && !expanded) panel.classList.add(CLOSING_CLASS);
  panel.hidden = !expanded;
  if (!canAnimate || !panel.getClientRects().length) {
    panel.classList?.remove(CLOSING_CLASS);
    return;
  }

  const duration = expanded ? openDuration : 200;
  const animation = panel.animate([from, expanded ? openFrame : closedFrame], {
    duration,
    easing: expanded ? openEasing : 'ease-in',
    fill: 'both',
  });
  const cleanup = () => {
    if (activeMotions.get(panel) !== cleanup) return;
    activeMotions.delete(panel);
    view.clearTimeout(timer);
    panel.classList.remove(CLOSING_CLASS);
    animation.cancel();
  };
  // A removed/hidden page may not finish painting its WAAPI animation.
  const timer = view.setTimeout(cleanup, duration + 80);
  activeMotions.set(panel, cleanup);
  animation.finished.then(cleanup, cleanup);
}
