import { useEffect, useState } from "react";

/**
 * What the phone's bars cover of the viewport, in IntersectionObserver's rootMargin words: the sticky top bar above,
 * and below the tab bar with the action tray that stands on it (measured the way the tray is sized, so it counts
 * while the tray is away).
 */
function barsMargin(): string {
  const top = document.querySelector("[data-sticky-bar]")?.getBoundingClientRect().bottom ?? 0;
  const tabs = document.querySelector(".sg-tabbar")?.getBoundingClientRect();
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;height:calc(var(--sg-actionbar-height) + 0.5rem)";
  document.body.append(probe);
  const tray = probe.getBoundingClientRect().height;
  probe.remove();
  const bottom = (tabs ? window.innerHeight - tabs.top : 0) + tray;
  return `-${Math.max(0, Math.round(top))}px 0px -${Math.round(bottom)}px 0px`;
}

/**
 * Whether an element matching `selector` is on screen, any part of it (the build page's action bar steps aside while
 * the card's own outcome picker is in view). The element may come later (a lazy card) or be replaced: the page is
 * watched for it, at most once a frame. False while `enabled` is false or nothing matches.
 *
 * With `clear`, only while it is whole between the phone's bars (not under the top bar, the tab bar or the tray), so
 * what steps aside for it never leaves it out of reach.
 */
export function useSelectorInView(selector: string, enabled = true, clear = false): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") {
      setInView(false);
      return;
    }
    let watched: Element | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setInView(clear ? last.intersectionRatio >= 0.99 : last.isIntersecting);
      },
      clear ? { rootMargin: barsMargin(), threshold: [0, 0.5, 0.99, 1] } : undefined,
    );
    const attach = () => {
      const found = document.querySelector(selector);
      if (found === watched) return;
      if (watched) io.unobserve(watched);
      watched = found;
      if (found) io.observe(found);
      else setInView(false);
    };
    attach();
    let frame = 0;
    const mutations = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        attach();
      });
    });
    mutations.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      io.disconnect();
    };
  }, [selector, enabled, clear]);
  return enabled && inView;
}
