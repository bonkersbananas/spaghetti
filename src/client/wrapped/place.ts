/** What a phone keeps of the story: where it had come to, and whether the way in was put away. */

const PLACE = "sg-wrapped-at";
const CARD = "sg-wrapped";

/** Where the story had come to in this tab, for a phone that locked and threw the page away. Forgotten as it is left. */
export function keepPlace(index: number | null) {
  try {
    if (index === null) sessionStorage.removeItem(PLACE);
    else sessionStorage.setItem(PLACE, String(index));
  } catch {
    // Storage blocked: the story starts over.
  }
}

export function keptPlace(): number {
  try {
    return Number(sessionStorage.getItem(PLACE)) || 0;
  } catch {
    return 0;
  }
}

/** Seen here before, put away, or neither. */
export function cardIs(): "seen" | "away" | undefined {
  try {
    return (localStorage.getItem(CARD) as "seen" | "away" | null) ?? undefined;
  } catch {
    return undefined;
  }
}

export function keepCard(as: "seen" | "away" | null) {
  try {
    if (as) localStorage.setItem(CARD, as);
    else localStorage.removeItem(CARD);
  } catch {
    // Storage blocked: it is back the next time.
  }
}
