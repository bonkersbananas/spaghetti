import { INK } from "./palette.ts";
import { figure, type Point, relax, through, trace } from "./path.ts";
import { type Cue, dice, ease, strokes } from "./stage.ts";
import { Bundle, type BundleLook, Strand, type StrandLook } from "./strand.ts";

/** The ribbon the year is written with, on the cover, the countdown and the poster. */
export const RIBBON = [INK.yellow, INK.white, INK.pink, INK.red, INK.yellow];

/** The two people's strands: one draws, the other winds. They tie a knot, and share it in the portrait. */
export const ONE = INK.magenta;
export const OTHER = INK.blue;

/** How long a line is up to each of its points. */
const runs = (points: readonly Point[]): number[] => {
  let sum = 0;
  return points.map(([x, y], i) => {
    const [px, py] = points[i - 1] ?? [x, y];
    sum += Math.hypot(x - px, y - py);
    return sum;
  });
};

const long = (points: readonly Point[]) => runs(points).at(-1) ?? 0;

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
  // No corner is tighter than the ribbon is wide, or its inner strands run into each other.
  const lines = figure(digit, x + half, y + half, width - half * 2, height - half * 2).map((line) => relax(line, half));
  // The foot of a 2 is as wide as the figure, or the ribbon that comes down to it shows past its end.
  if (digit === "2")
    lines[1] = [
      [x + strand / 2, y + height - half],
      [x + width - strand / 2, y + height - half],
    ];
  return lines;
}

/**
 * Two strands tied in one knot around `x`, `y`: each comes in from its side, turns round the other and goes back. `one`
 * comes from the left.
 */
export function knot(x: number, y: number, size: number, comesFrom: Point[], goesTo: Point[]) {
  const half = (way: number): Point[] =>
    (
      [
        [-104, -10],
        [-62, -14],
        [-26, -13],
        [6, -27],
        [38, -29],
        [63, -15],
        [63, 15],
        [38, 29],
        [6, 27],
        [-26, 13],
        [-60, 17],
        [-84, 25],
      ] as const
    ).map(([px, py]) => [x + px * size * way, y + py * size * way] as const);
  return { one: through([...comesFrom, ...half(1)]), other: through([...goesTo, ...half(-1)]) };
}

/** Where `one` crosses `other`, in the order `one` comes to them: the point of each just before it. */
export function crossings(one: readonly Point[], other: readonly Point[]): { one: number; other: number }[] {
  const found: { one: number; other: number; along: number }[] = [];
  for (let i = 1; i < one.length; i++) {
    const [[ax, ay], [bx, by]] = [one[i - 1] as Point, one[i] as Point];
    for (let j = 1; j < other.length; j++) {
      const [[cx, cy], [dx, dy]] = [other[j - 1] as Point, other[j] as Point];
      const turn = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / turn;
      const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / turn;
      if (t >= 0 && t < 1 && u >= 0 && u < 1) found.push({ one: i - 1, other: j - 1, along: i + t });
    }
  }
  return found.sort((a, b) => a.along - b.along).map(({ one, other }) => ({ one, other }));
}

/** Which of the knot's six crossings `one` goes over: two loops that hold each other, a reef knot. */
const OVER = [false, true, false, false, true, false];

/**
 * Lays the two strands down at once, each for its time, and weaves them: whichever comes last to a crossing lies on top,
 * so where it should have gone under, the other is laid over it again once both have passed.
 */
export function tie(
  ctx: CanvasRenderingContext2D,
  { one, other }: ReturnType<typeof knot>,
  /** `oneGoesOn`: `one` begins on the end of a strand that is there already. */
  { oneGoesOn, ...look }: { width: number; shadow: number; oneGoesOn?: boolean },
  times: { one: [from: number, to: number]; other: [from: number, to: number] },
): Cue[] {
  const lines = { one, other };
  const colors = { one: ONE, other: OTHER };
  const cues: Cue[] = (["other", "one"] as const).map((who) => ({
    ctx,
    print: () =>
      new Strand(lines[who], { ...look, color: colors[who], cut: oneGoesOn && who === "one" ? "start" : false }),
    from: times[who][0],
    to: times[who][1],
  }));
  /** How long each is up to each of its points. */
  const run = { one: runs(one), other: runs(other) };
  // The knot itself is the last of both strands: one that crosses the other on its way there just lies as it falls.
  const knotted = crossings(one, other).slice(-OVER.length);
  for (const [i, at] of knotted.entries()) {
    const [over, under] = OVER[i] ? (["one", "other"] as const) : (["other", "one"] as const);
    const line = lines[over];
    const here = run[over][at[over]] as number;
    // As far as the other lies under it slantwise, shadow and all, but either way hardly more than halfway to where they
    // meet next.
    const [near, far] = [-1, 1].map((way) =>
      Math.min(
        look.width * 2.2,
        ...knotted
          .map((next) => (((run[over][next[over]] as number) - here) * way) / 2)
          .filter((half) => half > 0)
          .map((half) => half + look.width * 0.25),
      ),
    ) as [number, number];
    const piece = line.filter(
      (_, k) => here - near <= (run[over][k] as number) && (run[over][k] as number) <= here + far,
    );
    // Once the ends of both are well past it: what a strand goes on with begins a little way back.
    const passed = (["one", "other"] as const).map((who) => {
      const [from, to] = times[who];
      const share = ((run[who][at[who]] as number) + look.width * 2.2) / (run[who].at(-1) as number);
      return from + (to - from) * ease.when(Math.min(1, share));
    });
    cues.push({
      ctx,
      print: () => new Strand(piece, { ...look, color: colors[over], cut: true, onto: lines[under] }),
      from: Math.max(...passed),
      to: Math.max(...passed),
    });
  }
  return cues;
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
          const hair = new Strand(through(lock), { width: 13.5 * size, color, shadow: 0.3 });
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
