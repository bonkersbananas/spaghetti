import { toneAt, tonesOf } from "./color.ts";

const LINES = 6;
const STAGGER = 24;
const RUN = 270;
/** How long the next slide's ground takes to be printed over this one. */
export const CURTAIN = STAGGER * (LINES - 1) + RUN;

/** Where the light falls across a line that lies flat on the page, as in strand.ts. */
const LEAN = Math.asin(-0.6);
/** The light a flat ground is seen in: what is turned further away than this is in shade, the rest shines. */
const LEVEL = 0.62;
const FACINGS = [-1, -0.1, 0.2, 0.42, LEVEL, 0.78, 0.88, 0.95, 0.985];

/**
 * The cut between two slides: the next one's ground, laid over this one in fat lines from alternate sides. A line is
 * round and lit at its running end, and has sunk flat a little way behind it: when the last one is down they are a
 * plain ground.
 */
export function curtain(ctx: CanvasRenderingContext2D, width: number, height: number, color: string) {
  const r = height / LINES / 2;
  const tail = r * 4.2;
  const tones = tonesOf(color);
  const bands = FACINGS.map((facing) => {
    const reach = Math.acos(Math.max(-1, facing));
    return {
      color: facing === LEVEL ? color : toneAt(tones, facing),
      low: Math.sin(Math.max(-Math.PI / 2, LEAN - reach)),
      high: Math.sin(Math.min(Math.PI / 2, LEAN + reach)),
      // The ground's own band widens to the whole line; what is brighter runs out in a point.
      sinks: facing === LEVEL ? 1 : 0,
      lit: facing > LEVEL,
    };
  });
  const done = new Array<boolean>(LINES).fill(false);
  return (ms: number) => {
    for (let i = 0; i < LINES; i++) {
      const t = Math.min(1, Math.max(0, (ms - i * STAGGER) / RUN));
      if (!t || done[i]) continue;
      done[i] = t === 1;
      const y = (i * 2 + 1) * r;
      const way = i % 2 ? -1 : 1;
      const tip = (width + tail + r) * (1 - (1 - t) ** 1.7) - r;
      const x = (along: number) => (way > 0 ? along : width - along);
      ctx.fillStyle = color;
      ctx.fillRect(way > 0 ? 0 : x(tip), y - r - 0.5, Math.max(0, tip), r * 2 + 1);
      if (t === 1) continue;
      for (const { color: tone, low, high, sinks, lit } of bands) {
        const middle = (low + high) / 2;
        const slices: [along: number, low: number, high: number][] = [];
        for (let k = 0; k <= 8; k++) {
          const u = (k / 8) ** 1.4;
          const [a, b] = sinks
            ? [low + (-1.02 - low) * u, high + (1.02 - high) * u]
            : lit
              ? [middle + (low - middle) * (1 - u), middle + (high - middle) * (1 - u)]
              : [low, high];
          slices.unshift([tip - tail * (k / 8), a * r, b * r]);
        }
        // A hair further back than the shade under it, so that no edge of that shows.
        if (sinks) slices.unshift([tip - tail - 2, -1.02 * r, 1.02 * r]);
        const around = (at: number, from: number, to: number, keep: number): [number, number] => [
          (at + (from - at) * keep) * r,
          (at + (to - at) * keep) * r,
        ];
        for (let k = 1; k <= 9; k++) {
          const angle = (k / 9) * (Math.PI / 2);
          const [ahead, keep] = [Math.sin(angle) * r, Math.cos(angle)];
          // What shines ends where it is, round; the rest goes round to the front.
          if (lit) slices.push([tip + ahead * (0.12 + (high - low) * 0.3), ...around(middle, low, high, keep)]);
          else slices.push([tip + ahead, low * keep * r, high * keep * r]);
        }
        ctx.fillStyle = tone;
        ctx.beginPath();
        for (const [along, , far] of slices) ctx.lineTo(x(along), y + far);
        for (const [along, near] of slices.toReversed()) ctx.lineTo(x(along), y + near);
        ctx.fill();
      }
    }
  };
}
