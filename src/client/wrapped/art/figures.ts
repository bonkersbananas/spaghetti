import { INK } from "./palette.ts";
import { figure, type Point, through, trace } from "./path.ts";
import { type Cue, dice, ease, strokes } from "./stage.ts";
import { Bundle, type BundleLook, Strand, type StrandLook } from "./strand.ts";

/** The ribbon the year is written with, on the cover, the countdown and the poster. */
export const RIBBON = [INK.yellow, INK.white, INK.pink, INK.red, INK.yellow];

/** The two people's strands: one draws, the other winds. They tie a knot, and share it in the portrait. */
export const ONE = INK.magenta;
export const OTHER = INK.blue;

const long = (points: readonly Point[]) =>
  points.reduce(
    (sum, [x, y], i) => sum + (i ? Math.hypot(x - (points[i - 1] as Point)[0], y - (points[i - 1] as Point)[1]) : 0),
    0,
  );

/** Writes lines one after the other in one strand or one ribbon. */
export function write(
  ctx: CanvasRenderingContext2D,
  lines: readonly Point[][],
  look: StrandLook | BundleLook,
  from: number,
  to: number,
): Cue[] {
  const print = (line: Point[]) => () => ("colors" in look ? new Bundle(line, look) : new Strand(line, look));
  return strokes(ctx, lines.map(print), lines.map(long), from, to);
}

/** A figure in ribbon: `x`, `y`, `width` and `height` are the figure's whole box, ribbon and all. */
export function ribbonFigure(
  digit: string,
  x: number,
  y: number,
  width: number,
  height: number,
  strand: number,
): Point[][] {
  const half = (strand * RIBBON.length) / 2;
  return figure(digit, x + half, y + half, width - half * 2, height - half * 2);
}

/**
 * Two strands tied in one knot around `x`, `y`: each comes in from its side, turns round the other and goes back. `one`
 * comes from the left and lies on top; `over` is the piece of `other` that then goes back over it.
 */
export function knot(x: number, y: number, size: number, comesFrom: Point[], goesTo: Point[]) {
  const half = (way: number): Point[] =>
    (
      [
        [-104, -7],
        [-62, -10],
        [-26, -13],
        [6, -27],
        [38, -29],
        [62, -14],
        [62, 14],
        [38, 29],
        [6, 27],
        [-26, 13],
        [-60, 13],
        [-92, 24],
      ] as const
    ).map(([px, py]) => [x + px * size * way, y + py * size * way] as const);
  const one = through([...comesFrom, ...half(1)]);
  const other = through([...goesTo, ...half(-1)]);
  // The very same line, so that nothing shows where the piece on top begins and ends.
  const nearest = ([px, py]: Point) =>
    other.reduce((best, [ox, oy], i) => {
      const [bx, by] = other[best] as Point;
      return Math.hypot(ox - px, oy - py) < Math.hypot(bx - px, by - py) ? i : best;
    }, 0);
  const bend = half(-1);
  return { one, other, over: other.slice(nearest(bend[3] as Point), nearest(bend[8] as Point) + 1) };
}

/** A head from the side, looking right, its lips at 0,0. */
const HEAD =
  "M-96 -176C-56 -178 -27 -150 -21 -112C-18 -96 -21 -86 -24 -76C-26 -68 -23 -62 -16 -50L5 -23C10 -15 3 -11 -8 -11" +
  "C-11 -8 -7 -6 0 -4C6 -2 5 2 -5 3C4 4 6 9 0 13C-7 16 -9 19 -6 24C0 35 -4 48 -21 53C-40 58 -54 60 -60 74C-64 94 -40 130 -33 210" +
  "L-10 480L-240 480L-200 210C-194 170 -158 80 -172 0C-190 -100 -160 -174 -96 -176";

export interface Portrait {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** How far in its frame comes, for hair to stay clear of. */
  frame?: number;
  /** Where the lips are, and how large a head is (1 is 230 from crown to chin). */
  lips: number;
  size: number;
}

const COATS = [
  [INK.red, ONE, INK.pink, INK.white],
  [INK.navy, OTHER, INK.teal, INK.white],
];
const HAIR = [
  [INK.yellow, "#ffe37a", "#eda900"],
  [INK.orange, "#ffa45c", "#d95400"],
];

const LOCKS = 15;

