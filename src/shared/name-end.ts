/** A name this short is never worth splitting: it fits, or nearly. */
const SHORT = 24;
/** A space breaks here, a no-break one (`keepUnits`) doesn't. The kept end: from a word with a figure in it, twelve letters at most (what it takes, the start gives). */
const END = / (?=\S*\d).{1,12}$/s;
/** A file's: from its last "_", or a space when there is none ("…_Plate 1.gcode.3mf"). */
const FILE_END = /[_ ][^_]{1,28}$/;

/**
 * The end of a long name that tells it from its siblings, for a line that has to cut the name: the printer calls prints
 * after their file, so three boxes are "Pocket Slide Box (T1) 40x70x15 mm R10 1R2C", "… R10 2R2C" and "… R10 1R3C",
 * and a cut at the end leaves three rows that look the same. The end is the last words that fit in twelve letters,
 * from the first one with a figure in it; a name that ends in plain words has none (["Self-watering planter with a
 * water window", ""]) and is cut at its end as any text is. The two parts joined are the name.
 */
export function nameEnd(name: string, file = false): [start: string, end: string] {
  const at = name.length > SHORT ? name.search(file ? FILE_END : END) : -1;
  return at < 0 ? [name, ""] : [name.slice(0, at), name.slice(at)];
}

/**
 * The name cut before its telling end, or at its end when it has none: as much of it as `fits`, only at a space or a
 * "_", never inside a word or a measurement ("40x70x15 mm", whose space doesn't break), with one space on each side of
 * a "…" in the middle. A line with no room for a word and the end is cut at its end; null when not even its first word
 * fits.
 */
export function cutName(name: string, fits: (text: string) => boolean, file = false, keep = ""): string | null {
  // Said by whoever draws it: these words stay, straight after what is left of the rest.
  if (keep && name.endsWith(keep)) {
    const kept = cutBefore(name.slice(0, -keep.length), `… ${keep.trimStart()}`, fits);
    return kept || cutBefore(name, "…", fits);
  }
  const [start, end] = nameEnd(name, file);
  const middle = end && cutBefore(start, ` … ${end.replace(/^[_\s\u200b]+/, "")}`, fits);
  return middle || cutBefore(name, "…", fits);
}

/** As much of the start as fits with the tail after it. */
function cutBefore(start: string, tail: string, fits: (text: string) => boolean): string | null {
  const cuts = Array.from(start.matchAll(/[ _]/g), ({ index }) => index).filter(Boolean);
  // What trails the cut goes too: "Pocket Slide Box - … R10" reads as a slip.
  const cutAt = (at = 0) => start.slice(0, at).replace(/[\s,;:·–-]+$/, "") + tail;
  // The most that fits, by halves: each try is a measure.
  let [low, high] = [0, cuts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (fits(cutAt(cuts[middle]))) low = middle + 1;
    else high = middle;
  }
  return low ? cutAt(cuts[low - 1]) : null;
}
