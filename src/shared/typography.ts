/** A no-break space: keeps the two words around it on one line. */
const NBSP = " ";

/** Units a number is written with in a note: "42 mm", "0.2 mm", "10 g", "2 h", "215 °C", "15 %", "3 x". */
const UNIT = /(\d) (?=(?:µm|mm|cm|m|mg|g|kg|ml|l|h|min|s|ms|in|ft|x|×|%|°[CF]?)(?![\p{L}\d]))/gu;

/** The second "×" of a size and the figure after it, so "256 × 256 mm" is one piece. */
const TIMES = /(?<=\d\s[x×]) (?=\d)/gu;

/** A number kept on the same line as its unit, so a note never breaks "42 / mm grid". */
export function keepUnits(text: string): string {
  return text.replace(UNIT, `$1${NBSP}`);
}

/**
 * `keepUnits`, and a whole size in one piece ("256 × 256 mm"), so a line clamped by the browser never cuts it in half.
 * Not for a `CutName`: the end it keeps is short (`nameEnd`), and a long piece would drop out of it.
 */
export function keepSizes(text: string): string {
  return keepUnits(text).replace(TIMES, NBSP);
}
