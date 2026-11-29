import { type RefObject, useEffect } from "react";

const ITEM = "[data-roving]";

/**
 * A group of chips is one Tab stop, and the arrow keys walk its chips (roving tabindex): a row of fourteen materials
 * no longer costs fourteen Tabs. Chips opt in with `data-roving` (`ToggleChip` has it), so a group's other controls
 * keep their own stops. Arrows move the focus; with `single` (one choice, like a radio group) they pick as well (except a chip marked `data-roving-open`), as
 * `PersonColorPicker` does. Every chip stays in the page's reading order, so a screen reader's swipe still reaches
 * each one: only the Tab key skips them. Works on the DOM (a group's chips come and go, and are drawn by others).
 */
export function useRoving(ref: RefObject<HTMLElement | null>, single = false, present = true) {
  useEffect(() => {
    const group = ref.current;
    if (!group || !present) return;
    let stop: HTMLElement | null = null;
    const items = () => [...group.querySelectorAll<HTMLElement>(ITEM)].filter((el) => !el.hasAttribute("disabled"));
    const apply = () => {
      const all = items();
      if (!stop?.isConnected || !all.includes(stop))
        stop =
          all.find((el) => el.ariaPressed === "true" || el.getAttribute("aria-checked") === "true") ?? all[0] ?? null;
      for (const el of all) el.tabIndex = el === stop ? 0 : -1;
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.matches(ITEM)) {
        stop = target;
        apply();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (!target.matches(ITEM) || event.altKey || event.metaKey || event.ctrlKey) return;
      const all = items();
      const at = all.indexOf(target);
      const to =
        event.key === "ArrowRight" || event.key === "ArrowDown"
          ? at + 1
          : event.key === "ArrowLeft" || event.key === "ArrowUp"
            ? at - 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? all.length - 1
                : -1;
      if (to < 0 || event.defaultPrevented) return;
      // The ends hold: no wrapping around.
      event.preventDefault();
      const next = all[Math.min(all.length - 1, to)];
      if (!next || next === target) return;
      stop = next;
      apply();
      next.focus();
      // A chip that opens something of its own ("Other" starts a field) is chosen with Space or Enter, not by passing.
      if (single && !next.hasAttribute("data-roving-open")) next.click();
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(group, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed", "aria-checked", "disabled"],
    });
    group.addEventListener("focusin", onFocusIn);
    group.addEventListener("keydown", onKeyDown);
    return () => {
      observer.disconnect();
      group.removeEventListener("focusin", onFocusIn);
      group.removeEventListener("keydown", onKeyDown);
    };
  }, [ref, single, present]);
}
