import { useEffect, useState } from "react";

/**
 * Whether an element matching `selector` is on screen, any part of it (the build page's action bar steps aside while
 * the card's own outcome picker is in view). The element may come later (a lazy card) or be replaced: the page is
 * watched for it, at most once a frame. False while `enabled` is false or nothing matches.
 */
export function useSelectorInView(selector: string, enabled = true): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") {
      setInView(false);
      return;
    }
    let watched: Element | null = null;
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setInView(last.isIntersecting);
    });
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
  }, [selector, enabled]);
  return enabled && inView;
}
