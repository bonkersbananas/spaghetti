import { toneAt, tonesOf } from "./color.ts";

/** How a slide's ground is printed over the one before: in how many lines, which way they run, and in what order. */
export interface Cut {
  lines: number;
  /** Up and down the page rather than across it. */
  upright?: true;
  /** From alternate sides (the default), or all from the foot of the page or its left. */
  way?: "one";
  /** The last line first: from the foot of the page upwards. */
  up?: true;
}

const ACROSS: Cut = { lines: 6 };
/** From the first line's start to the last one's, and how long each takes. */
const STAGGER = 120;
const RUN = 270;
/** How long the next slide's ground takes to be printed over this one. */
export const CURTAIN = STAGGER + RUN;

/** Where the light falls across a line that lies flat on the page, as in strand.ts. */
const LEAN = Math.asin(-0.6);
/** The light a flat ground is seen in: what is turned further away than this is in shade, the rest shines. */
const LEVEL = 0.62;
const FACINGS = [-1, -0.1, 0.2, 0.42, LEVEL, 0.78, 0.88, 0.95, 0.985];

/**
 * The cut between two slides: the next one's ground, laid over this one in fat lines. A line is round and lit at its
 * running end, and has sunk flat a little way behind it: when the last one is down they are a plain ground.
 */
export function curtain(ctx: CanvasRenderingContext2D, wide: number, high: number, color: string, cut = ACROSS) {
  const { lines, upright, way: ways, up } = cut;
  // Everything is worked out for lines that run across; upright ones are that, turned over the page's diagonal.
  const [width, height] = upright ? [high, wide] : [wide, high];
  const r = height / lines / 2;
  const tail = Math.min(r * 4.2, 300);
  const tones = tonesOf(color);
  const bands = FACINGS.map((facing) => {
    const reach = Math.acos(Math.max(-1, facing));
    return {
      color: facing === LEVEL ? color : toneAt(tones, facing),
      low: Math.sin(Math.max(-Math.PI / 2, LEAN - reach)),
      high: Math.sin(Math.min(Math.PI / 2, LEAN + reach)),
      // The ground's own band widens to the whole line; what is brighter runs out in a point.
      sinks: facing === LEVEL,
      lit: facing > LEVEL,
    };
  });
  const around = (at: number, from: number, to: number, keep: number): [number, number] => [
    (at + (from - at) * keep) * r,
    (at + (to - at) * keep) * r,
  ];
  const done = new Array<boolean>(lines).fill(false);

  const line = (i: number, t: number) => {
    const y = (i * 2 + 1) * r;
    const back = ways === "one" ? upright : i % 2 === 1;
    const tip = (width + tail + r) * (1 - (1 - t) ** 1.7) - r;
    const x = (along: number) => (back ? width - along : along);
    ctx.fillStyle = color;
    // As far as it lies flat: beside what is still round, nothing of the ground may show.
    const flat = Math.max(0, tip - tail);
    ctx.fillRect(back ? x(flat) : 0, y - r - 0.5, flat, r * 2 + 1);
    if (t === 1) return;
    for (const { color: tone, low, high: top, sinks, lit } of bands) {
      const middle = (low + top) / 2;
      const slices: [along: number, low: number, high: number][] = [];
      for (let k = 0; k <= 8; k++) {
        const u = (k / 8) ** 1.4;
        const [a, b] = sinks
          ? [low + (-1.02 - low) * u, top + (1.02 - top) * u]
          : lit
            ? [middle + (low - middle) * (1 - u), middle + (top - middle) * (1 - u)]
            : [low, top];
        slices.unshift([tip - tail * (k / 8), a * r, b * r]);
      }
      // A hair further back than the shade under it, so that no edge of that shows.
      if (sinks) slices.unshift([tip - tail - 2, -1.02 * r, 1.02 * r]);
      for (let k = 1; k <= 9; k++) {
        const angle = (k / 9) * (Math.PI / 2);
        const [ahead, keep] = [Math.sin(angle) * r, Math.cos(angle)];
        // What shines ends where it is, round; the rest goes round to the front.
        if (lit) slices.push([tip + ahead * (0.12 + (top - low) * 0.3), ...around(middle, low, top, keep)]);
        else slices.push([tip + ahead, low * keep * r, top * keep * r]);
      }
      ctx.fillStyle = tone;
      ctx.beginPath();
      for (const [along, , far] of slices) ctx.lineTo(x(along), y + far);
      for (const [along, near] of slices.toReversed()) ctx.lineTo(x(along), y + near);
      ctx.fill();
    }
  };

  return (ms: number) => {
    ctx.save();
    if (upright) ctx.transform(0, 1, 1, 0, 0, 0);
    for (let i = 0; i < lines; i++) {
      const turn = up ? lines - 1 - i : i;
      const t = Math.min(1, Math.max(0, (ms - (turn * STAGGER) / (lines - 1)) / RUN));
      if (!t || done[i]) continue;
      line(i, t);
      done[i] = t === 1;
    }
    ctx.restore();
  };
}
