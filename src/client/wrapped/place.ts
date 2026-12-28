/** What a phone keeps of the story: where it had come to, and whether the way in was put away. */

const PLACE = "sg-wrapped-at";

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

/** Whether it was put away since: a phone turned on its side and back shows the card anew. */
export function isPutAway() {
  try {
    return localStorage.getItem("sg-wrapped") === "away";
  } catch {
    return false;
  }
}

/** Read by `cardIs` (WayIn.tsx), which every page with the way in loads at once. */
export function keepCard(as: "seen" | "away") {
  try {
    localStorage.setItem("sg-wrapped", as);
  } catch {
    // Storage blocked: it is back the next time.
  }
}
