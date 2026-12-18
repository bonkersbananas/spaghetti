import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { cn } from "@/lib/cn";

/** The tray's height: the bar's (`--sg-actionbar-height`, pt-3) with the room above its button as at its sides (pt-5). */
const TRAY_HEIGHT = "calc(var(--sg-actionbar-height) + 0.5rem)";
/** The gap under a note over the buttons (`mb-2`). */
const NOTE_GAP = 8;

/** Trays showing now (a route change can mount the next page's before the last one's unmounts). */
let trays = 0;

interface ActionBarProps {
  children: ReactNode;
  /**
   * `page` (the default): the page's own paper behind the buttons, fading in from above, for a list's one floating
   * add-action ("New build"), which should read as a pill over the list, not as another row. `tray`: a screen's own
   * actions over page text ("Start building" under an idea's thread): a shelf of solid cream on the tab bar, its top
   * corners no rounder than the button's and as much room above the button as at its sides, casting upward. While it
   * shows, the tab bar is the same solid cream with no edge of its own (`html[data-action-tray]`), so the two read as
   * one surface and no line of text ever reads through or beside the buttons.
   */
  surface?: "page" | "tray";
  /** The bar steps aside (what it asks is on screen already) but keeps its room, so the page below doesn't jump. */
  away?: boolean;
  /** A short line over the buttons: why one of them is disabled. Only on the tray, and it takes room of its own. */
  note?: string;
  className?: string;
}

/**
 * A screen's main action within thumb reach on phones: a bar that sits on top of the tab bar (such as "Log attempt" on
 * a build), so content scrolling under it never shows through a quiet button. Hidden on desktop, where the action
 * lives in the page. It keeps room for itself at the end of the page, and toasts move up above it while it shows.
 */
export function ActionBar({ children, surface = "page", away = false, note, className }: ActionBarProps) {
  const tray = surface === "tray";
  // A note takes what its words take (one line or two, by the width): the room kept for the tray and the toasts' offset follow it.
  const [noteEl, setNoteEl] = useState<HTMLElement | null>(null);
  const [noteHeight, setNoteHeight] = useState(0);
  useLayoutEffect(() => {
    if (!noteEl) return setNoteHeight(0);
    const measure = () => setNoteHeight(noteEl.offsetHeight + NOTE_GAP);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(noteEl);
    return () => observer.disconnect();
  }, [noteEl]);
  const height = tray ? (noteHeight ? `calc(${TRAY_HEIGHT} + ${noteHeight}px)` : TRAY_HEIGHT) : undefined;
  useEffect(() => {
    if (away) return;
    const root = document.documentElement;
    // The tray is taller by the room above its button (pt-5, not pt-3): toasts move up by that much more.
    root.style.setProperty("--sg-actionbar-offset", height ?? "var(--sg-actionbar-height)");
    if (tray) trays += 1;
    root.toggleAttribute("data-action-tray", trays > 0);
    return () => {
      root.style.removeProperty("--sg-actionbar-offset");
      if (tray) trays -= 1;
      root.toggleAttribute("data-action-tray", trays > 0);
    };
  }, [tray, away, height]);
  return (
    <>
      <div aria-hidden className="h-actionbar md:hidden" style={height ? { height } : undefined} />
      {!away && (
        <div
          data-action-bar={surface}
          className={cn(
            "bottom-tabbar fixed inset-x-0 z-20 px-5 pb-3 md:hidden",
            tray
              ? "bg-cream shadow-bar rounded-t-lg pt-5"
              : "bg-paper before:from-paper pt-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:to-transparent",
            className,
          )}
        >
          {note && tray && (
            <p ref={setNoteEl} className="text-small text-ink-faint mx-auto mb-2 max-w-lg">
              {note}
            </p>
          )}
          <div className="mx-auto flex max-w-lg items-center gap-3">{children}</div>
        </div>
      )}
    </>
  );
}
