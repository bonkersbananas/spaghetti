/** A name this short is never worth splitting: it fits, or nearly. */
const SHORT = 24;
/** The most letters the kept end may take from the start. */
const END_MOST = 12;

/**
 * The end of a long name that tells it from its siblings, for a line that has to cut the name: the printer calls prints
 * after their file, so three boxes are "Pocket Slide Box (T1) 40x70x15 mm R10 1R2C", "… R10 2R2C" and "… R10 1R3C",
 * and a cut at the end leaves three rows that look the same. The end is the last words that fit in `END_MOST` letters,
 * from the first one with a figure in it; a name that ends in plain words has none (["Self-watering planter with a
 * water window", ""]) and is cut at its end as any text is. The two parts joined are the name.
 */
export function nameEnd(name: string): [start: string, end: string] {
  if (name.length <= SHORT) return [name, ""];
  const spaces = Array.from(name.matchAll(/\s(?=\S)/g), (match) => match.index).filter(
    (at) => name.length - at - 1 <= END_MOST,
  );
  for (const at of spaces) {
    const word = name.slice(at + 1).split(/\s/, 1)[0] ?? "";
    if (/\d/.test(word)) return [name.slice(0, at), name.slice(at)];
  }
  return [name, ""];
}