/** The portrait: two of a kind in profile, each a stack of outlines, their hair spaghetti that is printed on from `from`. */
export function heads(
  ctx: CanvasRenderingContext2D,
  { left, top, right, bottom, lips, size, frame = 0 }: Portrait,
  grounds: [string, string],
  from: number,
): Cue[] {
  const middle = (left + right) / 2;
  const roll = dice(41);
  /** Whatever it draws stays inside the picture. */
  const inside = (draw: () => void, edge = 0) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left + edge, top, right - left - edge * 2, bottom - top);
    ctx.clip();
    draw();
    ctx.restore();
  };
  const at = (time: number, draw: () => void): Cue => ({
    ctx,
    print: () => ({ length: 1, to: () => inside(draw) }),
    from: time,
    to: time,
  });
  const cues = [
    at(0, () => {
      ctx.fillStyle = grounds[0];
      ctx.fillRect(left, top, middle - left, bottom - top);
      ctx.fillStyle = grounds[1];
      ctx.fillRect(middle, top, right - middle, bottom - top);
    }),
  ];
  for (const [side, coat] of COATS.entries()) {
    const way = side ? -1 : 1;
    const step = 11 * size;
    const mouth = middle - way * 38 * size;
    const face = mouth - way * (coat.length - 1) * step;
    for (const [i, color] of coat.entries()) {
      cues.push(
        at(from + i * 90, () => {
          ctx.fillStyle = color;
          ctx.beginPath();
          for (const [x, y] of trace(HEAD, mouth - way * i * step, lips, way * size, size)) ctx.lineTo(x, y);
          ctx.fill();
          if (i === coat.length - 1)
            new Strand(trace("M-60 -66C-54 -55 -42 -55 -35 -65", face, lips, way * size, size), {
              width: 7 * size,
              color: INK.black,
            }).all(ctx);
        }),
      );
    }
    // The hair: combed back from the forehead over the crown, and down behind the ear in one fall of waves.
    for (let k = LOCKS - 1; k >= 0; k--) {
      const t = k / (LOCKS - 1);
      const wave = (n: number) => Math.sin(k * 1.7 + n * 2.1) * 7;
      const lock: Point[] = (
        [
          [-34 - t * 52, -150 - Math.sin(t * 2.2) * 22],
          [-62 - t * 58, -184 + t * 10 + wave(1) * 0.4],
          [-112 - t * 54, -176 + t * 44],
          [-150 - t * 34 + wave(2), -112 + t * 34],
          [-150 - t * 44 + wave(3), -30],
          [-134 - t * 56 + wave(4), 52],
          [-148 - t * 46 + wave(5), 132 + roll() * 20],
          [-136 - t * 52 + wave(6), 214 + roll() * 40],
        ] as const
      ).map(([x, y]) => [face + way * x * size, lips + y * size] as const);
      const start = from + 360 + (LOCKS - 1 - k) * 92;
      cues.push({
        ctx,
        print: () => {
          const color = (HAIR[side] as string[])[k % 3] as string;
          const hair = new Strand(through(lock), { width: 13.5 * size, color, shadow: 0.55 });
          return { length: hair.length, to: (_, length) => inside(() => hair.to(ctx, length), frame) };
        },
        from: start,
        to: start + 270,
        ease: ease.out,
      });
    }
  }
  return cues;
}

/** Where a strand between the two mouths starts and ends. */
export const mouths = ({ left, right, lips, size }: Portrait): [Point, Point] => [
  [(left + right) / 2 - 36 * size, lips + 2],
  [(left + right) / 2 + 36 * size, lips + 2],
];

/**
 * A closed ring lying flat, as a layer of something round does: `half` is half its depth as seen from here. Its ends turn
 * no tighter than the strand is thick, and it starts at the back, where the next one hides the seam.
 */
export function ring(x: number, y: number, rx: number, half: number, belly: number): Point[] {
  const flat = rx - half;
  const bulge = (px: number) => belly * (1 - (px / rx) ** 2);
  const out: Point[] = [];
  const side = (way: 1 | -1) => {
    // Along the front (way 1, right to left on the page's near side) or the back, then round the end.
    for (let k = 0; k <= 30; k++) {
      const px = way * flat * (1 - k / 15);
      out.push([x + px, y + way * (half + bulge(px))]);
    }
    for (let k = 1; k < 14; k++) {
      const angle = (k / 14) * Math.PI;
      const px = -way * (flat + Math.sin(angle) * half);
      out.push([x + px, y + way * Math.cos(angle) * (half + bulge(flat))]);
    }
  };
  side(-1);
  side(1);
  out.push(out[0] as Point);
  return out;
}
