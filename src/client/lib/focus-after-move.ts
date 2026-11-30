import type { RouterEvents } from "@tanstack/react-router";
import { afterPaint } from "./after-paint";
import { CONTENT_ID, focusContent } from "./focus-content";

/**
 * After the router moves to another page, a keyboard starts from the page and not from where the old one's focused
 * control used to be: the control that held focus is gone (`<body>`), or it is the sidebar link that was just used,
 * and either way the next Tab would start at the logo again. Focus that is somewhere real (a field the page
 * focused itself, an open sheet) stays where it is. Loaded with the first move, not with the first screen.
 */
export function focusAfterMove(event: RouterEvents["onResolved"]) {
  const { pathname } = event.toLocation;
  // The first load isn't a move: the first Tab belongs to the skip link.
  if (!event.fromLocation || event.fromLocation.pathname === pathname || pathname.startsWith("/search")) return;
  const from = event.fromLocation.pathname;
  let frames = 0;
  const settle = () => {
    const active = document.activeElement;
    if (active && active !== document.body && active.id !== CONTENT_ID && !active.closest("aside")) {
      // The control may belong to the page that is leaving (the question's "Delete" button, until the old page is gone).
      keepFocusInPage(active as HTMLElement);
      return;
    }
    // Back from an item to its list: the card that was opened has focus again, so J goes on from it. The list may
    // take a frame or two to draw.
    const card = document.querySelector<HTMLElement>(`main [data-picks] a[href="${from}"]`);
    if (card) {
      card.focus();
      keepFocusInPage(card);
    } else if (++frames < 6) afterPaint(settle);
    else focusContentUntilTaken();
  };
  afterPaint(settle);
}

/**
 * Focus that stays where it is may sit on something about to leave: a stale card (an item deleted from its own page:
 * the list can still draw it for a moment) or a control of the page that is going. When it leaves, focus would fall to
 * `<body>`: it goes to the page.
 */
function keepFocusInPage(element: HTMLElement) {
  const observer = new MutationObserver(() => {
    if (element.isConnected) return;
    observer.disconnect();
    const active = document.activeElement;
    if (!active || active === document.body) focusContentUntilTaken();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 10_000);
}

/**
 * Focuses the page, and again on the next frames while nothing has the focus: a dialog that is closing (its focus trap
 * and its return of focus to a control that is gone) can take the first one back, leaving a keyboard on `<body>`.
 */
function focusContentUntilTaken(tries = 0) {
  focusContent();
  if (tries >= 8) return;
  afterPaint(() => {
    const active = document.activeElement;
    if (!active || active === document.body) focusContentUntilTaken(tries + 1);
  });
}
