/** Where the story had come to in this tab, for a phone that locked and threw the page away. Forgotten as it is left. */
const PLACE = "sg-wrapped-at";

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
