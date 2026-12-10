import { startTransition, useEffect, useState, useSyncExternalStore } from "react";

/**
 * One MediaQueryList per query, kept: its `matches` is live. A component asks for its query on every render, and
 * `matchMedia` builds a new list (and parses the query) each time: a page of forty components paid about 4 ms for it on
 * a phone at 4×, in the frame of the tap that opened it.
 */
const lists = new Map<string, MediaQueryList>();
function listFor(query: string) {
  const kept = lists.get(query);
  if (kept) return kept;
  const list = window.matchMedia(query);
  lists.set(query, list);
  return list;
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = listFor(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => listFor(query).matches,
    () => false,
  );
}

/** Matches the md breakpoint (48rem = 768 px): the desktop layout. */
export function useIsDesktop(): boolean {
  return useMediaQuery("(min-width: 48rem)");
}

/** Matches the lg breakpoint (64rem = 1024 px): room for columns side by side beside the sidebar. */
export function useIsWide(): boolean {
  return useMediaQuery("(min-width: 64rem)");
}

// Here, not in a file of its own: every screen that uses it has this module in its first load already, and a file of
// its own costs the first load a chunk.
/** The history entries whose page has been shown already: going back to one restores its scroll, so it renders whole. */
const shown = new Set<string>();

/** TanStack Router's saved scroll positions (its `storageKey`), by history entry key or else the location's href. */
const SCROLL_STORAGE_KEY = "tsr-scroll-restoration-v1_3";
let firstPageChecked = false;

/**
 * Whether this is the page the document opened on (a reload, a tab the phone brought back) and the router is about to
 * put back a scroll position down it: that page needs its full height at once too. Asked once, by the first page.
 */
function opensScrolled(key: string) {
  if (firstPageChecked) return false;
  firstPageChecked = true;
  try {
    const saved = JSON.parse(sessionStorage.getItem(SCROLL_STORAGE_KEY) ?? "{}");
    const entry = saved[history.state?.__TSR_key ?? ""] ?? saved[location.pathname + location.search + location.hash];
    if (!(entry?.window?.scrollY > 0)) return false;
    shown.add(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * False for the first two frames of a page the person has just opened, true after (at once when it is a return to a
 * page already shown, where the router restores the scroll position and needs the page's full height). What a tap
 * needs goes in the first paint; what is below the fold or seldom looked at waits for `useAfterPaint()`.
 * Reads the history entry's key from `history.state` (where the router keeps it): a router hook would add a chunk to
 * the first load of every screen that uses this.
 */
export function useAfterPaint() {
  const key: string = history.state?.__TSR_key ?? location.href;
  const [after, setAfter] = useState(() => shown.has(key) || opensScrolled(key));
  useEffect(() => {
    shown.add(key);
    if (after) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => startTransition(() => setAfter(true)));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [key, after]);
  return after;
}
