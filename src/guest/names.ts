import { drawnName, fitName } from "@/lib/fit-name";

const span = (words: string) => Object.assign(document.createElement("span"), { textContent: words });

/**
 * A file's name on two lines, as the app's `CutName`: a long one gives way in the middle, between words, and keeps its
 * own end ("… Plate 1.gcode.3mf"), which says which plate it was. Measured again when its room changes or the fonts
 * come. Without this script it is cut after two lines (guest.css).
 */
export function keepNameEnd(box: HTMLElement) {
  const whole = box.textContent ?? "";
  const name = drawnName(whole, true);
  let width = 0;
  const measure = () => {
    width = box.clientWidth;
    if (!width) return;
    const cut = fitName(box, name, 2, 0, true);
    // As the file is called: the spaces that only keep a number with its unit are plain ones there.
    box.title = cut === null ? "" : whole.replaceAll("\u00a0", " ");
    box.classList.toggle("gp-name-cut", cut !== null);
    if (cut === null) return box.replaceChildren(name);
    // The whole name keeps the width (a row is as wide as its words, so it is whole again once there is room) and is
    // what is read out.
    const said = span(whole);
    said.className = "gp-name-whole";
    const shown = span(cut);
    shown.ariaHidden = "true";
    // For what measures the cuts (scripts/lib/cut-texts.ts).
    shown.dataset.whole = whole;
    box.replaceChildren(said, shown);
  };
  new ResizeObserver(() => box.clientWidth !== width && measure()).observe(box);
  void document.fonts.ready.then(measure);
}
