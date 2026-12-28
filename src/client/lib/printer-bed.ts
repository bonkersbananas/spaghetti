import type { ItemView } from "./items";

/**
 * What the height of the Printer page's bed is kept under: a print without an answer may be a card, else it is the
 * line "The bed is clear". A plain look at the builds, for the page's first load; `OnTheBed` works out the rest.
 */
export const bedName = (items: ItemView[]) =>
  items.some(({ stage, attempts }) => stage === "building" && attempts.some(({ outcome }) => outcome === null))
    ? "printer-bed-on"
    : "printer-bed-clear";
