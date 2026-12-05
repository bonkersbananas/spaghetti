/**
 * What part of the page people can actually see, as CSS variables on <html>:
 *
 *   --sg-keyboard-inset   how much of the bottom the on-screen keyboard covers
 *   --sg-visible-height   the height that is left above it
 *
 * iOS Safari doesn't shrink the layout (or 100dvh) when the keyboard comes
 * up; it only shrinks the visual viewport. Bottom sheets sit on
 * --sg-keyboard-inset and cap their height at --sg-visible-height, so their
 * main button stays above the keyboard. Android Chrome resizes the layout
 * itself (interactive-widget=resizes-content in index.html), and the inset
 * stays 0 there.
 */
export function trackVisibleViewport() {
  const stopNudging = nudgeLayoutOnResume();
  const stopShrinkNudge = nudgeLayoutAfterShrink();
  const viewport = window.visualViewport;
  if (!viewport)
    return () => {
      stopNudging();
      stopShrinkNudge();
    };
  let stopRotation = () => {};
  const root = document.documentElement;
  let frame = 0;
  const update = () => {
    frame = 0;
    // Pinch zoom also shrinks the visual viewport: only a keyboard-sized gap at scale 1 counts.
    const zoomed = viewport.scale > 1.01;
    const inset = zoomed ? 0 : Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
    root.style.setProperty("--sg-keyboard-inset", `${inset}px`);
    root.style.setProperty("--sg-visible-height", `${Math.round(zoomed ? window.innerHeight : viewport.height)}px`);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  update();
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  stopRotation = settleAfterRotation(update);
  return () => {
    stopNudging();
    stopShrinkNudge();
    stopRotation();
    cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
  };
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/** How much shorter the document must get, in px, for the fixed layout to be checked again. */
export const SHRINK_NUDGE_PX = 200;
/** How long the page must have stood still, in ms, before the nudge (a scroll in motion would stop at it). */
const STILL_MS = 150;

/**
 * The Home Screen app can leave the fixed bars (tab bar, action bar) stuck mid-screen, both shifted up by the same
 * amount, after the document got much shorter while it was scrolled far down: the Workshop's spools switching from
 * Cards to List, a long section folding. WebKit clamps the scroll to the new end and doesn't recompute the fixed
 * layout. So when the document shrinks by SHRINK_NUDGE_PX or more while scrolled, scroll 1 px and back once the page
 * has stood still (never in the middle of a swipe or its momentum, which a scrollTo would stop). Standalone only.
 */
function nudgeLayoutAfterShrink() {
  if (!isStandalone() || typeof ResizeObserver === "undefined") return () => {};
  const root = document.documentElement;
  let height = root.scrollHeight;
  let lastMotion = 0;
  let touching = false;
  let wanted = false; // a nudge is due but a finger is down: touchend schedules it
  let timer = 0;
  let frame = 0;
  const settle = () => {
    window.clearTimeout(timer);
    timer = 0;
    if (touching) {
      wanted = true;
      return;
    }
    wanted = false;
    const wait = lastMotion + STILL_MS - performance.now();
    if (wait > 0) {
      timer = window.setTimeout(settle, wait);
      return;
    }
    const y = window.scrollY;
    // After a shrink the page is often at its new end, where a scroll down is clamped away: go up instead.
    const atEnd = y >= root.scrollHeight - window.innerHeight - 1;
    window.scrollTo(0, atEnd ? y - 1 : y + 1);
    frame = requestAnimationFrame(() => window.scrollTo(0, y));
  };
  const observer = new ResizeObserver(() => {
    const now = root.scrollHeight;
    const shrank = height - now;
    height = now;
    if (shrank < SHRINK_NUDGE_PX || window.scrollY <= 0) return;
    cancelAnimationFrame(frame);
    // Counts as motion: the clamp itself is a scroll, and layout may keep settling for a beat.
    lastMotion = performance.now();
    window.clearTimeout(timer);
    timer = window.setTimeout(settle, STILL_MS);
  });
  observer.observe(root);
  const onScroll = () => {
    lastMotion = performance.now();
  };
  const onTouchStart = () => {
    touching = true;
  };
  const onTouchEnd = () => {
    touching = false;
    lastMotion = performance.now();
    if (timer || wanted) {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, STILL_MS);
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });
  return () => {
    observer.disconnect();
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchEnd);
  };
}

/**
 * The Home Screen app, resumed from the background, can come back with a stale viewport: the fixed tab
 * bar sits below the screen's edge until something scrolls and WebKit recomputes the fixed layout. So
 * when the app becomes visible again (or is restored from the back/forward cache), in standalone mode
 * only, scroll by 1 px and back on the next frame, which is what that scroll did by hand. It never
 * moves a page that is scrolled, and it is invisible: the two scrolls happen between paints.
 */
function nudgeLayoutOnResume() {
  if (!isStandalone()) return () => {};
  let frame = 0;
  const nudge = () => {
    cancelAnimationFrame(frame);
    const y = window.scrollY;
    window.scrollTo(0, y + 1);
    frame = requestAnimationFrame(() => window.scrollTo(0, y));
  };
  const onVisible = () => document.visibilityState === "visible" && nudge();
  const onShow = (event: PageTransitionEvent) => event.persisted && nudge();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onShow);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("pageshow", onShow);
  };
}

/**
 * Turning the phone makes iOS fire resize events before window.innerHeight and the fixed layout have
 * settled: the fixed tab bar can stay at the old height (mid-screen after turning back upright) and the
 * keyboard inset can be worked out from a stale innerHeight. So whenever the window's orientation
 * changes (an orientationchange event, or a resize that flips wide/tall), scroll 1 px and back to make
 * WebKit recompute the fixed layout, and read the viewport again once the rotation has settled.
 */
function settleAfterRotation(update: () => void) {
  let frame = 0;
  const timers = new Set<number>();
  let landscape = window.innerWidth > window.innerHeight;
  // Where to put the page back: set by the first nudge of a frame, kept by any that follow in it.
  let restoreTo: number | null = null;
  const nudge = () => {
    cancelAnimationFrame(frame);
    restoreTo ??= window.scrollY;
    const y = restoreTo;
    window.scrollTo(0, y + 1);
    frame = requestAnimationFrame(() => {
      restoreTo = null;
      window.scrollTo(0, y);
      update();
    });
  };
  const onTurn = () => {
    nudge();
    for (const delay of [100, 400, 1000]) {
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        nudge();
      }, delay);
      timers.add(timer);
    }
  };
  const onResize = () => {
    const now = window.innerWidth > window.innerHeight;
    if (now === landscape) return;
    landscape = now;
    onTurn();
  };
  window.addEventListener("orientationchange", onTurn);
  window.addEventListener("resize", onResize);
  return () => {
    cancelAnimationFrame(frame);
    for (const timer of timers) clearTimeout(timer);
    window.removeEventListener("orientationchange", onTurn);
    window.removeEventListener("resize", onResize);
  };
}
