/**
 * What can't be read on a screen: every text that is cut by an ellipsis or a line clamp, by a parent that hides its
 * overflow, by the edge of the screen, or that runs over another text; every row that scrolls sideways; and two things
 * on one screen that look the same once cut. `cutTexts` runs inside the page (page.evaluate), so it uses nothing from
 * this module. scripts/design-measure.ts --cut opens the screens, on names as long as the real ones
 * (scripts/seed/long-names.ts), and adds up what this finds.
 *
 * It reads where each letter is drawn (Range.getClientRects), not the classes, so it also finds what nobody meant to
 * cut. Whether a cut is wrong is for a person to say: a name may be cut when the whole is a tap away, how a print
 * went may not.
 */
import type { Stray } from "./drawn-styles.ts";

export interface Cut extends Stray {
  /** The words that show. */
  shows: string;
  /** The words that don't. */
  hides: string;
  /** What a tap on it does: opens a link, presses a button, or nothing. */
  whole: string;
}

export function cutTexts(): Cut[] {
  const found: Cut[] = [];
  const SLACK = 1.5;
  const view = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: Number.POSITIVE_INFINITY };
  type Box = { left: number; top: number; right: number; bottom: number };
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element) => {
    const known = styles.get(el);
    if (known) return known;
    const style = getComputedStyle(el);
    styles.set(el, style);
    return style;
  };

  function componentsOf(el: Element): string {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    // biome-ignore lint/suspicious/noExplicitAny: React's own fiber, which has no public type
    let fiber = key ? (el as any)[key] : null;
    const chain: string[] = [];
    while (fiber && chain.length < 3) {
      const type = fiber.type;
      const name =
        typeof type === "function" ? type.displayName || type.name : type?.render?.displayName || type?.render?.name;
      if (
        name &&
        /^[A-Z]/.test(name) &&
        !/^(Primitive|Slot|Presence|Portal|Motion|Link|Match|Outlet|Lazy|Context|Catch|Safe|Dismissable|Focus|Popper|Dialog)/.test(
          name,
        ) &&
        chain[chain.length - 1] !== name
      )
        chain.push(name);
      fiber = fiber.return;
    }
    return chain.join(" < ") || "?";
  }

  const clean = (text: string) => text.replace(/\s+/g, " ").trim();
  function wholeOf(el: Element, full: string): string {
    const titled = el.closest("[title]")?.getAttribute("title") ?? "";
    const tip = titled && clean(titled).includes(clean(full).slice(0, 40)) ? " (title)" : "";
    const link = el.closest("a[href]");
    if (link)
      return `link ${new URL((link as HTMLAnchorElement).href).pathname.replace(/[0-9a-f-]{36}/g, ":id")}${tip}`;
    const button = el.closest("button, [role=button], [role=option], [role=menuitem], label, summary");
    if (button) return `${button.tagName.toLowerCase()}${tip}`;
    // A card whose link lies over it.
    const box = el.getBoundingClientRect();
    const at = document.elementsFromPoint(box.left + Math.min(box.width, 40) / 2, box.top + box.height / 2);
    const over = at.find((e) => e.closest("a[href], button"))?.closest("a[href], button");
    return over ? `${over.tagName === "A" ? "link over it" : "button over it"}${tip}` : `nothing${tip}`;
  }
  function report(kind: string, el: Element, value: string, words: { shows?: string; hides?: string; full: string }) {
    found.push({
      kind,
      value,
      component: componentsOf(el),
      text: clean(words.full).slice(0, 160),
      shows: clean(words.shows ?? "").slice(0, 120),
      hides: clean(words.hides ?? "").slice(0, 160),
      whole: wholeOf(el, words.full),
      classes: `${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").slice(0, 160)}`,
    });
  }

  const opaque = (color: string) => {
    const alpha = /[/,]\s*([\d.]+)\)$/.exec(color)?.[1];
    return color !== "transparent" && color !== "rgba(0, 0, 0, 0)" && (alpha === undefined || Number(alpha) > 0.6);
  };
  /** Read on a screen: drawn, not faded out, not only for screen readers, not under a sheet. */
  function readable(el: Element): boolean {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
      return false;
    for (let up: Element | null = el; up; up = up.parentElement) {
      const style = styleOf(up);
      if (Number(style.opacity) < 0.05 || up.hasAttribute("inert")) return false;
      if (style.clipPath !== "none" && style.position === "absolute") return false;
      const box = up.getBoundingClientRect();
      if (style.position === "absolute" && box.width <= 1.5 && box.height <= 1.5) return false;
    }
    return true;
  }
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [role="menu"], dialog[open]')).findLast((el) =>
    el.checkVisibility(),
  );

  interface Piece {
    el: Element;
    text: string;
    /** Where its lines are drawn, cut to what its ancestors let through. */
    lines: Box[];
  }
  const pieces: Piece[] = [];
  const cutNames: Array<{ el: Element; shows: string; full: string }> = [];

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  // The texts of one element that clips them are one text: "Bath tugboat" in a mark, then the rest.
  const byBlock = new Map<Element, { el: Element; nodes: Text[] }>();
  const loose: Array<{ el: Element; nodes: Text[] }> = [];
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const el = node.parentElement;
    if (!el || !node.data.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION|TITLE)$/.test(el.tagName)) continue;
    if (el.closest("svg, [data-sonner-toaster] [aria-hidden]")) continue;
    if (dialog && !dialog.contains(el) && !el.closest("[data-sonner-toaster]")) continue;
    if (!readable(el)) continue;
    const block = el.closest(".truncate, [class*=line-clamp], [style*=line-clamp]");
    if (block) {
      const known = byBlock.get(block);
      if (known) known.nodes.push(node);
      else {
        const text = { el: block, nodes: [node] };
        byBlock.set(block, text);
        loose.push(text);
      }
    } else loose.push({ el, nodes: [node] });
  }

  const range = document.createRange();
  for (const { el, nodes } of loose) {
    // What lets this text through: the clips of its ancestors, and which way each of them scrolls.
    const clip: Box = { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 };
    let scrollsX = false;
    let clipper: Element | null = null;
    let fixed = false;
    let absolute = false;
    for (let up: Element | null = el; up && up !== document.documentElement; up = up.parentElement) {
      const style = styleOf(up);
      const skipped = absolute && style.position === "static";
      if (!skipped && (style.overflowX !== "visible" || style.overflowY !== "visible") && up !== document.body) {
        const box = up.getBoundingClientRect();
        const autoX = /auto|scroll/.test(style.overflowX);
        const autoY = /auto|scroll/.test(style.overflowY);
        const inner = {
          left: box.left + up.clientLeft,
          top: box.top + up.clientTop,
          right: box.left + up.clientLeft + up.clientWidth,
          bottom: box.top + up.clientTop + up.clientHeight,
        };
        if (autoX) scrollsX = true;
        const before = { ...clip };
        if (!autoX && !scrollsX && style.overflowX !== "visible") {
          clip.left = Math.max(clip.left, inner.left);
          clip.right = Math.min(clip.right, inner.right);
        }
        if (autoY) {
          // What scrolls down is read by scrolling: nothing further up cuts it.
          if (before.right !== clip.right) clipper ??= up;
          break;
        }
        if (style.overflowY !== "visible") {
          clip.top = Math.max(clip.top, inner.top);
          clip.bottom = Math.min(clip.bottom, inner.bottom);
        }
        if (JSON.stringify(before) !== JSON.stringify(clip)) clipper ??= up;
      }
      if (style.position === "fixed") {
        fixed = true;
        break;
      }
      if (skipped) continue;
      absolute = style.position === "absolute";
    }

    // Letter by letter where the text goes over an edge, whole nodes where it doesn't.
    let shows = "";
    let hides = "";
    let offScreen = "";
    const lines: Box[] = [];
    const ellipsis = styleOf(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1;
    const inside = (rect: DOMRect) =>
      rect.right <= clip.right + SLACK &&
      rect.left >= clip.left - SLACK &&
      rect.top + rect.height * 0.35 >= clip.top &&
      rect.bottom - rect.height * 0.35 <= clip.bottom;
    for (const node of nodes) {
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
      if (!rects.length) continue;
      for (const r of rects) {
        const line = {
          left: Math.max(r.left, clip.left),
          top: Math.max(r.top, clip.top),
          right: Math.min(r.right, clip.right),
          bottom: Math.min(r.bottom, clip.bottom),
        };
        if (line.right - line.left > 2 && line.bottom - line.top > 4) lines.push(line);
      }
      if (rects.every(inside) && !ellipsis) shows += node.data;
      else
        for (let i = 0; i < node.data.length; i++) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          // A space goes with the letter before it.
          const cut = node.data[i]?.trim() ? !inside(rect) : !!hides;
          if (cut) hides += node.data[i];
          else shows += node.data[i];
        }
      if (!scrollsX && !hides) {
        const out = rects.find((r) => r.right > view.right + SLACK || r.left < view.left - SLACK);
        // What is parked beside the screen (a closed drawer) shows nothing of itself.
        if (out && out.left < view.right && out.right > view.left) offScreen = node.data;
      }
    }
    const full = clean(nodes.map((node) => node.data).join(""));
    // A name cut to what fits (ui/FittedName.tsx) hides nothing of its own: the whole of it is said beside it.
    const whole = clean(el.closest("[data-whole]")?.getAttribute("data-whole") ?? "");
    if (whole) {
      const [start = "", end = ""] = full.split("…").map(clean);
      report("cut in the middle", el, "", {
        shows: full,
        hides: whole.slice(start.length, whole.length - end.length),
        full: whole,
      });
      cutNames.push({ el, shows: full, full: whole });
    } else if (hides.trim() && shows.trim()) {
      const style = styleOf(el);
      const kind = style.webkitLineClamp !== "none" ? "line clamp" : ellipsis ? "ellipsis" : "cut by its parent";
      const by =
        clipper && clipper !== el
          ? ` by ${clipper.tagName.toLowerCase()}.${(clipper.getAttribute("class") ?? "").slice(0, 60)}`
          : "";
      const box = el.getBoundingClientRect();
      report(kind, el, `${Math.round(box.width)} px${by}`, { shows, hides, full });
      cutNames.push({ el, shows: clean(shows), full });
    } else if (offScreen)
      report(fixed ? "out of the screen (fixed)" : "out of the screen", el, "", { hides: offScreen, full });
    else if (/\S…$/.test(full) && full.length > 12) report("cut in words", el, "", { shows: full, full });
    if (lines.length) pieces.push({ el, text: full, lines });
  }

  // Fields whose words don't fit.
  for (const field of Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
  )) {
    if ((dialog && !dialog.contains(field)) || !readable(field) || !field.value) continue;
    if (field instanceof HTMLInputElement && !/^(text|search|url|email|tel|number|)$/.test(field.type)) continue;
    const style = styleOf(field);
    if (field.scrollWidth > field.clientWidth + 2 && field instanceof HTMLInputElement)
      report("a field too narrow", field, `${field.clientWidth} of ${field.scrollWidth} px`, { full: field.value });
    if (
      field instanceof HTMLTextAreaElement &&
      field.scrollHeight > field.clientHeight + 4 &&
      style.overflowY === "hidden"
    )
      report("a field too short", field, `${field.clientHeight} of ${field.scrollHeight} px`, { full: field.value });
  }

  // Two that differ and look the same.
  const alike = new Map<string, Set<string>>();
  for (const { shows, full } of cutNames) alike.set(shows, (alike.get(shows) ?? new Set()).add(full));
  for (const [shows, fulls] of alike)
    if (fulls.size > 1 && shows.length > 5) {
      const el = cutNames.find((name) => name.shows === shows)?.el as Element;
      report("look the same", el, `${fulls.size} different`, { shows, full: Array.from(fulls).join(" | ") });
    }

  // Texts over each other: both really painted there, in the same layer.
  const layerOf = (el: Element) => {
    for (let up: Element | null = el; up; up = up.parentElement)
      if (/fixed|sticky/.test(styleOf(up).position) || up === dialog) return up;
    return document.body;
  };
  const flat = pieces.flatMap((piece) => piece.lines.map((line) => ({ ...line, piece })));
  flat.sort((a, b) => a.top - b.top);
  const said = new Set<string>();
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i] as (typeof flat)[number];
    for (let j = i + 1; j < flat.length; j++) {
      const b = flat[j] as (typeof flat)[number];
      if (b.top >= a.bottom) break;
      if (a.piece === b.piece || a.piece.el.contains(b.piece.el) || b.piece.el.contains(a.piece.el)) continue;
      const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (wide < 3 || high < Math.min(a.bottom - a.top, b.bottom - b.top) * 0.4) continue;
      const key = `${a.piece.text}|${b.piece.text}`;
      if (said.has(key) || layerOf(a.piece.el) !== layerOf(b.piece.el)) continue;
      // A surface between them (a chip on a photo's words) is meant: only text on text is a collision.
      const painted = (el: Element, other: Element) => {
        for (let up: Element | null = el; up && !up.contains(other); up = up.parentElement) {
          const style = styleOf(up);
          if (opaque(style.backgroundColor) || style.backgroundImage !== "none") return true;
        }
        return false;
      };
      if (painted(a.piece.el, b.piece.el) || painted(b.piece.el, a.piece.el)) continue;
      said.add(key);
      report("over another text", a.piece.el, `${Math.round(wide)}×${Math.round(high)} px`, {
        shows: b.piece.text,
        full: a.piece.text,
      });
    }
  }

  // What scrolls sideways.
  if ((document.scrollingElement?.scrollWidth ?? 0) > window.innerWidth + 1)
    report("the page scrolls sideways", document.body, `${document.scrollingElement?.scrollWidth} px`, { full: "" });
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    if (el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(styleOf(el).overflowX)) continue;
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName) || (dialog && !dialog.contains(el)) || !readable(el)) continue;
    report("scrolls sideways", el, `${el.scrollWidth} of ${el.clientWidth} px`, { full: el.textContent ?? "" });
  }
  return found;
}

/** What may never be cut: which attempt, how it went, when, how much is left, how many. */
const FACT =
  /\battempts? \d|\d attempts?\b|\bago\b|\byesterday\b|\btoday\b|\d\s?(?:g|kg|min|h|%)(?!\w)|\bleft\b|\b(?:worked|partly|spaghetti)\b|couldn/i;

/**
 * The cuts that are wrong whatever the screen: a fact behind a name, words off the screen, a page that scrolls
 * sideways, two things that look the same. For the e2e specs that open the screens with long names and notes (which
 * must hold none of `FACT`'s words themselves).
 */
export function wrongCuts(cuts: Cut[]): string[] {
  return cuts
    .filter(({ kind, hides }) => /^(out of the screen|the page scrolls|look the same)/.test(kind) || FACT.test(hides))
    .map(
      ({ kind, component, shows, hides, text }) => `${kind} (${component}): "${shows}" hides "${hides}" of "${text}"`,
    );
}
