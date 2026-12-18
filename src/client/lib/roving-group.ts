const ITEM = "[data-roving]";

/** Makes `group` one Tab stop with arrow-key walking over its `data-roving` chips; returns the undo. See lib/roving.ts. */
export function rove(group: HTMLElement): () => void {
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
  };
  apply();
  // Says the arrows are on (the Tab stops are set above): e2e waits for it.
  group.dataset.roved = "";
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
    delete group.dataset.roved;
    observer.disconnect();
    group.removeEventListener("focusin", onFocusIn);
    group.removeEventListener("keydown", onKeyDown);
  };
}
