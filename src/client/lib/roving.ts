import { type RefObject, useEffect } from "react";

/**
 * A group of chips is one Tab stop, and the arrow keys walk its chips (roving tabindex): a row of fourteen materials
 * no longer costs fourteen Tabs. Chips opt in with `data-roving` (`ToggleChip` has it), so a group's other controls
 * keep their own stops. The arrows only move the focus: Space or Enter picks (a pick that saves at once, or opens a field of its own, must never happen by passing over a chip). Every chip stays in the page's reading order, so a screen reader's swipe still reaches
 * each one: only the Tab key skips them. Works on the DOM (a group's chips come and go, and are drawn by others).
 */
export function useRoving(ref: RefObject<HTMLElement | null>, present = true) {
  useEffect(() => {
    const group = ref.current;
    if (!group || !present) return;
    // The behaviour (lib/roving-group.ts) loads after the first draw: a group's chips are drawn at once, only their
    // Tab stops and arrow keys wait for it, and the code is shared by first-load chips and lazy sheets alike.
    let stop: (() => void) | undefined;
    let gone = false;
    void import("./roving-group").then(({ rove }) => {
      if (!gone) stop = rove(group);
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [ref, present]);
}
