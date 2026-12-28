/**
 * What moved on its own: the browser's layout-shift entries, each with the elements that moved and what changed size
 * just before. `watchShifts` runs in the page before anything else (page.addInitScript), so it uses nothing from this
 * module; read `window.__shifts` when the page has come to rest. scripts/layout-shift.ts and e2e use it.
 */
export interface Shift {
  /** ms since the page was asked for. */
  at: number;
  /** The share of the screen that moved times how far (the browser's layout shift score). */
  value: number;
  /** The page had drawn its words and had no skeleton in view any more: this moved under a finger. */
  ready: boolean;
  moved: Array<{ what: string; by: string }>;
  /** What grew, shrank, came or went in the 100 ms before. */
  resized: string[];
}

declare global {
  interface Window {
    __shifts: Shift[];
  }
}

export function watchShifts() {
  window.__shifts = [];
  const nameOf = (node: Node | null) => {
    if (!node) return "(gone)";
    const el = node instanceof Element ? node : node.parentElement;
    const words = (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 50);
    return `<${el?.tagName.toLowerCase()}${el === node ? "" : " text"}> "${words}" .${(el?.getAttribute("class") ?? "").slice(0, 70)}`;
  };
  let readyAt = Number.POSITIVE_INFINITY;
  const look = () => {
    const skeleton = Array.from(document.querySelectorAll(".sg-skeleton")).some((el) => {
      const box = el.getBoundingClientRect();
      return box.top < innerHeight && box.bottom > 0 && box.width > 0;
    });
    if (document.querySelector("h1") && !skeleton) readyAt = Math.min(readyAt, performance.now());
    else readyAt = Number.POSITIVE_INFINITY;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);

  // What changed, to say why something moved: nodes that came or went, and sizes.
  const recent: Array<{ at: number; what: string }> = [];
  const note = (what: string) => {
    recent.push({ at: performance.now(), what });
    if (recent.length > 400) recent.splice(0, 200);
  };
  const start = () => {
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes))
          if (node instanceof HTMLElement && node.offsetHeight > 0) note(`+${node.offsetHeight}px ${nameOf(node)}`);
        for (const node of Array.from(record.removedNodes)) if (node instanceof HTMLElement) note(`- ${nameOf(node)}`);
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start();
  else addEventListener("DOMContentLoaded", start);

  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as Array<
      PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources: Array<{ node: Node | null; previousRect: DOMRect; currentRect: DOMRect }>;
      }
    >) {
      if (entry.hadRecentInput) continue;
      window.__shifts.push({
        at: Math.round(entry.startTime),
        value: entry.value,
        ready: entry.startTime > readyAt + 50,
        moved: entry.sources.map(({ node, previousRect: from, currentRect: to }) => ({
          what: nameOf(node),
          by: `${Math.round(to.x - from.x)},${Math.round(to.y - from.y)} px (${Math.round(from.width)}×${Math.round(from.height)} to ${Math.round(to.width)}×${Math.round(to.height)} at y ${Math.round(from.y)})`,
        })),
        resized: recent
          .filter(({ at }) => at > entry.startTime - 150 && at <= entry.startTime + 20)
          .map(({ what }) => what),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
}
