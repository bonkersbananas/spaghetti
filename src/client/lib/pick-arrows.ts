import type { KeyboardEvent } from "react";

const ROW = "[data-pick]:not([disabled])";
const FIELD = "input[type=search], [data-pick-field]";

/**
 * The arrow keys through a sheet's list of things to pick from ("Which build?", "Move to another build", a slot's
 * spool), as the palette's: ↓ from the search field goes to the first row, ↓ and ↑ step through the rows, ↑ from the
 * first goes back to the field; Enter then takes the focused row, as it does on any button. Put it on the field's
 * and on every row's `onKeyDown`; rows carry `data-pick`.
 */
export function pickArrows(event: KeyboardEvent<HTMLElement>) {
  const down = event.key === "ArrowDown";
  if ((!down && event.key !== "ArrowUp") || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const target = event.target as HTMLElement;
  const dialog = target.closest("[role=dialog]");
  if (!dialog) return;
  const rows = [...dialog.querySelectorAll<HTMLElement>(ROW)];
  const at = rows.indexOf(target);
  let next: HTMLElement | null | undefined;
  if (at >= 0) next = down ? rows[at + 1] : at === 0 ? dialog.querySelector<HTMLElement>(FIELD) : rows[at - 1];
  else if (target.matches(FIELD) && down) next = rows[0];
  else return;
  event.preventDefault();
  next?.focus();
}
